
import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { env } from "@/lib/env";
import { getCapabilityFromRequest } from "@/lib/capability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
};

function response(
  body: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json(body, { status, headers });
}

export async function GET(request: NextRequest) {
  try {
    const capability = await getCapabilityFromRequest(request);

    if (!capability) {
      return response(
        { ok: false, error: "Pairing access is required." },
        401
      );
    }

    const botId = capability.botId;

    const { data: bot, error: botError } = await supabase
      .from("jarvis_bot_instances")
      .select("id,uid,status")
      .eq("id", botId)
      .maybeSingle();

    if (botError || !bot) {
      return response(
        { ok: false, error: "Bot was not found." },
        404
      );
    }

    const { data: session, error: sessionError } = await supabase
      .from("jarvis_bot_session_state")
      .select(
        "session_id,status,account_jid,last_saved_at,connected_at"
      )
      .eq("bot_id", botId)
      .maybeSingle();

    if (sessionError || !session) {
      return response(
        { ok: false, error: "Bot session was not found." },
        404
      );
    }

    const { data: pairing, error: pairingError } = await supabase
      .from("jarvis_bot_pairing_requests")
      .select(
        "pairing_id,status,requested_method,qr_data,pairing_code,account_jid,error_message,expires_at,updated_at"
      )
      .eq("bot_id", botId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (pairingError) {
      throw new Error("Could not read the pairing request.");
    }

    const workerBase = env("WORKER_API_URL").replace(/\/+$/, "");

    let workerHealthy = false;
    let workerStatus: any = null;
    let workerPing: number | null = null;

    const healthStart = Date.now();

    try {
      const health = await fetch(`${workerBase}/health`, {
        cache: "no-store",
        signal: AbortSignal.timeout(5000),
      });

      workerPing = Date.now() - healthStart;
      workerHealthy = health.ok;
    } catch {
      workerHealthy = false;
    }

    if (workerHealthy) {
      try {
        const statusStart = Date.now();

        const live = await fetch(
          `${workerBase}/status?botId=${encodeURIComponent(botId)}&sessionId=${encodeURIComponent(session.session_id)}`,
          {
            headers: {
              Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
            },
            cache: "no-store",
            signal: AbortSignal.timeout(7000),
          }
        );

        workerPing = Date.now() - statusStart;

        if (live.ok) {
          const result = await live.json();

          if (result?.success === true) {
            workerStatus = result;
          } else {
            workerHealthy = false;
          }
        } else {
          workerHealthy = false;
        }
      } catch {
        workerHealthy = false;
      }
    }

    const expiresAt = pairing?.expires_at
      ? new Date(pairing.expires_at).getTime()
      : null;

    const expired =
      expiresAt !== null &&
      Number.isFinite(expiresAt) &&
      expiresAt <= Date.now();

    const workerSessionStatus =
      workerStatus?.whatsapp?.session_status ?? null;

    const isConnected =
      workerHealthy &&
      workerSessionStatus === "connected";

    let status = "idle";

    if (isConnected) {
      status = "connected";
    } else if (!workerHealthy) {
      status = "worker_offline";
    } else if (
      pairing &&
      ["queued", "starting", "qr", "code"].includes(pairing.status)
    ) {
      status = expired ? "expired" : pairing.status;
    } else if (
      workerSessionStatus &&
      workerSessionStatus !== "idle"
    ) {
      status = workerSessionStatus;
    } else {
      status = session.status || pairing?.status || "idle";
    }

    const pairingStillActive =
      !expired &&
      ["starting", "qr", "code"].includes(status);

    const qrData =
      workerHealthy && pairingStillActive && status === "qr"
        ? pairing?.qr_data ?? null
        : null;

    const pairingCode =
      workerHealthy && pairingStillActive && status === "code"
        ? pairing?.pairing_code ?? null
        : null;

    const accountJid = isConnected
      ? workerStatus?.whatsapp?.account_jid ??
        session.account_jid ??
        pairing?.account_jid ??
        null
      : null;

    return response({
      ok: true,
      uid: bot.uid,
      bot_status: bot.status,
      status,
      pairing_id: pairing?.pairing_id ?? null,
      requested_method: pairing?.requested_method ?? null,
      qr_data: qrData,
      pairing_code: pairingCode,
      account_jid: accountJid,
      session_status: workerSessionStatus ?? session.status,
      connected_at: isConnected
        ? workerStatus?.whatsapp?.connected_at ??
          session.connected_at ??
          null
        : null,
      last_saved_at:
        workerStatus?.whatsapp?.last_saved_at ??
        session.last_saved_at ??
        null,
      error_message: pairing?.error_message ?? null,
      expires_at: pairing?.expires_at ?? null,
      worker_healthy: workerHealthy,
      worker_ping_ms: workerPing,
      worker_mode: workerStatus?.worker?.active_mode ?? null,
      worker_heartbeat_at:
        workerStatus?.worker?.heartbeat_at ?? null,
    });
  } catch (error) {
    console.error("Pairing status error:", error);

    return response(
      {
        ok: false,
        status: "error",
        error: "Could not load pairing status.",
      },
      500
    );
  }
}
