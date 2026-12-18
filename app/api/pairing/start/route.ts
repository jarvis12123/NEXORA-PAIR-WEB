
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

import { getGitHubIdentity } from "@/lib/pair-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type PairMethod = "qr" | "code";

const ACTIVE_BOT_STATUSES = [
  "pairing_pending",
  "pairing",
  "session_saved",
  "running",
] as const;

function response(
  body: Record<string, unknown>,
  status = 200,
  rawToken?: string | null
) {
  const result = NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });

  if (rawToken) {
    setCapabilityCookie(result, rawToken);
  }

  return result;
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
    console.error(
      "Pair rate limit error:",
      error.message
    );

    throw new Error("Rate limiting is unavailable.");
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

/**
 * Ensure this Bot has exactly one session record.
 *
 * If the session is missing, create an idle session.
 * If another concurrent request creates it first,
 * retrieve and reuse that session.
 */
async function ensureBotSession(botId: string) {
  const { data: existing, error: lookupError } =
    await supabase
      .from("jarvis_bot_session_state")
      .select("session_id,status")
      .eq("bot_id", botId)
      .maybeSingle();

  if (lookupError) {
    console.error(
      "Bot session lookup failed:",
      lookupError.message
    );

    throw new Error(
      "Could not verify your Bot session."
    );
  }

  if (existing) {
    return existing;
  }

  const sessionId = randomUUID();

  const { error: insertError } = await supabase
    .from("jarvis_bot_session_state")
    .insert({
      bot_id: botId,
      session_id: sessionId,
      status: "idle",
    });

  if (!insertError) {
    return {
      session_id: sessionId,
      status: "idle",
    };
  }

  // Handle a concurrent request creating the same Bot session.
  if (insertError.code === "23505") {
    const { data: concurrentSession, error: retryError } =
      await supabase
        .from("jarvis_bot_session_state")
        .select("session_id,status")
        .eq("bot_id", botId)
        .maybeSingle();

    if (!retryError && concurrentSession) {
      return concurrentSession;
    }
  }

  console.error(
    "Bot session initialization failed:",
    insertError.message
  );

  throw new Error(
    "Could not initialize your Bot session."
  );
}

async function createBotForGitHubIdentity(
  identityId: string,
  websiteUserId: string
) {
  const botId = randomUUID();
  const sessionId = randomUUID();

  const { data: bot, error: botError } = await supabase
    .from("jarvis_bot_instances")
    .insert({
      id: botId,
      owner_user_id: websiteUserId,
      github_identity_id: identityId,
      bot_name: "J.A.R.V.I.S.",
      status: "pairing_pending",
    })
    .select(
      "id,uid,status,owner_user_id,github_identity_id"
    )
    .single();

  if (botError || !bot) {
    console.error(
      "Bot creation failed:",
      botError?.message
    );

    throw new Error("Could not create your Bot.");
  }

  const { error: sessionError } = await supabase
    .from("jarvis_bot_session_state")
    .insert({
      bot_id: botId,
      session_id: sessionId,
      status: "idle",
    });

  if (sessionError) {
    console.error(
      "Bot session creation failed:",
      sessionError.message
    );

    await supabase
      .from("jarvis_bot_instances")
      .delete()
      .eq("id", botId)
      .eq("owner_user_id", websiteUserId)
      .eq("github_identity_id", identityId);

    throw new Error(
      "Could not initialize your Bot session."
    );
  }

  return {
    bot,
    sessionId,
  };
}

async function findExistingOwnedBot(
  websiteUserId: string,
  identityId: string
) {
  const { data, error } = await supabase
    .from("jarvis_bot_instances")
    .select(
      "id,uid,status,owner_user_id,github_identity_id"
    )
    .eq("owner_user_id", websiteUserId)
    .in("status", [...ACTIVE_BOT_STATUSES])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    console.error(
      "Existing Bot lookup failed:",
      error.message
    );

    throw new Error(
      "Could not verify your existing Bot."
    );
  }

  if (!data) {
    return null;
  }

  if (data.github_identity_id !== identityId) {
    throw new Error(
      "An active Bot is already linked to another GitHub identity. Disconnect or resolve that Bot before using a different identity."
    );
  }

  return data;
}

