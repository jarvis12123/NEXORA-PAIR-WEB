
import { NextRequest, NextResponse } from "next/server";
import { createHash, randomUUID } from "node:crypto";
import { supabase } from "@/lib/supabase";
import { encrypt } from "@/lib/crypto";
import { env } from "@/lib/env";
import {
  getCapabilityFromRequest,
  saveCapabilityToken,
  setCapabilityCookie,
} from "@/lib/capability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PairMethod = "qr" | "code";

function jsonError(
  message: string,
  status: number,
  rawToken?: string | null
) {
  const response = NextResponse.json(
    { ok: false, error: message },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    }
  );

  if (rawToken) {
    setCapabilityCookie(response, rawToken);
  }

  return response;
}

function validOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");

  if (!origin) return false;

  try {
    return new URL(origin).origin === request.nextUrl.origin;
  } catch {
    return false;
  }
}

function rateBucket(
  request: NextRequest,
  scope: string
): string {
  const forwarded =
    request.headers.get("x-vercel-forwarded-for") ??
    request.headers.get("x-forwarded-for") ??
    "unknown";

  const ip = forwarded.split(",")[0].trim();

  return createHash("sha256")
    .update(`${scope}:${ip}`)
    .digest("hex");
}

async function consumeRateLimit(
  request: NextRequest,
  scope: string,
  limit: number,
  windowSeconds: number
): Promise<boolean> {
  const { data, error } = await supabase.rpc(
    "jarvis_consume_pair_rate_limit",
    {
      p_bucket_key: rateBucket(request, scope),
      p_limit: limit,
      p_window_seconds: windowSeconds,
    }
  );

  if (error) {
    console.error("Pair rate limit error:", error.message);
    throw new Error(
      "Rate limiting is temporarily unavailable."
    );
  }

  return data === true;
}

async function workerRequest(
  path: string,
  method: "GET" | "POST",
  body?: Record<string, unknown>
): Promise<Response> {
  const base = env("WORKER_API_URL").replace(/\/+$/, "");

  return fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
      ...(body
        ? { "Content-Type": "application/json" }
        : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
    signal: AbortSignal.timeout(12_000),
  });
}

async function createBotForNewCapability() {
  const botId = randomUUID();
  const sessionId = randomUUID();

  const { data: bot, error: botError } = await supabase
    .from("jarvis_bot_instances")
    .insert({
      id: botId,
      bot_name: "J.A.R.V.I.S.",
      status: "pairing_pending",
    })
    .select("id,uid,status")
    .single();

  if (botError || !bot) {
    throw new Error("Could not create your Bot instance.");
  }

  const { error: sessionError } = await supabase
    .from("jarvis_bot_session_state")
    .insert({
      bot_id: botId,
      session_id: sessionId,
      status: "idle",
    });

  if (sessionError) {
    await supabase
      .from("jarvis_bot_instances")
      .delete()
      .eq("id", botId);

    throw new Error(
      "Could not initialize your Bot session."
    );
  }

  return { bot, sessionId };
}

