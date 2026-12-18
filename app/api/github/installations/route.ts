
import { NextRequest, NextResponse } from "next/server";
import {
  GITHUB_SESSION_COOKIE,
  getGitHubAccessToken,
} from "@/lib/github-oauth";
import { getGitHubIdentity } from "@/lib/pair-auth";
import { getInstallations } from "@/lib/github-api";
import { supabase } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const APP_ID = 6247753;

export async function GET(request: NextRequest) {
  try {
    const identity = await getGitHubIdentity(request);
    const session = request.cookies.get(GITHUB_SESSION_COOKIE)?.value;

    if (!identity || !session) {
      return NextResponse.json(
        { error: "GitHub login required." },
        { status: 401 }
      );
    }

    const token = await getGitHubAccessToken(session);

    if (!token) {
      return NextResponse.json(
        { error: "GitHub access token unavailable. Sign in again." },
        { status: 401 }
      );
    }

    const { data: saved, error: savedError } = await supabase
      .from("jarvis_github_app_installations")
      .select(
        "installation_id,account_login,account_type,repository_selection"
      )
      .eq("app_id", APP_ID)
      .eq("website_user_id", identity.websiteUserId)
      .eq("github_user_id", identity.githubUserId);

    if (savedError) {
      console.error("Saved installation lookup:", savedError.message);

      return NextResponse.json(
        { error: "Could not verify saved App installations." },
        { status: 503 }
      );
    }

    const githubInstallations = await getInstallations(token);

    const savedIds = new Map(
      (saved ?? []).map((item) => [
        Number(item.installation_id),
        item,
      ])
    );

    const installations = githubInstallations
      .filter((item) => savedIds.has(Number(item.id)))
      .filter((item) => {
        const stored = savedIds.get(Number(item.id));

        return (
          !!stored &&
          (stored.account_login ?? "").toLowerCase() ===
            (item.account?.login ?? "").toLowerCase()
        );
      })
      .map((item) => {
        const stored = savedIds.get(Number(item.id))!;

        return {
          id: item.id,
          account: item.account
            ? {
                id: item.account.id,
                login: item.account.login,
                type: item.account.type,
              }
            : null,
          repositorySelection: stored.repository_selection,
          targetType: item.target_type,
        };
      });

    return NextResponse.json(
      { installations },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error";

    console.error("GitHub installations lookup:", message);

    return NextResponse.json(
      { error: "Could not load verified GitHub App installations." },
      { status: message === "GITHUB_TOKEN_EXPIRED" ? 401 : 502 }
    );
  }
}
