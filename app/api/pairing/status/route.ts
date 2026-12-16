
import {
  NextRequest,
  NextResponse
} from "next/server";

import { supabase } from "@/lib/supabase";
import { env } from "@/lib/env";
import {
  getCapabilityFromRequest
} from "@/lib/capability";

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

const RESPONSE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
  "Pragma": "no-cache",
  "Expires": "0",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
};

function jsonResponse(
  body: Record<string, unknown>,
  status = 200
): NextResponse {
  return NextResponse.json(
    body,
    {
      status,
      headers: RESPONSE_HEADERS
    }
  );
}

function isValidDate(value: string | null | undefined): boolean {
  if (!value) {
    return false;
  }

  return Number.isFinite(
    new Date(value).getTime()
  );
}

function isExpired(
  expiresAt: string | null | undefined
): boolean {
  if (!expiresAt || !isValidDate(expiresAt)) {
    return false;
  }

  return new Date(expiresAt).getTime() <= Date.now();
}

function isActivePairingStatus(
  status: string | null | undefined
): boolean {
  return (
    status === "queued" ||
    status === "starting" ||
    status === "qr" ||
    status === "code"
  );
}

function safeString(
  value: unknown
): string | null {
  return (
    typeof value === "string" &&
    value.length > 0
  )
    ? value
    : null;
}

async function fetchWorkerHealth(
  workerBase: string
): Promise<boolean> {
  try {
    const result = await fetch(
      `${workerBase}/health`,
      {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(5000)
      }
    );

    if (!result.ok) {
      return false;
    }

    const data = await result.json();

    return data?.success === true;
  } catch {
    return false;
  }
}

async function fetchWorkerStatus(
  workerBase: string,
  botId: string,
  sessionId: string
): Promise<{
  healthy: boolean;
  data: WorkerStatusResponse | null;
  pingMs: number | null;
}> {
  const startedAt = Date.now();

  try {
    const url =
      `${workerBase}/status` +
      `?botId=${encodeURIComponent(botId)}` +
      `&sessionId=${encodeURIComponent(sessionId)}`;

    const result = await fetch(
      url,
      {
        method: "GET",
        headers: {
          Authorization:
            `Bearer ${env("WORKER_API_TOKEN")}`
        },
        cache: "no-store",
        signal: AbortSignal.timeout(7000)
      }
    );

    const pingMs = Date.now() - startedAt;

    if (!result.ok) {
      return {
        healthy: false,
        data: null,
        pingMs
      };
    }

    const data =
      await result.json() as WorkerStatusResponse;

    if (data?.success !== true) {
      return {
        healthy: false,
        data: null,
        pingMs
      };
    }

    return {
      healthy: true,
      data,
      pingMs
    };
  } catch {
    return {
      healthy: false,
      data: null,
      pingMs: Date.now() - startedAt
    };
  }
}