export async function POST(request: NextRequest) {
  let pairingId: string | null = null;
  let rawToken: string | null = null;
  let dispatchAttempted = false;

  try {
    if (!validOrigin(request)) {
      return jsonError("Invalid request origin.", 403);
    }

    if (
      !(await consumeRateLimit(
        request,
        "pair-start-ip",
        8,
        300
      ))
    ) {
      return jsonError(
        "Too many pairing requests. Try again later.",
        429
      );
    }

    let body: {
      method?: unknown;
      phone?: unknown;
    };

    try {
      body = await request.json();
    } catch {
      return jsonError("Invalid JSON request.", 400);
    }

    const method = body.method;

    if (method !== "qr" && method !== "code") {
      return jsonError(
        "Method must be qr or code.",
        400
      );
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

    const capability =
      await getCapabilityFromRequest(request);

    let botId: string;
    let sessionId: string;
    let uid: string;

    if (capability) {
      botId = capability.botId;

      const { data: bot, error: botError } =
        await supabase
          .from("jarvis_bot_instances")
          .select("id,uid,status")
          .eq("id", botId)
          .maybeSingle();

      if (botError || !bot) {
        return jsonError(
          "Your Bot access is unavailable.",
          401
        );
      }

      const { data: session, error: sessionError } =
        await supabase
          .from("jarvis_bot_session_state")
          .select("session_id,status")
          .eq("bot_id", botId)
          .maybeSingle();

      if (sessionError || !session) {
        return jsonError(
          "Your Bot session was not found.",
          404
        );
      }

      sessionId = session.session_id;
      uid = bot.uid;

      if (session.status === "connected") {
        return jsonError(
          "This WhatsApp session is already connected.",
          409
        );
      }

      const allowed = await consumeRateLimit(
        request,
        `pair-start-${botId}`,
        5,
        300
      );

      if (!allowed) {
        return jsonError(
          "Pairing limit reached. Try again later.",
          429
        );
      }
    } else {
      const created = await createBotForNewCapability();

      botId = created.bot.id;
      sessionId = created.sessionId;
      uid = created.bot.uid;

      rawToken = await saveCapabilityToken(botId);
    }

    // Prevent duplicate active pairing requests.
    const { data: activePairing, error: activeError } =
      await supabase
        .from("jarvis_bot_pairing_requests")
        .select(
          "pairing_id,status,expires_at,requested_method"
        )
        .eq("bot_id", botId)
        .in("status", [
          "queued",
          "starting",
          "qr",
          "code",
        ])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (activeError) {
      throw new Error(
        "Could not check existing pairing requests."
      );
    }

    if (
      activePairing?.expires_at &&
      new Date(activePairing.expires_at).getTime() >
        Date.now()
    ) {
      return jsonError(
        "A pairing request is already active. Wait for it to finish or expire.",
        409,
        rawToken
      );
    }

    // Confirm Worker health.
    const workerBase = env("WORKER_API_URL").replace(
      /\/+$/,
      ""
    );

    const health = await fetch(
      `${workerBase}/health`,
      {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      }
    );

    if (!health.ok) {
      return jsonError(
        "Railway Worker is not healthy.",
        503,
        rawToken
      );
    }

    // Verify this specific Bot session with Worker.
    const statusResponse = await workerRequest(
      `/status?botId=${encodeURIComponent(
        botId
      )}&sessionId=${encodeURIComponent(sessionId)}`,
      "GET"
    );

    if (!statusResponse.ok) {
      return jsonError(
        "Could not verify the Bot session with Railway.",
        502,
        rawToken
      );
    }

    const workerStatus = await statusResponse.json();

    if (workerStatus?.success !== true) {
      return jsonError(
        "Railway returned an invalid session status.",
        502,
        rawToken
      );
    }

    if (
      workerStatus?.whatsapp?.session_status ===
        "connected" ||
      workerStatus?.worker?.socket_active === true
    ) {
      return jsonError(
        "This Bot already has an active WhatsApp connection or pairing.",
        409,
        rawToken
      );
    }

    pairingId = randomUUID();

    const now = new Date();
    const expiresAt = new Date(
      now.getTime() + 120_000
    ).toISOString();

    const pairingRow: Record<string, unknown> = {
      pairing_id: pairingId,
      bot_id: botId,
      status: "queued",
      requested_method: method,
      expires_at: expiresAt,
      qr_data: null,
      pairing_code: null,
      account_jid: null,
      error_message: null,
    };

    if (method === "code") {
      const encrypted = encrypt(phone);

      pairingRow.phone_ciphertext =
        encrypted.ciphertext;
      pairingRow.phone_iv = encrypted.iv;
      pairingRow.phone_auth_tag =
        encrypted.auth_tag;
    }

    const { error: insertError } = await supabase
      .from("jarvis_bot_pairing_requests")
      .insert(pairingRow);

    if (insertError) {
      throw new Error(
        "Could not save the pairing request."
      );
    }

    // Worker owns session lifecycle.
    // Do NOT update jarvis_bot_session_state here.

    dispatchAttempted = true;

    let workerResponse: Response;

    try {
      workerResponse = await workerRequest(
        "/pairing/start",
        "POST",
        {
          botId,
          sessionId,
          pairingId,
          method,
        }
      );
    } catch (dispatchError) {
      // The request may have reached Worker even if
      // the website timed out. Keep the queued request
      // for status polling/reconciliation.
      console.error(
        "Worker pairing dispatch outcome is unknown:",
        dispatchError
      );

      const response = NextResponse.json(
        {
          ok: true,
          uid,
          pairingId,
          method,
          status: "starting",
          expiresAt,
          message:
            "Pairing request submitted. Worker acceptance is being confirmed.",
        },
        {
          status: 202,
          headers: {
            "Cache-Control": "no-store",
          },
        }
      );

      if (rawToken) {
        setCapabilityCookie(response, rawToken);
      }

      return response;
    }

    const workerResult = await workerResponse
      .json()
      .catch(() => ({}));

    if (!workerResponse.ok) {
      await supabase
        .from("jarvis_bot_pairing_requests")
        .update({
          status: "failed",
          error_message:
            typeof workerResult.error === "string"
              ? workerResult.error.slice(0, 400)
              : "Railway Worker rejected the pairing request.",
        })
        .eq("bot_id", botId)
        .eq("pairing_id", pairingId)
        .eq("status", "queued");

      // Never change session status here.
      const response = jsonError(
        typeof workerResult.error === "string"
          ? workerResult.error
          : "Railway Worker rejected the pairing request.",
        workerResponse.status === 409 ? 409 : 502,
        rawToken
      );

      return response;
    }

    const response = NextResponse.json(
      {
        ok: true,
        uid,
        pairingId,
        method,
        status: "starting",
        expiresAt,
      },
      {
        status: 202,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );

    if (rawToken) {
      setCapabilityCookie(response, rawToken);
    }

    return response;
  } catch (error) {
    console.error("Pairing start failed:", error);

    // If dispatch was attempted, its outcome may be
    // uncertain. Do not mark the request failed here.
    if (pairingId && !dispatchAttempted) {
      await supabase
        .from("jarvis_bot_pairing_requests")
        .update({
          status: "failed",
          error_message:
            "Pairing could not be started.",
        })
        .eq("pairing_id", pairingId)
        .eq("status", "queued");
    }

    return jsonError(
      error instanceof Error
        ? error.message
        : "Pairing could not be started.",
      500,
      rawToken
    );
  }
}
