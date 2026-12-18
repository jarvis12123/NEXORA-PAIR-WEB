
import { NextRequest, NextResponse } from "next/server";
import {
  GITHUB_SESSION_COOKIE,
  getGitHubAccessToken,
} from "@/lib/github-oauth";
import { getGitHubIdentity } from "@/lib/pair-auth";
import { getInstallationRepositories } from "@/lib/github-api";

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

    const installationValue =
      request.nextUrl.searchParams.get("installation_id");

    if (
      !installationValue ||
      !/^[1-9]\d{0,15}$/.test(installationValue)
    ) {
      return NextResponse.json(
        { error: "Valid installation_id is required." },
        { status: 400 }
      );
    }

    const installationId = Number(installationValue);

    if (!Number.isSafeInteger(installationId)) {
      return NextResponse.json(
        { error: "Invalid installation ID." },
        { status: 400 }
      );
    }

    const token = await getGitHubAccessToken(session);

    if (!token) {
      return NextResponse.json(
        { error: "GitHub access token unavailable. Sign in again." },
        { status: 401 }
      );
    }

    const repositories = await getInstallationRepositories(
      token,
      installationId
    );

    return NextResponse.json(
      {
        repositories: repositories.map((repo) => ({
          id: repo.id,
          name: repo.name,
          fullName: repo.full_name,
          private: repo.private,
          defaultBranch: repo.default_branch,
          owner: {
            id: repo.owner.id,
            login: repo.owner.login,
            type: repo.owner.type,
          },
        })),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unknown error";

    console.error("GitHub repositories lookup:", message);

    if (message === "INSTALLATION_NOT_OWNED") {
      return NextResponse.json(
        { error: "That installation does not belong to your GitHub account." },
        { status: 403 }
      );
    }

    return NextResponse.json(
      { error: "Could not load repositories from GitHub." },
      {
        status: message === "GITHUB_TOKEN_EXPIRED" ? 401 : 502,
        headers: { "Cache-Control": "no-store" },
      }
    );
  }
}
