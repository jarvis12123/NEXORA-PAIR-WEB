import { NextRequest, NextResponse } from "next/server";

import { getGitHubIdentity } from "@/lib/pair-auth";
import { getWebsiteUser } from "@/lib/website-auth";
import { supabase } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "X-Content-Type-Options": "nosniff",
};

export async function GET(request: NextRequest) {
  try {
    const websiteUser = await getWebsiteUser();

    if (!websiteUser) {
      return NextResponse.json(
        {
          authenticated: false,
          websiteAuthenticated: false,
          github: null,
          bot: null,
        },
        { headers: HEADERS }
      );
    }

    const identity = await getGitHubIdentity(request);

    if (!identity) {
      return NextResponse.json(
        {
          authenticated: false,
          websiteAuthenticated: true,
          website: {
            email: websiteUser.email ?? null,
          },
          github: null,
          bot: null,
        },
        { headers: HEADERS }
      );
    }

    const { data: bots, error } = await supabase
      .from("jarvis_bot_instances")
      .select("id,uid,status,created_at")
      .eq("owner_user_id", websiteUser.id)
      .eq("github_identity_id", identity.ownerUserId)
      .order("created_at", { ascending: false })
      .limit(1);

    if (error) {
      console.error("Bot lookup failed:", error.message);

      return NextResponse.json(
        {
          authenticated: true,
          websiteAuthenticated: true,
          error: "Could not load Bot information.",
        },
        { status: 503, headers: HEADERS }
      );
    }

    const bot = bots?.[0] ?? null;

    return NextResponse.json(
      {
        authenticated: true,
        websiteAuthenticated: true,
        website: {
          email: websiteUser.email ?? null,
        },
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
      { headers: HEADERS }
    );
  } catch (error) {
    console.error(
      "Auth status error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      {
        authenticated: false,
        websiteAuthenticated: false,
        error: "Authentication check failed.",
      },
      { status: 500, headers: HEADERS }
    );
  }
}