export async function POST(request: NextRequest) {
  let pairingId: string | null = null;
  let botId: string | null = null;
  let rawToken: string | null = null;
  let dispatchAttempted = false;
  let websiteUserId: string | null = null;

  try {
    // 1. Same-origin protection.
    if (!validOrigin(request)) {
      return response(
        {
          ok: false,
          error: "Invalid request origin.",
        },
        403
      );
    }

    // 2. Require Website login and linked GitHub identity.
    const identity = await getGitHubIdentity(request);

    if (!identity) {
      return response(
        {
          ok: false,
          error:
            "Please sign in to your Website account and connect GitHub.",
          code: "GITHUB_LOGIN_REQUIRED",
        },
        401
      );
    }

    websiteUserId = identity.websiteUserId;

    // 3. IP and Website account rate limits.
    if (
      !(await consumeRateLimit(
        request,
        "pair-start-ip",
        8,
        300
      ))
    ) {
      return response(
        {
          ok: false,
          error: "Too many requests. Try again later.",
        },
        429
      );
    }

    if (
      !(await consumeRateLimit(
        request,
        `pair-start-user-${identity.websiteUserId}`,
        5,
        300
      ))
    ) {
      return response(
        {
          ok: false,
          error: "Your pairing limit has been reached.",
        },
        429
      );
    }

    // 4. Validate request body.
    let body: {
      method?: unknown;
      phone?: unknown;
    };

    try {
      body = await request.json();
    } catch {
      return response(
        {
          ok: false,
          error: "Invalid JSON request.",
        },
        400
      );
    }

    if (!body || typeof body !== "object") {
      return response(
        {
          ok: false,
          error: "Invalid request body.",
        },
        400
      );
    }

    const method = body.method;

    if (method !== "qr" && method !== "code") {
      return response(
        {
          ok: false,
          error: "Method must be qr or code.",
        },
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
      return response(
        {
          ok: false,
          error:
            "Enter a valid international phone number without +.",
        },
        400
      );
    }

    // 5. Resolve Bot through capability or ownership.
    const capability =
      await getCapabilityFromRequest(request);

    let sessionId: string;
    let uid: string;

    if (capability) {
      // Existing capability: verify both ownership dimensions.
      botId = capability.botId;

      const { data: bot, error: botError } =
        await supabase
          .from("jarvis_bot_instances")
          .select(
            "id,uid,status,github_identity_id,owner_user_id"
          )
          .eq("id", botId)
          .maybeSingle();

      if (botError || !bot) {
        return response(
          {
            ok: false,
            error: "Your Bot access is unavailable.",
          },
          401
        );
      }

      if (
        bot.github_identity_id !== identity.ownerUserId ||
        bot.owner_user_id !== identity.websiteUserId
      ) {
        return response(
          {
            ok: false,
            error:
              "This Bot does not belong to your Website account.",
          },
          403
        );
      }

      // FIX: initialize a missing session instead of returning 404.
      const session = await ensureBotSession(botId);

      if (session.status === "connected") {
        return response(
          {
            ok: false,
            error:
              "This WhatsApp session is already connected.",
          },
          409
        );
      }

      sessionId = session.session_id;
      uid = bot.uid;

      if (
        !(await consumeRateLimit(
          request,
          `pair-start-bot-${botId}`,
          5,
          300
        ))
      ) {
        return response(
          {
            ok: false,
            error: "Pairing limit reached.",
          },
          429
        );
      }
    } else {
      // Reuse an existing Bot only when both owners match.
      const existingBot = await findExistingOwnedBot(
        identity.websiteUserId,
        identity.ownerUserId
      );

      if (existingBot) {
        botId = existingBot.id;
        uid = existingBot.uid;

        // FIX: repair a missing session for this owned Bot.
        const session = await ensureBotSession(existingBot.id);

        if (session.status === "connected") {
          return response(
            {
              ok: false,
              error:
                "This WhatsApp session is already connected.",
            },
            409
          );
        }

        sessionId = session.session_id;
      } else {
        const created = await createBotForGitHubIdentity(
          identity.ownerUserId,
          identity.websiteUserId
        );

        botId = created.bot.id;
        sessionId = created.sessionId;
        uid = created.bot.uid;
      }

      if (!botId) {
        return response(
          {
            ok: false,
            error: "Could not resolve your Bot identity.",
          },
          500
        );
      }

      // Save a capability for this verified Bot.
      rawToken = await saveCapabilityToken(botId);
    }

    if (!botId) {
      return response(
        {
          ok: false,
          error: "Could not resolve your Bot identity.",
        },
        500
      );
    }

    // 6. Prevent duplicate active pairing requests.
    const {
      data: activePairing,
      error: activeError,
    } = await supabase
      .from("jarvis_bot_pairing_requests")
      .select("pairing_id,status,expires_at")
      .eq("bot_id", botId)
      .eq("owner_user_id", identity.websiteUserId)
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
      return response(
        {
          ok: false,
          error: "A pairing request is already active.",
        },
        409,
        rawToken
      );
    }

    // 7. Confirm Railway Worker health.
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
      return response(
        {
          ok: false,
          error: "Railway Worker is not healthy.",
        },
        503,
        rawToken
      );
    }

    // 8. Verify this Bot's Worker session.
    const statusResponse = await workerRequest(
      `/status?botId=${encodeURIComponent(botId)}&sessionId=${encodeURIComponent(sessionId)}`,
      "GET"
    );

    if (!statusResponse.ok) {
      return response(
        {
          ok: false,
          error: "Could not verify the Worker session.",
        },
        502,
        rawToken
      );
    }

    const workerStatus = await statusResponse.json();

    if (workerStatus?.success !== true) {
      return response(
        {
          ok: false,
          error: "Invalid Worker session response.",
        },
        502,
        rawToken
      );
    }

    // Only inspect this Bot's own WhatsApp session.
    if (
      workerStatus?.whatsapp?.session_status ===
      "connected"
    ) {
      return response(
        {
          ok: false,
          error:
            "This Bot already has an active WhatsApp connection.",
        },
        409,
        rawToken
      );
    }

    // 9. Save pairing request.
    pairingId = randomUUID();

    const expiresAt = new Date(
      Date.now() + 120_000
    ).toISOString();

    const pairingRow: Record<string, unknown> = {
      pairing_id: pairingId,
      bot_id: botId,
      owner_user_id: identity.websiteUserId,
      github_identity_id: identity.ownerUserId,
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
      console.error(
        "Pairing insert failed:",
        insertError.message
      );

      throw new Error(
        "Could not save the pairing request."
      );
    }

    // 10. Dispatch to Railway Worker.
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
    } catch (error) {
      // Timeout does not prove that Worker rejected the request.
      console.error(
        "Worker dispatch outcome unknown:",
        error
      );

      return response(
        {
          ok: true,
          uid,
          pairingId,
          method,
          status: "starting",
          expiresAt,
          message: "Pairing request submitted.",
        },
        202,
        rawToken
      );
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
              : "Railway Worker rejected the request.",
        })
        .eq("bot_id", botId)
        .eq("pairing_id", pairingId)
        .eq("owner_user_id", identity.websiteUserId)
        .eq("status", "queued");

      return response(
        {
          ok: false,
          error:
            typeof workerResult.error === "string"
              ? workerResult.error
              : "Railway Worker rejected the request.",
        },
        workerResponse.status === 409 ? 409 : 502,
        rawToken
      );
    }

    return response(
      {
        ok: true,
        uid,
        pairingId,
        method,
        status: "starting",
        expiresAt,
      },
      202,
      rawToken
    );
  } catch (error) {
    console.error(
      "Pairing start failed:",
      error instanceof Error
        ? error.message
        : "Unknown error"
    );

    if (pairingId && !dispatchAttempted) {
      await supabase
        .from("jarvis_bot_pairing_requests")
        .update({
          status: "failed",
          error_message: "Pairing could not be started.",
        })
        .eq("pairing_id", pairingId)
        .eq("bot_id", botId)
        .eq("owner_user_id", websiteUserId)
        .eq("status", "queued");
    }

    const message =
      error instanceof Error
        ? error.message
        : "Pairing could not be started.";

    return response(
      {
        ok: false,
        error: message,
      },
      message.includes("another GitHub identity")
        ? 409
        : 500,
      rawToken
    );
  }
}
