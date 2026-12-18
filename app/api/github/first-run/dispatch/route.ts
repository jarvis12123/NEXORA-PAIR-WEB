
import { NextRequest, NextResponse } from "next/server";

import { supabase } from "@/lib/supabase";
import { getOwnedBotContext } from "@/lib/pair-auth";
import { createInstallationAccessToken } from "@/lib/github-app-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const APP_ID = 6247753;
const WORKFLOW_FILE = "main-bot.yml";
const WORKFLOW_PATH = ".github/workflows/main-bot.yml";

function json(
  body: Record<string, unknown>,
  status = 200
) {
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
    return new URL(origin).origin ===
      new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function markFailed(
  botId: string,
  httpStatus: number | null,
  failureCode: string
) {
  await supabase
    .from("jarvis_bot_first_run_dispatches")
    .update({
      status: "failed",
      http_status: httpStatus,
      failure_code: failureCode,
    })
    .eq("bot_id", botId)
    .eq("status", "dispatching");
}

export async function POST(request: NextRequest) {
  try {
    if (!validOrigin(request)) {
      return json({
        ok: false,
        error: "Invalid request origin.",
      }, 403);
    }

    const context = await getOwnedBotContext(request);

    if (!context) {
      return json({
        ok: false,
        error: "Bot authorization required.",
      }, 401);
    }

    const { botId, identity } = context;

    // 1. Verify the saved WhatsApp session.
    const { data: session, error: sessionError } =
      await supabase
        .from("jarvis_bot_session_state")
        .select(
          "session_id,status,last_saved_at,connected_at"
        )
        .eq("bot_id", botId)
        .maybeSingle();

    if (sessionError || !session) {
      return json({
        ok: false,
        error: "Bot session could not be verified.",
      }, 503);
    }

    if (
      session.status !== "connected" ||
      !session.last_saved_at ||
      !session.connected_at
    ) {
      return json({
        ok: false,
        error: "WhatsApp session is not fully connected.",
      }, 409);
    }

    // 2. Verify encrypted credentials exist.
    const { count: credentialsCount, error: authError } =
      await supabase
        .from("jarvis_bot_auth_state")
        .select("session_id", {
          count: "exact",
          head: true,
        })
        .eq("bot_id", botId)
        .eq("session_id", session.session_id)
        .eq("record_type", "creds")
        .eq("key_type", "creds")
        .eq("key_id", "main");

    if (authError || !credentialsCount) {
      return json({
        ok: false,
        error: "Encrypted WhatsApp credentials are not ready.",
      }, 409);
    }

    // 3. Find this Bot's verified Main Bot repository.
    const { data: repository, error: repositoryError } =
      await supabase
        .from("jarvis_bot_github_repositories")
        .select(
          "github_repository_id,owner,repository_name,default_branch,workflow_path,installation_id,verification_status"
        )
        .eq("bot_id", botId)
        .eq("owner_user_id", identity.websiteUserId)
        .eq("github_identity_id", identity.ownerUserId)
        .eq("verification_status", "verified")
        .eq("workflow_path", WORKFLOW_PATH)
        .order("verified_at", {
          ascending: false,
        })
        .limit(1)
        .maybeSingle();

    if (repositoryError || !repository) {
      return json({
        ok: false,
        error: "Verified Main Bot repository not found.",
      }, 409);
    }

    if (
      repository.owner.toLowerCase() !==
        identity.githubLogin.toLowerCase() ||
      repository.repository_name !== "JARVIS-MAIN-BOT-" ||
      !repository.installation_id ||
      !repository.default_branch
    ) {
      return json({
        ok: false,
        error: "Repository ownership verification failed.",
      }, 403);
    }

    // 4. Verify App installation ownership.
    const { data: installation, error: installationError } =
      await supabase
        .from("jarvis_github_app_installations")
        .select("installation_id,app_id")
        .eq("installation_id", repository.installation_id)
        .eq("app_id", APP_ID)
        .eq("website_user_id", identity.websiteUserId)
        .eq("github_user_id", identity.githubUserId)
        .maybeSingle();

    if (installationError || !installation) {
      return json({
        ok: false,
        error: "GitHub App installation verification failed.",
      }, 403);
    }

    // 5. Create a short-lived installation token.
    const token = await createInstallationAccessToken(
      installation.installation_id
    );

    // 6. Atomically claim the one-time dispatch.
    const { error: claimError } = await supabase
      .from("jarvis_bot_first_run_dispatches")
      .insert({
        bot_id: botId,
        github_repository_id:
          repository.github_repository_id,
        status: "dispatching",
      });

    if (claimError) {
      if (claimError.code === "23505") {
        const { data: existing, error: existingError } =
          await supabase
            .from("jarvis_bot_first_run_dispatches")
            .select("github_repository_id,status")
            .eq("bot_id", botId)
            .maybeSingle();

        if (existingError || !existing) {
          return json({
            ok: false,
            error: "First-run status could not be checked.",
          }, 503);
        }

        if (
          Number(existing.github_repository_id) !==
          Number(repository.github_repository_id)
        ) {
          return json({
            ok: false,
            error: "First-run repository binding mismatch.",
          }, 409);
        }

        return json({
          ok: true,
          already_claimed: true,
          status: existing.status,
          manual_action_required:
            existing.status === "failed",
        }, 200);
      }

      console.error(
        "First-run claim failed:",
        claimError.message
      );

      return json({
        ok: false,
        error: "Could not reserve the first-run dispatch.",
      }, 503);
    }

    // 7. Dispatch exactly one workflow attempt.
    const owner = encodeURIComponent(repository.owner);
    const repo = encodeURIComponent(
      repository.repository_name
    );

    const workflow = encodeURIComponent(WORKFLOW_FILE);

    let githubResponse: Response;

    try {
      githubResponse = await fetch(
        `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${workflow}/dispatches`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
            "User-Agent": "NEXORA-JARVIS",
          },
          body: JSON.stringify({
            ref: repository.default_branch,
          }),
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
        }
      );
    } catch {
      // A timeout cannot prove GitHub rejected the request.
      // Keep this attempt closed to prevent duplicates.
      await markFailed(
        botId,
        null,
        "DISPATCH_OUTCOME_UNKNOWN"
      );

      return json({
        ok: false,
        status: "failed",
        manual_action_required: true,
        error:
          "GitHub dispatch outcome could not be confirmed. Check Actions before manually starting another run.",
      }, 503);
    }

    if (githubResponse.status !== 204) {
      await markFailed(
        botId,
        githubResponse.status,
        "GITHUB_DISPATCH_REJECTED"
      );

      return json({
        ok: false,
        status: "failed",
        manual_action_required: true,
        error:
          "GitHub did not accept the first-run workflow dispatch.",
      }, 502);
    }

    // 8. Record successful GitHub acceptance.
    const { error: updateError } = await supabase
      .from("jarvis_bot_first_run_dispatches")
      .update({
        status: "dispatched",
        dispatched_at: new Date().toISOString(),
        http_status: 204,
        failure_code: null,
      })
      .eq("bot_id", botId)
      .eq("status", "dispatching");

    if (updateError) {
      // GitHub already accepted the dispatch.
      // Do not send another request.
      console.error(
        "First-run result persistence failed:",
        updateError.message
      );

      return json({
        ok: true,
        status: "dispatching",
        accepted_by_github: true,
        message:
          "GitHub accepted the workflow dispatch.",
      }, 202);
    }

    return json({
      ok: true,
      status: "dispatched",
      accepted_by_github: true,
      repository: `${repository.owner}/${repository.repository_name}`,
      workflow: WORKFLOW_PATH,
    });
  } catch (error) {
    console.error(
      "First-run dispatch error:",
      error instanceof Error ? error.message : "Unknown error"
    );

    return json({
      ok: false,
      error: "First-run dispatch could not be completed.",
    }, 500);
  }
}
