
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
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export async function POST(request: NextRequest) {
  try {
    const origin = request.headers.get("origin");

    if (
      !origin ||
      new URL(origin).origin !== request.nextUrl.origin
    ) {
      return json({
        ok: false,
        error: "Invalid request origin."
      }, 403);
    }

    const context = await getOwnedBotContext(request);

    if (!context) {
      return json({
        ok: false,
        error: "GitHub login and Bot access are required."
      }, 401);
    }

    const { data: bot, error: botError } = await supabase
      .from("jarvis_bot_instances")
      .select("id")
      .eq("id", context.botId)
      .eq("owner_user_id", context.identity.websiteUserId)
      .eq("github_identity_id", context.identity.ownerUserId)
      .maybeSingle();

    if (botError || !bot) {
      return json({
        ok: false,
        error: "Bot ownership could not be verified."
      }, 403);
    }

    const { data: session, error: sessionError } =
      await supabase
        .from("jarvis_bot_session_state")
        .select("session_id")
        .eq("bot_id", bot.id)
        .maybeSingle();

    if (sessionError || !session) {
      return json({
        ok: false,
        error: "Bot session was not found."
      }, 404);
    }

    const workerBase = env("WORKER_API_URL")
      .replace(/\/+$/, "");

    const workerResponse = await fetch(
      `${workerBase}/session/forget`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env("WORKER_API_TOKEN")}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          botId: bot.id,
          sessionId: session.session_id
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(15000)
      }
    );

    const result = await workerResponse
      .json()
      .catch(() => ({}));

    if (
      !workerResponse.ok ||
      result.success !== true
    ) {
      return json({
        ok: false,
        error:
          typeof result.error === "string"
            ? result.error
            : "Worker could not remove the saved session."
      }, 502);
    }

    return json({
      ok: true,
      status: "logged_out",
      message: "Saved WhatsApp credentials removed."
    });
  } catch (error) {
    console.error(
      "WhatsApp session logout failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return json({
      ok: false,
      error: "Could not remove the WhatsApp session."
    }, 500);
  }
}
