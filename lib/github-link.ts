import "server-only";

import { supabase } from "@/lib/supabase";
import type { GitHubOAuthResult } from "@/lib/github-oauth";

export async function linkGitHubIdentity(
  websiteUserId: string,
  oauth: GitHubOAuthResult
): Promise<string> {
  const { data, error } = await supabase.rpc(
    "jarvis_link_github_identity",
    {
      p_website_user_id: websiteUserId,
      p_github_user_id: oauth.githubUser.id,
      p_github_login: oauth.githubUser.login,
    }
  );

  if (error || typeof data !== "string") {
    const message = error?.message ?? "";

    if (message.includes("GITHUB_IDENTITY_ALREADY_LINKED")) {
      throw new Error(
        "This GitHub account is already linked to another Website account."
      );
    }

    if (message.includes("BOT_OWNERSHIP_CONFLICT")) {
      throw new Error(
        "This GitHub identity has Bot ownership conflicts. Contact support."
      );
    }

    console.error("GitHub identity linking failed:", message);
    throw new Error("Could not securely link this GitHub account.");
  }

  return data;
}
