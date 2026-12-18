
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

import {
  consumeInstallIntent,
  exchangeGitHubInstallCode,
  GITHUB_APP_INSTALL_STATE_COOKIE,
  saveVerifiedInstallation,
  verifyInstallState,
  verifyUserInstallation,
} from "@/lib/github-app-install";

import { getWebsiteUser } from "@/lib/website-auth";
import { getGitHubIdentity } from "@/lib/pair-auth";
import { linkGitHubIdentity } from "@/lib/github-link";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WEBSITE_USER_COOKIE = "nexora_github_website_user";

function clearOAuthCookies(response: NextResponse) {
  for (const name of [
    GITHUB_STATE_COOKIE,
    GITHUB_VERIFIER_COOKIE,
    WEBSITE_USER_COOKIE,
    GITHUB_APP_INSTALL_STATE_COOKIE,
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

async function handleAppInstallationCallback(
  request: NextRequest,
  code: string,
  receivedState: string
) {
  const expectedState = request.cookies.get(
    GITHUB_APP_INSTALL_STATE_COOKIE
  )?.value;

  if (
    !expectedState ||
    !verifyInstallState(expectedState, receivedState)
  ) {
    return redirectError(request, "invalid_app_install_state");
  }

  const websiteUser = await getWebsiteUser();

  if (!websiteUser) {
    return redirectError(request, "website_session_changed");
  }

  // Require the existing, already-linked GitHub identity.
  const identity = await getGitHubIdentity(request);

  if (!identity || identity.websiteUserId !== websiteUser.id) {
    return redirectError(request, "github_login_required");
  }

  const oauth = await exchangeGitHubInstallCode(code);

  // The installation OAuth account must match the signed-in account.
  if (oauth.user.id !== identity.githubUserId) {
    return redirectError(request, "github_install_account_mismatch");
  }

  const installationValue =
    request.nextUrl.searchParams.get("installation_id");

  if (
    !installationValue ||
    !/^[1-9]\d{0,15}$/.test(installationValue)
  ) {
    return redirectError(request, "missing_installation_id");
  }

  const installationId = Number(installationValue);

  if (!Number.isSafeInteger(installationId)) {
    return redirectError(request, "invalid_installation_id");
  }

  // Verify the installation against GitHub's authenticated API.
  // Never trust the callback query parameter by itself.
  const installation = await verifyUserInstallation(
    oauth.accessToken,
    installationId
  );

  // Consume the server-stored state exactly once.
  const consumed = await consumeInstallIntent(
    receivedState,
    websiteUser.id,
    identity.githubUserId
  );

  if (!consumed) {
    return redirectError(request, "app_install_state_expired");
  }

  await saveVerifiedInstallation({
    installation,
    websiteUserId: websiteUser.id,
    githubUserId: identity.githubUserId,
  });

  const response = NextResponse.redirect(
    new URL("/?github_app_install=success", request.url)
  );

  clearOAuthCookies(response);

  return response;
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const receivedState = request.nextUrl.searchParams.get("state");

  if (!code || !receivedState) {
    return redirectError(request, "invalid_oauth_callback");
  }

  // Installation OAuth uses its own state cookie and does not
  // share the normal login flow's PKCE verifier.
  const installStateCookie = request.cookies.get(
    GITHUB_APP_INSTALL_STATE_COOKIE
  )?.value;

  if (installStateCookie) {
    try {
      return await handleAppInstallationCallback(
        request,
        code,
        receivedState
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unknown error";

      console.error("GitHub App callback failed:", message);

      const errorCode =
        message === "GITHUB_APP_INSTALLATION_NOT_VERIFIED"
          ? "github_app_installation_not_verified"
          : message === "GITHUB_INSTALLATION_OWNERSHIP_CONFLICT"
            ? "github_installation_ownership_conflict"
            : "github_app_install_failed";

      return redirectError(request, errorCode);
    }
  }

  // Existing standard GitHub OAuth login flow — unchanged.
  const expectedState =
    request.cookies.get(GITHUB_STATE_COOKIE)?.value;

  const verifier =
    request.cookies.get(GITHUB_VERIFIER_COOKIE)?.value;

  const expectedWebsiteUser =
    request.cookies.get(WEBSITE_USER_COOKIE)?.value;

  if (
    !expectedState ||
    !verifier ||
    !expectedWebsiteUser ||
    !verifyOAuthState(expectedState, receivedState)
  ) {
    return redirectError(request, "invalid_oauth_state");
  }

  try {
    const websiteUser = await getWebsiteUser();

    if (
      !websiteUser ||
      websiteUser.id !== expectedWebsiteUser
    ) {
      return redirectError(request, "website_session_changed");
    }

    const oauth = await exchangeGitHubCode(code, verifier);

    await linkGitHubIdentity(websiteUser.id, oauth);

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
