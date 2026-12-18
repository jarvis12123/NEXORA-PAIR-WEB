
import { NextRequest, NextResponse } from "next/server";
import {
  GITHUB_SESSION_COOKIE,
  getGitHubAccessToken,
} from "@/lib/github-oauth";
import { getGitHubIdentity } from "@/lib/pair-auth";
import { getInstallations } from "@/lib/github-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

    const installations = await getInstallations(token);

    return NextResponse.json(
      {
        installations: installations.map((item) => ({
          id: item.id,
          account: item.account
            ? {
                id: item.account.id,
                login: item.account.login,
                type: item.account.type,
              }
            : null,
          repositorySelection: item.repository_selection,
          targetType: item.target_type,
        })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error";

    console.error("GitHub installations lookup:", message);

    return NextResponse.json(
      { error: "Could not load GitHub App installations." },
      { status: message === "GITHUB_TOKEN_EXPIRED" ? 401 : 502 }
    );
  }
}
