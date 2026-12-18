
import { NextRequest, NextResponse } from "next/server";

import { supabase } from "@/lib/supabase";
import { env } from "@/lib/env";
import { getOwnedBotContext } from "@/lib/pair-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(
  body: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(request: NextRequest) {
  try {
    // 1. Verify same-origin request.
    const origin = request.headers.get("origin");

    if (
      !origin ||
      new URL(origin).origin !== request.nextUrl.origin
    ) {
      return json(
        { ok: false, error: "Invalid request origin." },
        403
      );
    }

    // 2. Verify GitHub identity and Bot ownership.
    const context = await getOwnedBotContext(request);

    if (!context) {
      return json(
        {
          ok: false,
          error: "GitHub login and your Bot access are required.",
        },
        401
      );
    }

    const botId = context.botId;

    // 3. Verify both Website User ownership and GitHub identity.
    const { data: bot, error: botError } = await supabase
      .from("jarvis_bot_instances")
      .select("id")
      .eq("id", botId)
      .eq("owner_user_id", context.identity.websiteUserId)
      .eq("github_identity_id", context.identity.ownerUserId)
      .maybeSingle();

    if (botError || !bot) {
      return json(
        { ok: false, error: "Bot ownership could not be verified." },
        403
      );
    }

    // 4. Retrieve this Bot's session.
    const { data: session, error: sessionError } =
      await supabase
        .from("jarvis_bot_session_state")
        .select("bot_id,session_id,status")
        .eq("bot_id", botId)
        .maybeSingle();

    if (sessionError || !session) {
      return json(
        { ok: false, error: "Bot session was not found." },
        404
      );
    }

    // This endpoint cancels temporary pairing only.
    // It does not disconnect a saved WhatsApp session.
    if (session.status === "connected") {
      return json(
        {
          ok: false,
          error:
            "This WhatsApp session is already saved. This endpoint only cancels temporary pairing.",
        },
        409
      );
    }

    // 5. Ask Railway Worker to cancel temporary pairing.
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
              : "Railway Worker could not cancel pairing.",
        },
        502
      );
    }

    // 6. Update only the matching pairing request.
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
        .eq("github_identity_id", context.identity.ownerUserId)
        .eq("pairing_id", pairingId)
        .in("status", ["queued", "starting", "qr", "code"]);

      if (updateError) {
        console.error(
          "Pairing update failed:",
          updateError.message
        );

        throw new Error("Could not update pairing state.");
      }
    }

    return json({
      ok: true,
      preserved: true,
      message:
        "Temporary pairing cancelled. Saved session data was preserved.",
    });
  } catch (error) {
    console.error(
      "Pairing disconnect error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not cancel pairing.",
      },
      500
    );
  }
}
