
import { NextRequest, NextResponse } from "next/server";

import { getGitHubIdentity } from "@/lib/pair-auth";
import {
  createInstallIntent,
  GITHUB_APP_INSTALL_STATE_COOKIE,
} from "@/lib/github-app-install";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const identity = await getGitHubIdentity(request);

    if (!identity) {
      return NextResponse.redirect(
        new URL("/?auth_error=github_login_required", request.url)
      );
    }

    const { state, url } = await createInstallIntent(
      identity.websiteUserId,
      identity.githubUserId
    );

    const response = NextResponse.redirect(url);

    response.cookies.set(
      GITHUB_APP_INSTALL_STATE_COOKIE,
      state,
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/api/github/callback",
        maxAge: 600,
      }
    );

    return response;
  } catch (error) {
    console.error(
      "GitHub App installation start failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.redirect(
      new URL("/?auth_error=github_app_install_start_failed", request.url)
    );
  }
}
