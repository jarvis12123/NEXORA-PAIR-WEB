import { NextRequest, NextResponse } from "next/server";

import {
  exchangeGitHubCode,
  createWebSession,
  verifyOAuthState,
  GITHUB_SESSION_COOKIE,
  GITHUB_STATE_COOKIE,
  GITHUB_VERIFIER_COOKIE,
  GITHUB_SESSION_MAX_AGE,
} from "@/lib/github-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clearOAuthCookies(response: NextResponse) {
  for (const name of [
    GITHUB_STATE_COOKIE,
    GITHUB_VERIFIER_COOKIE,
  ]) {
    response.cookies.set(name, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/github/callback",
      maxAge: 0,
    });
  }
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const receivedState =
    request.nextUrl.searchParams.get("state");

  const expectedState =
    request.cookies.get(GITHUB_STATE_COOKIE)?.value;

  const verifier =
    request.cookies.get(GITHUB_VERIFIER_COOKIE)?.value;

  if (
    !code ||
    !receivedState ||
    !expectedState ||
    !verifier ||
    !verifyOAuthState(expectedState, receivedState)
  ) {
    const response = NextResponse.redirect(
      new URL("/?auth_error=invalid_oauth_state", request.url)
    );

    clearOAuthCookies(response);
    return response;
  }

  try {
    const githubUser = await exchangeGitHubCode(
      code,
      verifier
    );

    const sessionToken = await createWebSession(
      githubUser
    );

    const response = NextResponse.redirect(
      new URL("/?github_login=success", request.url)
    );

    response.cookies.set(GITHUB_SESSION_COOKIE, sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: GITHUB_SESSION_MAX_AGE,
    });

    clearOAuthCookies(response);

    return response;
  } catch (error) {
    console.error(
      "GitHub OAuth callback failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    const response = NextResponse.redirect(
      new URL("/?auth_error=github_login_failed", request.url)
    );

    clearOAuthCookies(response);
    return response;
  }
}
