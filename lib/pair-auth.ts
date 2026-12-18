import "server-only";

import type { NextRequest } from "next/server";

import { supabase } from "@/lib/supabase";
import {
  GITHUB_SESSION_COOKIE,
  getGitHubWebSession,
} from "@/lib/github-oauth";

import {
  getCapabilityFromRequest,
} from "@/lib/capability";

export type GitHubIdentity = {
  ownerUserId: string;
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
  const token = request.cookies.get(
    GITHUB_SESSION_COOKIE
  )?.value;

  if (!token) {
    return null;
  }

  return getGitHubWebSession(token);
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