export async function GET(
  request: NextRequest
): Promise<NextResponse> {
  try {
    // -----------------------------------------------
    // 1. Verify capability ownership
    // -----------------------------------------------

    const capability =
      await getCapabilityFromRequest(request);

    if (!capability) {
      return jsonResponse(
        {
          ok: false,
          status: "unauthorized",
          error: "Pairing access is required."
        },
        401
      );
    }

    const botId = capability.botId;

    // -----------------------------------------------
    // 2. Verify Bot instance
    // -----------------------------------------------

    const {
      data: bot,
      error: botError
    } = await supabase
      .from("jarvis_bot_instances")
      .select("id,uid,status")
      .eq("id", botId)
      .maybeSingle();

    if (botError) {
      console.error(
        "Bot status lookup failed:",
        botError.message
      );

      return jsonResponse(
        {
          ok: false,
          error: "Could not verify the Bot."
        },
        503
      );
    }

    if (!bot) {
      return jsonResponse(
        {
          ok: false,
          error: "Bot was not found."
        },
        404
      );
    }

    // -----------------------------------------------
    // 3. Retrieve this Bot's session
    // -----------------------------------------------

    const {
      data: session,
      error: sessionError
    } = await supabase
      .from("jarvis_bot_session_state")
      .select(
        [
          "session_id",
          "status",
          "account_jid",
          "connected_at",
          "last_saved_at",
          "updated_at"
        ].join(",")
      )
      .eq("bot_id", botId)
      .maybeSingle();

    if (sessionError) {
      console.error(
        "Session status lookup failed:",
        sessionError.message
      );

      return jsonResponse(
        {
          ok: false,
          error: "Could not retrieve the Bot session."
        },
        503
      );
    }

    if (!session) {
      return jsonResponse(
        {
          ok: false,
          error: "Bot session was not found."
        },
        404
      );
    }

    // -----------------------------------------------
    // 4. Retrieve latest pairing request
    // -----------------------------------------------

    const {
      data: pairing,
      error: pairingError
    } = await supabase
      .from("jarvis_bot_pairing_requests")
      .select(
        [
          "pairing_id",
          "status",
          "requested_method",
          "qr_data",
          "pairing_code",
          "account_jid",
          "error_message",
          "expires_at",
          "updated_at"
        ].join(",")
      )
      .eq("bot_id", botId)
      .order(
        "created_at",
        {
          ascending: false
        }
      )
      .limit(1)
      .maybeSingle();

    if (pairingError) {
      console.error(
        "Pairing request lookup failed:",
        pairingError.message
      );

      return jsonResponse(
        {
          ok: false,
          error: "Could not retrieve the pairing request."
        },
        503
      );
    }

    // -----------------------------------------------
    // 5. Check Railway Worker
    // -----------------------------------------------

    const workerBase =
      env("WORKER_API_URL").replace(/\/+$/, "");

    const healthStart = Date.now();

    const workerHealth = await fetchWorkerHealth(
      workerBase
    );

    const healthPingMs =
      Date.now() - healthStart;

    let workerHealthy = workerHealth;

    let workerStatus:
      WorkerStatusResponse | null = null;

    let workerPingMs: number | null =
      healthPingMs;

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

    // -----------------------------------------------
    // 6. Determine authoritative session status
    // -----------------------------------------------

    const databaseSessionStatus =
      safeString(session.status) ?? "idle";

    const liveSessionStatus =
      safeString(
        workerStatus?.whatsapp?.session_status
      );

    const effectiveSessionStatus =
      databaseSessionStatus === "connected"
        ? "connected"
        : liveSessionStatus ?? databaseSessionStatus;

    const isConnected =
      effectiveSessionStatus === "connected";

    // -----------------------------------------------
    // 7. Determine pairing status
    // -----------------------------------------------

    const pairingExpired = isExpired(
      pairing?.expires_at
    );

    let status: PairingStatus = "idle";

    if (isConnected) {
      status = "connected";
    } else if (
      workerHealthy &&
      pairing &&
      isActivePairingStatus(pairing.status)
    ) {
      if (pairingExpired) {
        status = "expired";
      } else if (
        pairing.status === "queued"
      ) {
        status = "starting";
      } else {
        status = pairing.status as PairingStatus;
      }
    } else if (
      !workerHealthy &&
      (
        databaseSessionStatus === "connecting" ||
        isActivePairingStatus(pairing?.status)
      )
    ) {
      status = "worker_offline";
    } else if (
      pairing &&
      (
        pairing.status === "expired" ||
        pairingExpired
      )
    ) {
      status = "expired";
    } else if (
      pairing?.status === "failed"
    ) {
      status = "failed";
    } else if (
      effectiveSessionStatus === "logged_out"
    ) {
      status = "logged_out";
    } else if (
      effectiveSessionStatus === "error"
    ) {
      status = "error";
    } else if (
      effectiveSessionStatus === "disconnected" ||
      pairing?.status === "disconnected"
    ) {
      status = "disconnected";
    } else if (!workerHealthy) {
      status = "worker_offline";
    } else {
      status = "idle";
    }

    // -----------------------------------------------
    // 8. Expose QR / Pair Code only while active
    // -----------------------------------------------

    const pairingCanDisplay =
      workerHealthy &&
      !isConnected &&
      !pairingExpired &&
      (
        status === "qr" ||
        status === "code"
      );

    const qrData =
      pairingCanDisplay &&
      status === "qr"
        ? safeString(pairing?.qr_data)
        : null;

    const pairingCode =
      pairingCanDisplay &&
      status === "code"
        ? safeString(pairing?.pairing_code)
        : null;

    // -----------------------------------------------
    // 9. Reveal WhatsApp account details only
    //    after successful connection
    // -----------------------------------------------

    const accountJid = isConnected
      ? (
          safeString(
            workerStatus?.whatsapp?.account_jid
          ) ??
          safeString(session.account_jid) ??
          safeString(pairing?.account_jid)
        )
      : null;

    const connectedAt = isConnected
      ? (
          safeString(
            workerStatus?.whatsapp?.connected_at
          ) ??
          safeString(session.connected_at)
        )
      : null;

    const lastSavedAt =
      safeString(
        workerStatus?.whatsapp?.last_saved_at
      ) ??
      safeString(session.last_saved_at);

    // -----------------------------------------------
    // 10. Return safe status response
    // -----------------------------------------------

    return jsonResponse({
      ok: true,

      uid: bot.uid,
      bot_status: bot.status,

      session_id: session.session_id,
      session_status: effectiveSessionStatus,

      status,

      pairing_id:
        pairing?.pairing_id ?? null,

      requested_method:
        pairing?.requested_method ?? null,

      qr_data: qrData,
      pairing_code: pairingCode,

      account_jid: accountJid,

      connected_at: connectedAt,
      last_saved_at: lastSavedAt,

      error_message:
        status === "failed" || status === "error"
          ? safeString(pairing?.error_message)
          : null,

      expires_at:
        pairing?.expires_at ?? null,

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

      updated_at:
        session.updated_at ?? null,

      server_time: new Date().toISOString()
    });

  } catch (error) {
    console.error(
      "Pairing status error:",
      error instanceof Error
        ? error.message
        : "Unknown error"
    );

    return jsonResponse(
      {
        ok: false,
        status: "error",
        error: "Could not load pairing status."
      },
      500
    );
  }
}
