
import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { supabase } from "@/lib/supabase";
import { encrypt } from "@/lib/crypto";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

    if (method === "code" && !/^[1-9]\d{9,14}$/.test(phone)) {
      return jsonError(
        "Enter a valid international phone number without +.",
        400
      );
    }

    // Check existing WhatsApp session.
    const { data: session, error: sessionError } =
      await supabase
        .from("jarvis_session_state")
        .select("status, account_jid")
        .eq("id", 1)
        .maybeSingle();

    if (sessionError) throw sessionError;

    if (session?.status === "connected") {
      return jsonError(
        "A WhatsApp session is already connected. Disconnect it before starting another pairing.",
        409
      );
    }

    // Check existing pairing request.
    const { data: current, error: currentError } =
      await supabase
        .from("jarvis_pairing_state")
        .select("pairing_id,status,expires_at")
        .eq("id", 1)
        .maybeSingle();

    if (currentError) throw currentError;

    const pendingStatuses = ["starting", "qr", "code"];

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

    // Encrypt phone before saving to Supabase.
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

    const workerUrl = env("WORKER_API_URL").replace(/\/+$/, "");

    let workerResponse: Response;

    try {
      workerResponse = await fetch(
        `${workerUrl}/pairing/start`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
          },
          body: JSON.stringify({
            pairingId,
            method,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(15_000),
        }
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Network error";

      await supabase
        .from("jarvis_pairing_state")
        .update({
          status: "failed",
          error_message: "Could not reach the Railway Worker.",
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1)
        .eq("pairing_id", pairingId);

      console.error("Railway connection error:", message);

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
    const message =
      error instanceof Error
        ? error.message
        : "Pairing request failed.";

    if (pairingId) {
      await supabase
        .from("jarvis_pairing_state")
        .update({
          status: "failed",
          error_message: message.slice(0, 500),
          updated_at: new Date().toISOString(),
        })
        .eq("id", 1)
        .eq("pairing_id", pairingId);
    }

    console.error("Pairing start error:", error);

    return jsonError(
      "Pairing request could not be completed.",
      500
    );
  }
}
