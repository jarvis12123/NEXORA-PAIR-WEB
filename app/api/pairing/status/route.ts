
import { NextRequest, NextResponse } from "next/server";

import { supabase } from "@/lib/supabase";
import { env } from "@/lib/env";
import { getOwnedBotContext } from "@/lib/pair-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

type WorkerStatusResponse = {
  success?: boolean;
  worker?: {
    status?: string;
    active_mode?: string;
    socket_active?: boolean;
    active_sessions?: number;
    starting_sessions?: number;
    max_active_sessions?: number;
    heartbeat_at?: string | null;
  };
  whatsapp?: {
    session_status?: string;
    account_jid?: string | null;
    connected_at?: string | null;
    last_saved_at?: string | null;
    updated_at?: string | null;
  };
};

type PairingStatus =
  | "idle"
  | "worker_offline"
  | "starting"
  | "qr"
  | "code"
  | "connected"
  | "disconnected"
  | "expired"
  | "failed"
  | "logged_out"
  | "error";

const HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  Pragma: "no-cache",
  Expires: "0",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
};

function json(
  body: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json(body, {
    status,
    headers: HEADERS,
  });
}

function safeString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0
    ? value
    : null;
}

function isExpired(value: string | null | undefined) {
  if (!value) return false;

  const timestamp = new Date(value).getTime();

  return (
    Number.isFinite(timestamp) &&
    timestamp <= Date.now()
  );
}

function isActive(status: string | null | undefined) {
  return (
    status === "queued" ||
    status === "starting" ||
    status === "qr" ||
    status === "code"
  );
}

