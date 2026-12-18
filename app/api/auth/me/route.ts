
import { NextRequest, NextResponse } from "next/server";
import { getGitHubIdentity } from "@/lib/pair-auth";
import { supabase } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const identity = await getGitHubIdentity(request);

    if (!identity) {
      return NextResponse.json(
        { authenticated: false },
        {
          status: 200,
          headers: { "Cache-Control": "no-store" },
        }
      );
    }

    const { data: bot, error } = await supabase
      .from("jarvis_bot_instances")
      .select("id,uid,status")
      .eq("github_identity_id", identity.ownerUserId)
      .maybeSingle();

    if (error) {
      console.error("GitHub account lookup failed:", error.message);

      return NextResponse.json(
        { authenticated: true, error: "Could not load Bot information." },
        { status: 503 }
      );
    }

    return NextResponse.json(
      {
        authenticated: true,
        github: {
          id: identity.githubUserId,
          login: identity.githubLogin,
        },
        bot: bot
          ? {
              uid: bot.uid,
              status: bot.status,
            }
          : null,
      },
      {
        headers: { "Cache-Control": "no-store" },
      }
    );
  } catch (error) {
    console.error(
      "Auth status error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      { authenticated: false, error: "Authentication check failed." },
      { status: 500 }
    );
  }
}
