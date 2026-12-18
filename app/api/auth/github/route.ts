import { NextRequest, NextResponse } from "next/server";

import {
  createOAuthState,
  createCodeVerifier,
  createCodeChallenge,
  githubAuthorizationUrl,
  GITHUB_STATE_COOKIE,
  GITHUB_VERIFIER_COOKIE,
} from "@/lib/github-oauth";

import { getWebsiteUser } from "@/lib/website-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WEBSITE_USER_COOKIE = "nexora_github_website_user";

export async function GET(request: NextRequest) {
  const user = await getWebsiteUser();

  if (!user) {
    return NextResponse.redirect(
      new URL("/?auth_error=website_login_required", request.url)
    );
  }

  const state = createOAuthState();
  const verifier = createCodeVerifier();
  const challenge = createCodeChallenge(verifier);

  const response = NextResponse.redirect(
    githubAuthorizationUrl(state, challenge)
  );

  const secure = process.env.NODE_ENV === "production";

  const cookieOptions = {
    httpOnly: true,
    secure,
    sameSite: "lax" as const,
    path: "/api/github/callback",
    maxAge: 600,
  };

  response.cookies.set(
    GITHUB_STATE_COOKIE,
    state,
    cookieOptions
  );

  response.cookies.set(
    GITHUB_VERIFIER_COOKIE,
    verifier,
    cookieOptions
  );

  response.cookies.set(
    WEBSITE_USER_COOKIE,
    user.id,
    cookieOptions
  );

  return response;
}
