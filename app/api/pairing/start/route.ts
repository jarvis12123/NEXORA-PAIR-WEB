
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { supabase } from "@/lib/supabase";
import { encrypt } from "@/lib/crypto";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type WorkerStatus = {
  success?: boolean;
  worker?: {
    socket_active?: boolean;
    active_mode?: string;
  };
  whatsapp?: {
    connected?: boolean;
    session_status?: string;
  };
};

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { ok: false, error: message },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

async function workerRequest(
  path: string,
  method: "GET" | "POST",
  body?: Record<string, unknown>
): Promise<Response> {
  const workerUrl = env("WORKER_API_URL").replace(/\/+$/, "");

  return fetch(`${workerUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
}

export async function POST(req: NextRequest) {
  let pairingId: string | null = null;

  try {
    let body: {
      method?: unknown;
      phone?: unknown;
      regenerate?: unknown;
    };

    try {
      body = await req.json();
    } catch {
      return jsonError("Invalid JSON request body.", 400);
    }

    const method = body.method;
    const regenerate = body.regenerate === true;

    if (method !== "qr" && method !== "code") {
      return jsonError("Method must be qr or code.", 400);
    }

    const phone =
      typeof body.phone === "string"
        ? body.phone.replace(/\D/g, "")
        : "";

    if (
      method === "code" &&
      !/^[1-9]\d{9,14}$/.test(phone)
    ) {
      return jsonError(
        "Enter a valid international phone number without +.",
        400
      );
    }

    // 1. Verify Railway Worker health.
    let healthResponse: Response;

    try {
      const workerUrl = env("WORKER_API_URL").replace(/\/+$/, "");

      healthResponse = await fetch(`${workerUrl}/health`, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      return jsonError(
        "Railway Worker is unreachable. Please try again later.",
        502
      );
    }

    if (!healthResponse.ok) {
      return jsonError(
        "Railway Worker is not healthy.",
        503
      );
    }

    // 2. Read authenticated live Worker status.
    let liveStatus: WorkerStatus;

    try {
      const statusResponse = await workerRequest(
        "/status",
        "GET"
      );

      if (!statusResponse.ok) {
        return jsonError(
          "Could not verify the current WhatsApp connection.",
          statusResponse.status === 401 ? 502 : 503
        );
      }

      liveStatus =
        (await statusResponse.json()) as WorkerStatus;

      if (liveStatus.success !== true) {
        return jsonError(
          "Railway Worker returned an invalid status.",
          502
        );
      }
    } catch {
      return jsonError(
        "Could not read the Railway Worker status.",
        502
      );
    }

    // 3. Never replace a genuinely connected WhatsApp session.
    const liveConnected =
      liveStatus.whatsapp?.connected === true &&
      liveStatus.worker?.socket_active === true;

    if (liveConnected) {
      return jsonError(
        "WhatsApp is already connected. Disconnect the existing connection before starting a new pairing.",
        409
      );
    }

    const socketActive =
      liveStatus.worker?.socket_active === true;

    // 4. Read current database session.
    const { data: session, error: sessionError } =
      await supabase
        .from("jarvis_session_state")
        .select("status, account_jid")
        .eq("id", 1)
        .maybeSingle();

    if (sessionError) throw sessionError;

    // A stale database status must not block a new pairing.
    // The authenticated live Worker status is authoritative.

    // 5. Read existing pairing request.
    const { data: current, error: currentError } =
      await supabase
        .from("jarvis_pairing_state")
        .select("pairing_id,status,expires_at")
        .eq("id", 1)
        .maybeSingle();

    if (currentError) throw currentError;

    const pendingStatuses = [
      "starting",
      "qr",
      "code",
    ];

    const currentIsPending =
      !!current &&
      pendingStatuses.includes(current.status) &&
      !!current.expires_at &&
      new Date(current.expires_at).getTime() > Date.now();

    if (currentIsPending && !regenerate) {
      return jsonError(
        "A pairing request is already active. Use Regenerate pairing to replace it.",
        409
      );
    }

    // 6. If an old pairing socket is active, stop it safely.
    // This operation preserves the saved authentication records.
    if (socketActive) {
      if (!regenerate) {
        return jsonError(
          "A WhatsApp socket is already active. Use Regenerate pairing only if you want to replace the current pending pairing.",
          409
        );
      }

      let disconnectResponse: Response;

      try {
        disconnectResponse = await workerRequest(
          "/pairing/disconnect",
          "POST",
          {
            preserveSession: true,
          }
        );
      } catch {
        return jsonError(
          "Could not safely stop the previous pairing.",
          502
        );
      }

      if (!disconnectResponse.ok) {
        return jsonError(
          "The previous pairing could not be stopped. No new pairing was created.",
          409
        );
      }
    }

    // 7. Create a new pairing request.
    pairingId = randomUUID();

    const now = new Date();
    const nowIso = now.toISOString();

    const row: Record<string, unknown> = {
      id: 1,
      pairing_id: pairingId,
      status: "starting",
      requested_method: method,
      qr_data: null,
      pairing_code: null,
      account_jid: null,
      error_message: null,
      created_at: nowIso,
      expires_at: new Date(
        now.getTime() + 120_000
      ).toISOString(),
      updated_at: nowIso,
      phone_ciphertext: null,
      phone_iv: null,
      phone_auth_tag: null,
    };

    // Encrypt Pair Code phone number before database storage.
    if (method === "code") {
      const encrypted = encrypt(phone);

      row.phone_ciphertext = encrypted.ciphertext;
      row.phone_iv = encrypted.iv;
      row.phone_auth_tag = encrypted.auth_tag;
    }

    const { error: saveError } = await supabase
      .from("jarvis_pairing_state")
      .upsert(row, { onConflict: "id" });

    if (saveError) throw saveError;

    // 8. Ask Railway Worker to start the new pairing.
    let workerResponse: Response;

    try {
      workerResponse = await workerRequest(
        "/pairing/start",
        "POST",
        {
          pairingId,
          method,
        }
      );
    } catch {
      await supabase
        .from("jarvis_pairing_state")
        .update({
          status: "failed",
          error_message: "Could not reach the Railway Worker.",
          qr_data: null,
          pairing_code: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1)
        .eq("pairing_id", pairingId);

      return jsonError(
        "Could not reach the Railway Worker.",
        502
      );
    }

    const workerResult = await workerResponse
      .json()
      .catch(() => ({} as Record<string, unknown>));

    if (!workerResponse.ok) {
      const message =
        typeof workerResult.error === "string"
          ? workerResult.error
          : `Worker returned HTTP ${workerResponse.status}.`;

      await supabase
        .from("jarvis_pairing_state")
        .update({
          status: "failed",
          error_message: message.slice(0, 500),
          qr_data: null,
          pairing_code: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1)
        .eq("pairing_id", pairingId);

      return jsonError(
        message,
        workerResponse.status === 409 ? 409 : 502
      );
    }

    return NextResponse.json(
      {
        ok: true,
        pairingId,
        method,
        message: "Pairing request accepted.",
      },
      {
        status: 202,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Pairing start error:", error);

    if (pairingId) {
      await supabase
        .from("jarvis_pairing_state")
        .update({
          status: "failed",
          error_message: "Pairing request could not be completed.",
          qr_data: null,
          pairing_code: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1)
        .eq("pairing_id", pairingId);
    }

    return jsonError(
      "Pairing request could not be completed.",
      500
    );
  }
}
