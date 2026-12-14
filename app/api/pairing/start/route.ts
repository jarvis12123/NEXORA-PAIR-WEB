import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { supabase } from "@/lib/supabase";
import { encrypt } from "@/lib/crypto";
import { env } from "@/lib/env";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  let pairingId: string | undefined;
  try {
    const body = await req.json();
    const method = body?.method;
    if (method !== "qr" && method !== "code") {
      return NextResponse.json({ error: "method must be qr or code" }, { status: 400 });
    }

    const phone = typeof body.phone === "string" ? body.phone.replace(/\D/g, "") : "";
    if (method === "code" && !/^[1-9]\d{9,14}$/.test(phone)) {
      return NextResponse.json({ error: "Enter a valid international phone number without +." }, { status: 400 });
    }

    pairingId = randomUUID();
    const now = new Date().toISOString();
    const row: Record<string, unknown> = {
      id: 1,
      pairing_id: pairingId,
      status: "starting",
      requested_method: method,
      qr_data: null,
      pairing_code: null,
      account_jid: null,
      error_message: null,
      created_at: now,
      expires_at: new Date(Date.now() + 120_000).toISOString(),
      updated_at: now,
      phone_ciphertext: null,
      phone_iv: null,
      phone_auth_tag: null,
    };

    // The raw phone number is never sent to Railway or returned to the browser.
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

    const workerUrl = env("WORKER_API_URL").replace(/\/$/, "");
    const workerResponse = await fetch(`${workerUrl}/v1/pairing/start`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
      },
      // Worker reads/decrypts the phone from Supabase using the pairing ID.
      body: JSON.stringify({ pairingId, method }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const workerResult = await workerResponse.json().catch(() => ({}));
    if (!workerResponse.ok) {
      const message = typeof workerResult.error === "string" ? workerResult.error : `Worker returned ${workerResponse.status}`;
      await supabase.from("jarvis_pairing_state")
        .update({ status: "failed", error_message: message, updated_at: new Date().toISOString() })
        .eq("id", 1).eq("pairing_id", pairingId);
      return NextResponse.json({ error: message }, { status: workerResponse.status === 409 ? 409 : 502 });
    }

    return NextResponse.json({ ok: true, pairingId }, { status: 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Pairing request failed";
    if (pairingId) {
      await supabase.from("jarvis_pairing_state")
        .update({ status: "failed", error_message: message, updated_at: new Date().toISOString() })
        .eq("id", 1).eq("pairing_id", pairingId);
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