async function fetchWorkerHealth(base: string) {
  try {
    const response = await fetch(`${base}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) return false;

    const data = await response.json();

    return data?.success === true;
  } catch {
    return false;
  }
}

async function fetchWorkerStatus(
  base: string,
  botId: string,
  sessionId: string
): Promise<{
  healthy: boolean;
  data: WorkerStatusResponse | null;
  pingMs: number | null;
}> {
  const started = Date.now();

  try {
    const url =
      `${base}/status?botId=${encodeURIComponent(botId)}` +
      `&sessionId=${encodeURIComponent(sessionId)}`;

    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });

    const pingMs = Date.now() - started;

    if (!response.ok) {
      return { healthy: false, data: null, pingMs };
    }

    const data =
      (await response.json()) as WorkerStatusResponse;

    if (data?.success !== true) {
      return { healthy: false, data: null, pingMs };
    }

    return { healthy: true, data, pingMs };
  } catch {
    return {
      healthy: false,
      data: null,
      pingMs: Date.now() - started,
    };
  }
}

export async function GET(request: NextRequest) {
  try {
    // 1. Verify GitHub identity AND Bot capability.
    const context = await getOwnedBotContext(request);

    if (!context) {
      return json(
        {
          ok: false,
          status: "unauthorized",
          error: "GitHub login and your Bot access are required.",
        },
        401
      );
    }

    const botId = context.botId;

    // 2. Verify both Website User ownership and GitHub identity.
    const { data: bot, error: botError } = await supabase
      .from("jarvis_bot_instances")
      .select("id,uid,status")
      .eq("id", botId)
      .eq("owner_user_id", context.identity.websiteUserId)
      .eq("github_identity_id", context.identity.ownerUserId)
      .maybeSingle();

    if (botError) {
      console.error("Bot lookup failed:", botError.message);

      return json(
        { ok: false, error: "Could not verify your Bot." },
        503
      );
    }

    if (!bot) {
      return json(
        { ok: false, error: "Bot was not found." },
        404
      );
    }

    // 3. Retrieve this Bot's session.
    const { data: session, error: sessionError } =
      await supabase
        .from("jarvis_bot_session_state")
        .select(
          "session_id,status,account_jid,connected_at,last_saved_at,updated_at"
        )
        .eq("bot_id", botId)
        .maybeSingle();

    if (sessionError) {
      console.error("Session lookup failed:", sessionError.message);

      return json(
        { ok: false, error: "Could not retrieve your session." },
        503
      );
    }

    if (!session) {
      return json(
        { ok: false, error: "Bot session was not found." },
        404
      );
    }

    // 4. Retrieve latest pairing request for this Bot and GitHub identity.
    const { data: pairing, error: pairingError } =
      await supabase
        .from("jarvis_bot_pairing_requests")
        .select(
          "pairing_id,status,requested_method,qr_data,pairing_code,account_jid,error_message,expires_at,updated_at"
        )
        .eq("bot_id", botId)
        .eq("github_identity_id", context.identity.ownerUserId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (pairingError) {
      console.error(
        "Pairing lookup failed:",
        pairingError.message
      );

      return json(
        { ok: false, error: "Could not retrieve pairing status." },
        503
      );
    }

    // 5. Check Railway Worker.
    const workerBase = env("WORKER_API_URL").replace(/\/+$/, "");

    let workerHealthy = await fetchWorkerHealth(workerBase);
    let workerStatus: WorkerStatusResponse | null = null;
    let workerPingMs: number | null = null;

    if (workerHealthy) {
      const live = await fetchWorkerStatus(
        workerBase,
        botId,
        session.session_id
      );

      workerHealthy = live.healthy;
      workerStatus = live.data;
      workerPingMs = live.pingMs;
    }

    // 6. Determine effective session status.
    const databaseStatus = safeString(session.status) ?? "idle";

    const liveStatus = safeString(
      workerStatus?.whatsapp?.session_status
    );

    const effectiveStatus =
      databaseStatus === "connected"
        ? "connected"
        : liveStatus ?? databaseStatus;

    const connected = effectiveStatus === "connected";
    const expired = isExpired(pairing?.expires_at);

    // 7. Determine pairing status.
    let status: PairingStatus = "idle";

    if (connected) {
      status = "connected";
    } else if (
      workerHealthy &&
      pairing &&
      isActive(pairing.status)
    ) {
      if (expired) {
        status = "expired";
      } else if (pairing.status === "queued") {
        status = "starting";
      } else {
        status = pairing.status as PairingStatus;
      }
    } else if (
      !workerHealthy &&
      (
        databaseStatus === "connecting" ||
        isActive(pairing?.status)
      )
    ) {
      status = "worker_offline";
    } else if (
      pairing &&
      (pairing.status === "expired" || expired)
    ) {
      status = "expired";
    } else if (pairing?.status === "failed") {
      status = "failed";
    } else if (effectiveStatus === "logged_out") {
      status = "logged_out";
    } else if (effectiveStatus === "error") {
      status = "error";
    } else if (
      effectiveStatus === "disconnected" ||
      pairing?.status === "disconnected"
    ) {
      status = "disconnected";
    } else if (!workerHealthy) {
      status = "worker_offline";
    }

    // 8. Expose pairing data only while active.
    const canDisplay =
      workerHealthy &&
      !connected &&
      !expired &&
      (status === "qr" || status === "code");

    const qrData =
      canDisplay && status === "qr"
        ? safeString(pairing?.qr_data)
        : null;

    const pairingCode =
      canDisplay && status === "code"
        ? safeString(pairing?.pairing_code)
        : null;

    // 9. Account details only after connection.
    const accountJid = connected
      ? (
          safeString(workerStatus?.whatsapp?.account_jid) ??
          safeString(session.account_jid) ??
          safeString(pairing?.account_jid)
        )
      : null;

    const connectedAt = connected
      ? (
          safeString(workerStatus?.whatsapp?.connected_at) ??
          safeString(session.connected_at)
        )
      : null;

    const lastSavedAt =
      safeString(workerStatus?.whatsapp?.last_saved_at) ??
      safeString(session.last_saved_at);

    // 10. Safe response.
    return json({
      ok: true,
      uid: bot.uid,
      bot_status: bot.status,

      session_id: session.session_id,
      session_status: effectiveStatus,

      status,
      pairing_id: pairing?.pairing_id ?? null,
      requested_method: pairing?.requested_method ?? null,

      qr_data: qrData,
      pairing_code: pairingCode,

      account_jid: accountJid,
      connected_at: connectedAt,
      last_saved_at: lastSavedAt,

      error_message:
        status === "failed" || status === "error"
          ? safeString(pairing?.error_message)
          : null,

      expires_at: pairing?.expires_at ?? null,

      worker_healthy: workerHealthy,
      worker_ping_ms: workerPingMs,

      worker_mode:
        workerStatus?.worker?.active_mode ?? null,

      worker_socket_active:
        workerStatus?.worker?.socket_active ?? false,

      worker_active_sessions:
        workerStatus?.worker?.active_sessions ?? 0,

      worker_max_active_sessions:
        workerStatus?.worker?.max_active_sessions ?? 5,

      worker_heartbeat_at:
        workerStatus?.worker?.heartbeat_at ?? null,

      updated_at: session.updated_at ?? null,
      server_time: new Date().toISOString(),
    });
  } catch (error) {
    console.error(
      "Pairing status error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return json(
      {
        ok: false,
        status: "error",
        error: "Could not load pairing status.",
      },
      500
    );
  }
}
