
import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type WorkerStatus = {
  success?: boolean;
  worker?: {
    status?: string;
    active_mode?: string | null;
    socket_active?: boolean;
    heartbeat_at?: string | null;
  };
  whatsapp?: {
    connected?: boolean;
    session_status?: string;
    connected_at?: string | null;
    last_saved_at?: string | null;
    updated_at?: string | null;
  };
};

export async function GET() {
  try {
    const startedAt = Date.now();

    const [pairingResult, sessionResult, controlResult] =
      await Promise.all([
        supabase
          .from("jarvis_pairing_state")
          .select(
            "pairing_id,status,requested_method,qr_data,pairing_code,account_jid,error_message,updated_at,expires_at"
          )
          .eq("id", 1)
          .maybeSingle(),

        supabase
          .from("jarvis_session_state")
          .select(
            "session_id,status,last_saved_at,account_jid,connected_at"
          )
          .eq("id", 1)
          .maybeSingle(),

        supabase
          .from("jarvis_worker_control")
          .select(
            "worker_instance_id,active_mode,heartbeat_at"
          )
          .eq("id", 1)
          .maybeSingle(),
      ]);

    if (pairingResult.error) throw pairingResult.error;
    if (sessionResult.error) throw sessionResult.error;
    if (controlResult.error) throw controlResult.error;

    const supabasePing = Date.now() - startedAt;

    const pairing = pairingResult.data;
    const session = sessionResult.data;
    const control = controlResult.data;

    let workerHealthy = false;
    let workerPing: number | null = null;
    let workerStatus: WorkerStatus | null = null;

    // Public health check.
    try {
      const healthStarted = Date.now();

      const healthResponse = await fetch(
        `${env("WORKER_API_URL").replace(/\/+$/, "")}/health`,
        {
          method: "GET",
          cache: "no-store",
          signal: AbortSignal.timeout(5000),
        }
      );

      workerPing = Date.now() - healthStarted;
      workerHealthy = healthResponse.ok;
    } catch {
      workerHealthy = false;
    }

    // Authenticated live worker status.
    if (workerHealthy) {
      try {
        const statusResponse = await fetch(
          `${env("WORKER_API_URL").replace(/\/+$/, "")}/status`,
          {
            method: "GET",
            headers: {
              Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
            },
            cache: "no-store",
            signal: AbortSignal.timeout(5000),
          }
        );

        if (statusResponse.ok) {
          workerStatus =
            (await statusResponse.json()) as WorkerStatus;
        } else {
          workerHealthy = false;
        }
      } catch {
        workerHealthy = false;
      }
    }

    const isExpired =
      !!pairing?.expires_at &&
      new Date(pairing.expires_at).getTime() <= Date.now();

    const liveConnected =
      workerHealthy &&
      workerStatus?.success === true &&
      workerStatus.whatsapp?.connected === true &&
      workerStatus.worker?.socket_active === true;

    let status = "idle";

    if (liveConnected) {
      status = "connected";
    } else if (
      pairing &&
      ["starting", "qr", "code"].includes(pairing.status)
    ) {
      status = isExpired ? "expired" : pairing.status;
    } else if (!workerHealthy) {
      status = "worker_offline";
    } else {
      status =
        workerStatus?.whatsapp?.session_status ||
        session?.status ||
        pairing?.status ||
        "idle";
    }

    // Do not expose expired QR or pairing codes.
    const qrData =
      !isExpired && status === "qr"
        ? pairing?.qr_data ?? null
        : null;

    const pairingCode =
      !isExpired && status === "code"
        ? pairing?.pairing_code ?? null
        : null;

    return NextResponse.json(
      {
        pairing_id: pairing?.pairing_id ?? null,
        status,

        requested_method:
          pairing?.requested_method ?? null,

        qr_data: qrData,
        pairing_code: pairingCode,

        account_jid:
          workerStatus?.whatsapp?.connected
            ? session?.account_jid ||
              pairing?.account_jid ||
              null
            : null,

        session_id: session?.session_id ?? null,

        last_saved_at:
          workerStatus?.whatsapp?.last_saved_at ??
          session?.last_saved_at ??
          null,

        connected_at:
          workerStatus?.whatsapp?.connected_at ??
          session?.connected_at ??
          null,

        error_message:
          pairing?.error_message ?? null,

        supabase_status: "connected",
        supabase_ping_ms: supabasePing,

        worker_ping_ms: workerPing,
        worker_healthy: workerHealthy,

        worker_instance_id:
          control?.worker_instance_id ?? null,

        worker_mode:
          workerStatus?.worker?.active_mode ??
          control?.active_mode ??
          null,

        worker_heartbeat_at:
          workerStatus?.worker?.heartbeat_at ??
          control?.heartbeat_at ??
          null,

        expires_at: pairing?.expires_at ?? null,
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
          "X-Content-Type-Options": "nosniff",
        },
      }
    );
  } catch (error) {
    console.error("Pairing status error:", error);

    return NextResponse.json(
      {
        error: "Status unavailable.",
        status: "error",
        supabase_status: "error",
        supabase_ping_ms: null,
        worker_ping_ms: null,
        worker_healthy: false,
      },
      {
        status: 500,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  }
}
