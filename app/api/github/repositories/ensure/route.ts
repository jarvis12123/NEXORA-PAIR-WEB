
import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { getGitHubIdentity } from "@/lib/pair-auth";
import { createInstallationAccessToken } from "@/lib/github-app-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const APP_ID = 6247753;
const TEMPLATE_OWNER = "jarvis12123";
const TEMPLATE_NAME = "JARVIS-MAIN-BOT-";
const TARGET_NAME = "JARVIS-MAIN-BOT-";

const HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "X-Content-Type-Options": "nosniff",
};

type Repo = {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  owner: {
    id: number;
    login: string;
  };
};

async function github<T>(
  token: string,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const response = await fetch(
    `https://api.github.com${path}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "Content-Type": "application/json",
        "User-Agent": "NEXORA-JARVIS",
        ...(init.headers ?? {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    }
  );

  if (!response.ok) {
    throw new Error(`GITHUB_API_ERROR_${response.status}`);
  }

  return await response.json() as T;
}

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: HEADERS,
  });
}

function validOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

export async function POST(request: NextRequest) {
  try {
    if (!validOrigin(request)) {
      return json({ ok: false, error: "Invalid request origin." }, 403);
    }

    const identity = await getGitHubIdentity(request);

    if (!identity) {
      return json({ ok: false, error: "GitHub login required." }, 401);
    }

    const body = await request.json().catch(() => null);
    const installationId = Number(body?.installation_id);

    if (!Number.isSafeInteger(installationId) || installationId <= 0) {
      return json({ ok: false, error: "Invalid installation ID." }, 400);
    }

    const { data: installation, error: installError } = await supabase
      .from("jarvis_github_app_installations")
      .select("installation_id,app_id,website_user_id,github_user_id")
      .eq("installation_id", installationId)
      .eq("app_id", APP_ID)
      .eq("website_user_id", identity.websiteUserId)
      .eq("github_user_id", identity.githubUserId)
      .maybeSingle();

    if (installError || !installation) {
      return json({
        ok: false,
        error: "GitHub App installation ownership could not be verified.",
      }, 403);
    }

    const { data: bot, error: botError } = await supabase
      .from("jarvis_bot_instances")
      .select("id")
      .eq("owner_user_id", identity.websiteUserId)
      .eq("github_identity_id", identity.ownerUserId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (botError || !bot) {
      return json({ ok: false, error: "No linked Bot was found." }, 404);
    }

    const token = await createInstallationAccessToken(installationId);

    const installationRepos = await github<{
      total_count: number;
      repositories: Repo[];
    }>(token, "/installation/repositories?per_page=100");

    const target = installationRepos.repositories.find(
      (repo) =>
        repo.name.toLowerCase() === TARGET_NAME.toLowerCase() &&
        repo.owner.login.toLowerCase() === identity.githubLogin.toLowerCase()
    );

    if (target) {
      return json({
        ok: true,
        created: false,
        repository: target.full_name,
        repository_id: target.id,
        installation_id: installationId,
        message: "Existing repository found. Reusing it.",
      });
    }

    // Confirm the source is configured as a template.
    const template = await github<{
      is_template?: boolean;
      private?: boolean;
    }>(
      token,
      `/repos/${TEMPLATE_OWNER}/${TEMPLATE_NAME}`
    );

    if (template.is_template !== true) {
      return json({
        ok: false,
        error: "The source repository is not enabled as a template.",
      }, 409);
    }

    // Generate a private repository for the authenticated GitHub owner.
    const generated = await github<Repo>(
      token,
      `/repos/${TEMPLATE_OWNER}/${TEMPLATE_NAME}/generate`,
      {
        method: "POST",
        body: JSON.stringify({
          owner: identity.githubLogin,
          name: TARGET_NAME,
          description: "NEXORA J.A.R.V.I.S. Main Bot",
          private: true,
          include_all_branches: false,
        }),
      }
    );

    if (
      generated.owner.login.toLowerCase() !== identity.githubLogin.toLowerCase() ||
      generated.private !== true ||
      generated.name !== TARGET_NAME
    ) {
      return json({
        ok: false,
        error: "GitHub returned unexpected repository details.",
      }, 502);
    }

    return json({
      ok: true,
      created: true,
      repository: generated.full_name,
      repository_id: generated.id,
      installation_id: installationId,
      message: "Private Main Bot repository created from template.",
    }, 201);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";

    console.error("Ensure repository failed:", message);

    if (message === "GITHUB_API_ERROR_422") {
      return json({
        ok: false,
        error: "Repository creation was rejected. It may already exist, or the template/account permissions need checking.",
      }, 409);
    }

    if (message === "GITHUB_API_ERROR_403") {
      return json({
        ok: false,
        error: "GitHub App does not have sufficient access to the template or repository creation.",
      }, 403);
    }

    return json({
      ok: false,
      error: "Could not prepare the Main Bot repository.",
    }, 500);
  }
}
