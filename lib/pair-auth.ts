import "server-only";

import type { NextRequest } from "next/server";

import { supabase } from "@/lib/supabase";
import {
  GITHUB_SESSION_COOKIE,
  getGitHubWebSession,
} from "@/lib/github-oauth";

import { getCapabilityFromRequest } from "@/lib/capability";
import { getWebsiteUser } from "@/lib/website-auth";

export type GitHubIdentity = {
  ownerUserId: string;
  websiteUserId: string;
  githubUserId: number;
  githubLogin: string;
};

export type OwnedBotContext = {
  identity: GitHubIdentity;
  botId: string;
};

export async function getGitHubIdentity(
  request: NextRequest
): Promise<GitHubIdentity | null> {
  const websiteUser = await getWebsiteUser();

  if (!websiteUser) {
    return null;
  }

  const token = request.cookies.get(
    GITHUB_SESSION_COOKIE
  )?.value;

  if (!token) {
    return null;
  }

  const session = await getGitHubWebSession(token);

  if (!session) {
    return null;
  }

  const { data: linkedIdentity, error } = await supabase
    .from("jarvis_github_users")
    .select("website_user_id,is_active")
    .eq("id", session.ownerUserId)
    .maybeSingle();

  if (
    error ||
    !linkedIdentity ||
    linkedIdentity.website_user_id !== websiteUser.id ||
    linkedIdentity.is_active !== true
  ) {
    return null;
  }

  return {
    ...session,
    websiteUserId: websiteUser.id,
  };
}

export async function getOwnedBotContext(
  request: NextRequest
): Promise<OwnedBotContext | null> {
  const identity = await getGitHubIdentity(request);

  if (!identity) {
    return null;
  }

  const capability =
    await getCapabilityFromRequest(request);

  if (!capability) {
    return null;
  }

  const { data: bot, error } = await supabase
    .from("jarvis_bot_instances")
    .select("id")
    .eq("id", capability.botId)
    .eq("owner_user_id", identity.websiteUserId)
    .eq("github_identity_id", identity.ownerUserId)
    .maybeSingle();

  if (error || !bot) {
    return null;
  }

  return {
    identity,
    botId: bot.id,
  };
}
