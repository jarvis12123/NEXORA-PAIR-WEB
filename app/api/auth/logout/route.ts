import { NextRequest, NextResponse } from "next/server";

import {
  clearCapabilityCookie,
} from "@/lib/capability";

import {
  GITHUB_SESSION_COOKIE,
  revokeGitHubWebSession,
} from "@/lib/github-oauth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const token = request.cookies.get(
    GITHUB_SESSION_COOKIE
  )?.value;

  await revokeGitHubWebSession(token);

  const response = NextResponse.json(
    { ok: true },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );

  response.cookies.set(GITHUB_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });

  clearCapabilityCookie(response);

  return response;
}
