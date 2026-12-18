
import { NextRequest, NextResponse } from "next/server";

import {
  GITHUB_SESSION_COOKIE,
  GITHUB_STATE_COOKIE,
  GITHUB_VERIFIER_COOKIE,
  revokeGitHubWebSession,
} from "@/lib/github-oauth";

import { clearCapabilityCookie } from "@/lib/capability";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function clearCookie(
  response: NextResponse,
  name: string,
  path: string
) {
  response.cookies.set(name, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path,
    maxAge: 0,
  });
}

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");

  if (!origin || origin !== request.nextUrl.origin) {
    return NextResponse.json(
      { ok: false, error: "Invalid request origin." },
      { status: 403 }
    );
  }

  const githubToken = request.cookies.get(
    GITHUB_SESSION_COOKIE
  )?.value;

  try {
    // Revoke the server-side GitHub session first.
    await revokeGitHubWebSession(githubToken);

    const response = NextResponse.json(
      { ok: true },
      {
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
          "Pragma": "no-cache",
          "X-Content-Type-Options": "nosniff",
        },
      }
    );

    clearCookie(response, GITHUB_SESSION_COOKIE, "/");
    clearCookie(response, GITHUB_STATE_COOKIE, "/api/github/callback");
    clearCookie(response, GITHUB_VERIFIER_COOKIE, "/api/github/callback");
    clearCookie(
      response,
      "nexora_github_website_user",
      "/api/github/callback"
    );

    clearCapabilityCookie(response);

    return response;
  } catch (error) {
    console.error(
      "Website logout failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return NextResponse.json(
      {
        ok: false,
        error: "Could not securely revoke your session. Please retry.",
      },
      {
        status: 500,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }
}
