import { NextRequest, NextResponse } from "next/server";

import {
  createOAuthState,
  createCodeVerifier,
  createCodeChallenge,
  githubAuthorizationUrl,
  GITHUB_STATE_COOKIE,
  GITHUB_VERIFIER_COOKIE,
} from "@/lib/github-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const state = createOAuthState();
  const verifier = createCodeVerifier();
  const challenge = createCodeChallenge(verifier);

  const response = NextResponse.redirect(
    githubAuthorizationUrl(state, challenge)
  );

  const secure = process.env.NODE_ENV === "production";

  response.cookies.set(GITHUB_STATE_COOKIE, state, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/api/github/callback",
    maxAge: 600,
  });

  response.cookies.set(GITHUB_VERIFIER_COOKIE, verifier, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/api/github/callback",
    maxAge: 600,
  });

  return response;
}
