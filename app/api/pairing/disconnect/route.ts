
import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { env } from "@/lib/env";
import { getCapabilityFromRequest } from "@/lib/capability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(
  body: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");

    if (!origin || new URL(origin).origin !== request.nextUrl.origin) {
      return json({ ok: false, error: "Invalid request origin." }, 403);
    }

    const capability = await getCapabilityFromRequest(request);

    if (!capability) {
      return json({ ok: false, error: "Pairing access is required." }, 401);
    }

    const botId = capability.botId;

    const { data: session, error: sessionError } = await supabase
      .from("jarvis_bot_session_state")
      .select("bot_id,session_id,status")
      .eq("bot_id", botId)
      .maybeSingle();

    if (sessionError || !session) {
      return json({ ok: false, error: "Bot session was not found." }, 404);
    }

    if (session.status === "connected") {
      return json(
        {
          ok: false,
          error:
            "This session is already saved. This endpoint only cancels temporary pairing and does not disconnect a saved WhatsApp account.",
        },
        409
      );
    }

    const workerBase = env("WORKER_API_URL").replace(/\/+$/, "");

    const workerResponse = await fetch(
      `${workerBase}/pairing/disconnect`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          botId,
          sessionId: session.session_id,
          preserveSession: true,
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(12_000),
      }
    );

    const workerResult = await workerResponse
      .json()
      .catch(() => ({}));

    if (!workerResponse.ok) {
      return json(
        {
          ok: false,
          error:
            typeof workerResult.error === "string"
              ? workerResult.error
              : "Railway Worker could not cancel the pairing.",
        },
        502
      );
    }

    const pairingId =
      typeof workerResult.pairingId === "string"
        ? workerResult.pairingId
        : null;

    if (pairingId) {
      const { error: updateError } = await supabase
        .from("jarvis_bot_pairing_requests")
        .update({
          status: "disconnected",
          qr_data: null,
          pairing_code: null,
          updated_at: new Date().toISOString(),
        })
        .eq("bot_id", botId)
        .eq("pairing_id", pairingId)
        .in("status", ["queued", "starting", "qr", "code"]);

      if (updateError) {
        throw new Error("Could not update the pairing state.");
      }
    }

    return json({
      ok: true,
      preserved: true,
      message: "Temporary pairing cancelled. Saved session data was preserved.",
    });
  } catch (error) {
    console.error("Pairing disconnect error:", error);

    return json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not cancel the pairing.",
      },
      500
    );
  }
}
