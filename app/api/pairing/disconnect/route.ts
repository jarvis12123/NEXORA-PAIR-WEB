import { NextResponse } from "next/server";
import { env } from "@/lib/env";

export const runtime = "nodejs";

export async function POST() {
  try {
    const response = await fetch(`${env("WORKER_API_URL").replace(/\/$/, "")}/v1/pairing/disconnect`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ preserveSession: true }),
      signal: AbortSignal.timeout(12_000),
      cache: "no-store",
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      return NextResponse.json({ error: result.error || `Worker returned ${response.status}` }, { status: 502 });
    }
    return NextResponse.json({ ok: true, preserved: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Disconnect failed" }, { status: 502 });
  }
}
