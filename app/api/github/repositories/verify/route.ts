
import { NextRequest, NextResponse } from "next/server";
import { supabase } from "@/lib/supabase";
import { getGitHubIdentity } from "@/lib/pair-auth";
import { createInstallationAccessToken } from "@/lib/github-app-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const APP_ID = 6247753;
const WORKFLOW_PATH = ".github/workflows/main-bot.yml";

type Repo = {
  id: number;
  name: string;
  full_name: string;
  default_branch: string;
  owner: {
    id: number;
    login: string;
  };
};

type Content = {
  type?: string;
  path?: string;
  encoding?: string;
  content?: string;
};

function json(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "X-Content-Type-Options": "nosniff",
    },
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

async function github<T>(token: string, path: string): Promise<T> {
  const response = await fetch(`https://api.github.com${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "NEXORA-JARVIS",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    throw new Error(`GITHUB_API_ERROR_${response.status}`);
  }

  return await response.json() as T;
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
      return json({ ok: false, error: "Installation ownership failed." }, 403);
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

    const repositories: Repo[] = [];

    for (let page = 1; page <= 10; page++) {
      const result = await github<{
        total_count: number;
        repositories: Repo[];
      }>(token, `/installation/repositories?per_page=100&page=${page}`);

      const batch = result.repositories ?? [];
      repositories.push(...batch);

      if (batch.length < 100 || repositories.length >= result.total_count) {
        break;
      }
    }

    const repository = repositories.find(
      (item) =>
        item.name.toLowerCase() === "jarvis-main-bot-" &&
        item.owner.login.toLowerCase() === identity.githubLogin.toLowerCase()
    );

    if (!repository) {
      return json({
        ok: false,
        error: "Main Bot repository is not accessible to this installation.",
      }, 403);
    }

    const owner = encodeURIComponent(repository.owner.login);
    const name = encodeURIComponent(repository.name);
    const workflowPath = WORKFLOW_PATH.split("/")
      .map(encodeURIComponent)
      .join("/");

    const workflow = await github<Content>(
      token,
      `/repos/${owner}/${name}/contents/${workflowPath}?ref=${encodeURIComponent(repository.default_branch)}`
    );

    if (
      workflow.type !== "file" ||
      workflow.path !== WORKFLOW_PATH ||
      workflow.encoding !== "base64" ||
      typeof workflow.content !== "string"
    ) {
      return json({ ok: false, error: "Main Bot workflow file is invalid." }, 409);
    }

    const workflowText = Buffer.from(workflow.content, "base64").toString("utf8");

    const hasManualTrigger = /^\s{2,}workflow_dispatch\s*:/m.test(workflowText);
    const hasScheduleTrigger = /^\s{2,}schedule\s*:/m.test(workflowText);

    if (!hasManualTrigger || hasScheduleTrigger) {
      return json({
        ok: false,
        error: "Workflow must have workflow_dispatch and must not have schedule.",
      }, 409);
    }

    const branch = await github<{
      commit?: { sha?: string };
    }>(
      token,
      `/repos/${owner}/${name}/branches/${encodeURIComponent(repository.default_branch)}`
    );

    const sha = branch.commit?.sha;

    if (!sha || !/^[a-f0-9]{40}$/i.test(sha)) {
      return json({ ok: false, error: "Could not verify default branch SHA." }, 502);
    }

    const { data: saved, error: saveError } = await supabase.rpc(
      "jarvis_save_verified_github_repository",
      {
        p_bot_id: bot.id,
        p_owner_user_id: identity.websiteUserId,
        p_github_identity_id: identity.ownerUserId,
        p_github_user_id: identity.githubUserId,
        p_installation_id: installationId,
        p_github_repository_id: repository.id,
        p_github_owner_id: repository.owner.id,
        p_owner: repository.owner.login,
        p_repository_name: repository.name,
        p_default_branch: repository.default_branch,
        p_workflow_path: WORKFLOW_PATH,
        p_verified_sha: sha,
      }
    );

    if (saveError || saved !== true) {
      console.error("Repository verification save failed:", saveError?.message);
      return json({ ok: false, error: "Could not save verified repository." }, 503);
    }

    return json({
      ok: true,
      verified: true,
      repository: repository.full_name,
      workflow: WORKFLOW_PATH,
      verified_sha: sha,
    });
  } catch (error) {
    console.error(
      "Repository verification failed:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return json({
      ok: false,
      error: "Repository verification could not be completed.",
    }, 500);
  }
}
