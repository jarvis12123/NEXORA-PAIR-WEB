import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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
          .select("session_id,status,last_saved_at,account_jid")
          .eq("id", 1)
          .maybeSingle(),

        supabase
          .from("jarvis_worker_control")
          .select("worker_instance_id,active_mode,heartbeat_at")
          .eq("id", 1)
          .maybeSingle(),
      ]);

    const supabasePing = Date.now() - startedAt;

    if (pairingResult.error) throw pairingResult.error;
    if (sessionResult.error) throw sessionResult.error;
    if (controlResult.error) throw controlResult.error;

    let workerPing: number | null = null;
    let workerHealthy = false;

    try {
      const workerStartedAt = Date.now();

      const response = await fetch(
        `${env("WORKER_API_URL").replace(/\/+$/, "")}/health`,
        {
          method: "GET",
          cache: "no-store",
          signal: AbortSignal.timeout(5_000),
        }
      );

      workerPing = Date.now() - workerStartedAt;
      workerHealthy = response.ok;
    } catch {
      workerHealthy = false;
    }

    const pairing = pairingResult.data;
    const session = sessionResult.data;
    const control = controlResult.data;

    const isExpired =
      !!pairing?.expires_at &&
      new Date(pairing.expires_at).getTime() <= Date.now();

    let status = "idle";

    if (session?.status === "connected") {
      status = "connected";
    } else if (
      pairing &&
      ["starting", "qr", "code"].includes(pairing.status)
    ) {
      status = isExpired ? "expired" : pairing.status;
    } else {
      status =
        session?.status ||
        pairing?.status ||
        "idle";
    }

    // Never expose expired QR data or pairing codes.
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
          session?.account_jid ||
          pairing?.account_jid ||
          null,

        session_id: session?.session_id ?? null,
        last_saved_at: session?.last_saved_at ?? null,

        error_message:
          pairing?.error_message ?? null,

        supabase_status: "connected",
        supabase_ping_ms: supabasePing,

        worker_ping_ms: workerPing,
        worker_healthy: workerHealthy,

        worker_instance_id:
          control?.worker_instance_id ?? null,

        worker_mode:
          control?.active_mode ?? null,

        worker_heartbeat_at:
          control?.heartbeat_at ?? null,

        expires_at: pairing?.expires_at ?? null,
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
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
