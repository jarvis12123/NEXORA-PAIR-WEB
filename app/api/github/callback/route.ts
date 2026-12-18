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

import { getWebsiteUser } from "@/lib/website-auth";
import { linkGitHubIdentity } from "@/lib/github-link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WEBSITE_USER_COOKIE = "nexora_github_website_user";

function clearOAuthCookies(response: NextResponse) {
  for (const name of [
    GITHUB_STATE_COOKIE,
    GITHUB_VERIFIER_COOKIE,
    WEBSITE_USER_COOKIE,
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

function redirectError(
  request: NextRequest,
  code: string
) {
  const response = NextResponse.redirect(
    new URL(`/?auth_error=${code}`, request.url)
  );

  clearOAuthCookies(response);
  return response;
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const receivedState = request.nextUrl.searchParams.get("state");

  const expectedState =
    request.cookies.get(GITHUB_STATE_COOKIE)?.value;

  const verifier =
    request.cookies.get(GITHUB_VERIFIER_COOKIE)?.value;

  const expectedWebsiteUser =
    request.cookies.get(WEBSITE_USER_COOKIE)?.value;

  if (
    !code ||
    !receivedState ||
    !expectedState ||
    !verifier ||
    !expectedWebsiteUser ||
    !verifyOAuthState(expectedState, receivedState)
  ) {
    return redirectError(request, "invalid_oauth_state");
  }

  try {
    // Re-verify Website Auth during the callback.
    const websiteUser = await getWebsiteUser();

    if (
      !websiteUser ||
      websiteUser.id !== expectedWebsiteUser
    ) {
      return redirectError(
        request,
        "website_session_changed"
      );
    }

    const oauth = await exchangeGitHubCode(code, verifier);

    // This operation rejects identities owned by another Website user.
    // It also deactivates the previous GitHub identity and revokes its sessions.
    await linkGitHubIdentity(websiteUser.id, oauth);

    // Create the new encrypted GitHub browser session.
    const sessionToken = await createWebSession(oauth);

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

    const message =
      error instanceof Error ? error.message : "";

    const errorCode =
      message.includes("already linked")
        ? "github_account_in_use"
        : message.includes("ownership conflicts")
          ? "github_ownership_conflict"
          : "github_login_failed";

    return redirectError(request, errorCode);
  }
}
