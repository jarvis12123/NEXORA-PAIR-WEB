import { NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { env } from "@/lib/env";

export const runtime = "nodejs";

export async function GET() {
  try {
    const supabaseStarted = Date.now();
    const [pairingResult, sessionResult, controlResult] = await Promise.all([
      supabase.from("jarvis_pairing_state")
        .select("pairing_id,status,requested_method,qr_data,pairing_code,account_jid,error_message,updated_at,expires_at")
        .eq("id", 1).maybeSingle(),
      supabase.from("jarvis_session_state")
        .select("session_id,status,last_saved_at,account_jid")
        .eq("id", 1).maybeSingle(),
      supabase.from("jarvis_worker_control")
        .select("worker_instance_id,active_mode,heartbeat_at")
        .eq("id", 1).maybeSingle(),
    ]);
    const supabasePing = Date.now() - supabaseStarted;
    if (pairingResult.error) throw pairingResult.error;
    if (sessionResult.error) throw sessionResult.error;
    if (controlResult.error) throw controlResult.error;

    let workerPing: number | null = null;
    let workerHealthy = false;
    try {
      const workerStarted = Date.now();
      const response = await fetch(`${env("WORKER_API_URL").replace(/\/$/, "")}/health`, {
        method: "GET",
        cache: "no-store",
        signal: AbortSignal.timeout(5_000),
      });
      workerPing = Date.now() - workerStarted;
      workerHealthy = response.ok;
    } catch {
      workerHealthy = false;
    }

    const pairing = pairingResult.data;
    const session = sessionResult.data;
    const control = controlResult.data;
    return NextResponse.json({
      pairing_id: pairing?.pairing_id ?? null,
      status: pairing?.status || session?.status || "idle",
      requested_method: pairing?.requested_method ?? null,
      qr_data: pairing?.qr_data ?? null,
      pairing_code: pairing?.pairing_code ?? null,
      account_jid: session?.account_jid || pairing?.account_jid || null,
      session_id: session?.session_id ?? null,
      last_saved_at: session?.last_saved_at ?? null,
      error_message: pairing?.error_message ?? null,
      supabase_status: "connected",
      supabase_ping_ms: supabasePing,
      worker_ping_ms: workerPing,
      worker_healthy: workerHealthy,
      worker_instance_id: control?.worker_instance_id ?? null,
      worker_mode: control?.active_mode ?? null,
      worker_heartbeat_at: control?.heartbeat_at ?? null,
      expires_at: pairing?.expires_at ?? null,
    }, { headers: { "Cache-Control": "no-store, max-age=0" } });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Status unavailable",
      supabase_status: "error",
    }, { status: 500, headers: { "Cache-Control": "no-store" } });
  }
}
