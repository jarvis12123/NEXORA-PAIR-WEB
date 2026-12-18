
import { NextRequest, NextResponse } from "next/server";

import { supabase } from "@/lib/supabase";
import { getGitHubIdentity } from "@/lib/pair-auth";
import { createInstallationAccessToken } from "@/lib/github-app-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EXPECTED_APP_ID = 6247753;
const EXPECTED_REPOSITORY = "jarvis12123/JARVIS-MAIN-BOT-";
const WORKFLOW_PATH = ".github/workflows/main-bot.yml";
const API_VERSION = "2022-11-28";

const HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate",
  "X-Content-Type-Options": "nosniff",
};

type GitHubRepository = {
  id: number;
  name: string;
  full_name: string;
  default_branch: string;
  owner: {
    id: number;
    login: string;
    type: string;
  };
};

type GitHubRepositoryList = {
  total_count: number;
  repositories: GitHubRepository[];
};

type GitHubContent = {
  type?: string;
  path?: string;
  encoding?: string;
  content?: string;
};

type GitHubBranch = {
  commit?: {
    sha?: string;
  };
};

async function githubRequest<T>(
  token: string,
  path: string
): Promise<T> {
  const response = await fetch(
    `https://api.github.com${path}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": API_VERSION,
        "User-Agent": "NEXORA-JARVIS",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    }
  );

  if (!response.ok) {
    throw new Error(`GITHUB_API_ERROR_${response.status}`);
  }

  return await response.json() as T;
}

function validOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");

  if (!origin) return false;

  try {
    return new URL(origin).origin ===
      new URL(request.url).origin;
  } catch {
    return false;
  }
}

function json(
  body: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json(body, {
    status,
    headers: HEADERS,
  });
}

export async function POST(request: NextRequest) {
  try {
    // 1. Same-origin protection.
    if (!validOrigin(request)) {
      return json(
        { ok: false, error: "Invalid request origin." },
        403
      );
    }

    // 2. Verify Website and linked GitHub identity.
    const identity = await getGitHubIdentity(request);

    if (!identity) {
      return json(
        { ok: false, error: "GitHub login required." },
        401
      );
    }

    // 3. Validate request body.
    let body: {
      installation_id?: unknown;
    };

    try {
      body = await request.json();
    } catch {
      return json(
        { ok: false, error: "Invalid JSON body." },
        400
      );
    }

    const installationValue = body?.installation_id;

    if (
      typeof installationValue !== "string" &&
      typeof installationValue !== "number"
    ) {
      return json(
        {
          ok: false,
          error: "Valid installation_id is required.",
        },
        400
      );
    }

    const installationId = Number(installationValue);

    if (
      !Number.isSafeInteger(installationId) ||
      installationId <= 0
    ) {
      return json(
        { ok: false, error: "Invalid installation ID." },
        400
      );
    }

    // 4. Verify saved GitHub App installation ownership.
    const { data: installation, error: installError } =
      await supabase
        .from("jarvis_github_app_installations")
        .select(
          "installation_id,app_id,website_user_id,github_user_id"
        )
        .eq("installation_id", installationId)
        .eq("app_id", EXPECTED_APP_ID)
        .eq("website_user_id", identity.websiteUserId)
        .eq("github_user_id", identity.githubUserId)
        .maybeSingle();

    if (installError) {
      console.error(
        "Installation ownership lookup failed:",
        installError.message
      );

      return json(
        {
          ok: false,
          error: "Could not verify GitHub App installation.",
        },
        503
      );
    }

    if (!installation) {
      return json(
        {
          ok: false,
          error:
            "This GitHub App installation is not linked to your account.",
        },
        403
      );
    }

    // 5. Resolve Bot using trusted server-side ownership.
    const { data: bot, error: botError } =
      await supabase
        .from("jarvis_bot_instances")
        .select("id,uid")
        .eq("owner_user_id", identity.websiteUserId)
        .eq("github_identity_id", identity.ownerUserId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

    if (botError) {
      console.error(
        "Bot ownership lookup failed:",
        botError.message
      );

      return json(
        {
          ok: false,
          error: "Could not verify Bot ownership.",
        },
        503
      );
    }

    if (!bot) {
      return json(
        {
          ok: false,
          error: "No Bot is linked to this GitHub identity.",
        },
        404
      );
    }

    // 6. Create short-lived installation access token.
    const installationToken =
      await createInstallationAccessToken(installationId);

    // 7. Read repositories accessible to this installation.
    const repositories: GitHubRepository[] = [];

    for (let page = 1; page <= 10; page++) {
      const result =
        await githubRequest<GitHubRepositoryList>(
          installationToken,
          `/installation/repositories?per_page=100&page=${page}`
        );

      const batch = result.repositories ?? [];
      repositories.push(...batch);

      if (
        batch.length < 100 ||
        repositories.length >= result.total_count
      ) {
        break;
      }
    }

    // 8. Require the exact expected repository.
    const repository = repositories.find(
      (item) =>
        item.full_name.toLowerCase() ===
        EXPECTED_REPOSITORY.toLowerCase()
    );

    if (!repository) {
      return json(
        {
          ok: false,
          error:
            "The required JARVIS-MAIN-BOT- repository is not included in this GitHub App installation.",
        },
        403
      );
    }

    if (
      !Number.isSafeInteger(repository.id) ||
      repository.id <= 0 ||
      !Number.isSafeInteger(repository.owner.id) ||
      repository.owner.id <= 0 ||
      !repository.default_branch
    ) {
      return json(
        {
          ok: false,
          error: "GitHub returned invalid repository metadata.",
        },
        502
      );
    }

    const owner = encodeURIComponent(repository.owner.login);
    const name = encodeURIComponent(repository.name);

    // 9. Verify exact workflow file.
    const workflow =
      await githubRequest<GitHubContent>(
        installationToken,
        `/repos/${owner}/${name}/contents/${WORKFLOW_PATH
          .split("/")
          .map(encodeURIComponent)
          .join("/")}?ref=${encodeURIComponent(repository.default_branch)}`
      );

    if (
      workflow.type !== "file" ||
      workflow.path !== WORKFLOW_PATH ||
      workflow.encoding !== "base64" ||
      typeof workflow.content !== "string"
    ) {
      return json(
        {
          ok: false,
          error: "The required GitHub Actions workflow file is invalid.",
        },
        409
      );
    }

    const workflowText = Buffer
      .from(workflow.content, "base64")
      .toString("utf8");

    const hasManualTrigger =
      /^\s{2,}workflow_dispatch\s*:/m.test(workflowText);

    const hasScheduleTrigger =
      /^\s{2,}schedule\s*:/m.test(workflowText);

    if (!hasManualTrigger || hasScheduleTrigger) {
      return json(
        {
          ok: false,
          error:
            "Workflow must support workflow_dispatch and must not contain a schedule trigger.",
        },
        409
      );
    }

    // 10. Retrieve the real default-branch commit SHA.
    const branch =
      await githubRequest<GitHubBranch>(
        installationToken,
        `/repos/${owner}/${name}/branches/${encodeURIComponent(repository.default_branch)}`
      );

    const verifiedSha = branch.commit?.sha;

    if (
      typeof verifiedSha !== "string" ||
      !/^[a-f0-9]{40}$/i.test(verifiedSha)
    ) {
      return json(
        {
          ok: false,
          error: "Could not verify the repository commit SHA.",
        },
        502
      );
    }

    // 11. Save verified repository binding atomically.
    const { data: saved, error: saveError } =
      await supabase.rpc(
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
          p_verified_sha: verifiedSha,
        }
      );

    if (saveError) {
      console.error(
        "Repository verification RPC failed:",
        saveError.message
      );

      return json(
        {
          ok: false,
          error: "Could not save verified repository.",
        },
        503
      );
    }

    if (saved !== true) {
      return json(
        {
          ok: false,
          error: "Repository ownership verification failed.",
        },
        403
      );
    }

    return json({
      ok: true,
      verified: true,
      repository: repository.full_name,
      workflow: WORKFLOW_PATH,
      verified_sha: verifiedSha,
      message: "GitHub repository successfully verified.",
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Unknown error";

    console.error(
      "Repository verification failed:",
      message
    );

    return json(
      {
        ok: false,
        error: "Repository verification could not be completed.",
      },
      500
    );
  }
}
