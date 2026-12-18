import "server-only";

import {
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

import { env } from "@/lib/env";
import { supabase } from "@/lib/supabase";

export const GITHUB_SESSION_COOKIE =
  "nexora_github_session";

export const GITHUB_STATE_COOKIE =
  "nexora_github_state";

export const GITHUB_VERIFIER_COOKIE =
  "nexora_github_verifier";

const SESSION_SECONDS = 60 * 60 * 24 * 7;

function sha256(value: string): string {
  return createHash("sha256")
    .update(value, "utf8")
    .digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return (
    left.length === right.length &&
    timingSafeEqual(left, right)
  );
}

export function createOAuthState(): string {
  return randomBytes(32).toString("base64url");
}

export function createCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

export function createCodeChallenge(
  verifier: string
): string {
  return createHash("sha256")
    .update(verifier)
    .digest("base64url");
}

export function verifyOAuthState(
  expected: string,
  received: string
): boolean {
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(expected) ||
    !/^[A-Za-z0-9_-]{43}$/.test(received)
  ) {
    return false;
  }

  return safeEqual(expected, received);
}

export function githubAuthorizationUrl(
  state: string,
  challenge: string
): string {
  const url = new URL(
    "https://github.com/login/oauth/authorize"
  );

  url.searchParams.set(
    "client_id",
    env("GITHUB_CLIENT_ID")
  );

  url.searchParams.set(
    "redirect_uri",
    env("GITHUB_CALLBACK_URL")
  );

  url.searchParams.set("scope", "read:user");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set(
    "code_challenge_method",
    "S256"
  );

  return url.toString();
}

type GitHubUser = {
  id: number;
  login: string;
};

export async function exchangeGitHubCode(
  code: string,
  verifier: string
): Promise<GitHubUser> {
  const response = await fetch(
    "https://github.com/login/oauth/access_token",
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: env("GITHUB_CLIENT_ID"),
        client_secret: env("GITHUB_CLIENT_SECRET"),
        code,
        redirect_uri: env("GITHUB_CALLBACK_URL"),
        code_verifier: verifier,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    }
  );

  if (!response.ok) {
    throw new Error("GitHub token exchange failed.");
  }

  const tokenResult = await response.json();

  if (
    typeof tokenResult.access_token !== "string" ||
    tokenResult.error
  ) {
    throw new Error("GitHub authorization was rejected.");
  }

  const userResponse = await fetch(
    "https://api.github.com/user",
    {
      headers: {
        Authorization:
          `Bearer ${tokenResult.access_token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "NEXORA-JARVIS",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    }
  );

  if (!userResponse.ok) {
    throw new Error("Could not verify GitHub identity.");
  }

  const user = await userResponse.json();

  if (
    !Number.isSafeInteger(user.id) ||
    user.id < 1 ||
    typeof user.login !== "string" ||
    !/^[A-Za-z0-9-]{1,39}$/.test(user.login)
  ) {
    throw new Error("Invalid GitHub user identity.");
  }

  // The access token is deliberately not persisted.
  return {
    id: user.id,
    login: user.login,
  };
}

export async function createWebSession(
  githubUser: GitHubUser
): Promise<string> {
  const { data: owner, error: ownerError } =
    await supabase
      .from("jarvis_github_users")
      .upsert(
        {
          github_user_id: githubUser.id,
          github_login: githubUser.login,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "github_user_id" }
      )
      .select("id")
      .single();

  if (ownerError || !owner) {
    throw new Error("Could not save GitHub identity.");
  }

  const rawToken = randomBytes(32).toString("base64url");
  const expiresAt = new Date(
    Date.now() + SESSION_SECONDS * 1000
  ).toISOString();

  const { error: sessionError } = await supabase
    .from("jarvis_github_web_sessions")
    .insert({
      owner_user_id: owner.id,
      token_hash: sha256(rawToken),
      expires_at: expiresAt,
    });

  if (sessionError) {
    throw new Error("Could not create secure web session.");
  }

  return rawToken;
}

export async function getGitHubWebSession(
  rawToken: string | undefined
): Promise<{
  ownerUserId: string;
  githubUserId: number;
  githubLogin: string;
} | null> {
  if (
    !rawToken ||
    !/^[A-Za-z0-9_-]{43}$/.test(rawToken)
  ) {
    return null;
  }

  const { data: session, error } = await supabase
    .from("jarvis_github_web_sessions")
    .select(`
      id,
      owner_user_id,
      expires_at,
      jarvis_github_users!inner (
        github_user_id,
        github_login
      )
    `)
    .eq("token_hash", sha256(rawToken))
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  if (error || !session) {
    return null;
  }

  const owner = Array.isArray(
    session.jarvis_github_users
  )
    ? session.jarvis_github_users[0]
    : session.jarvis_github_users;

  if (!owner) return null;

  return {
    ownerUserId: session.owner_user_id,
    githubUserId: owner.github_user_id,
    githubLogin: owner.github_login,
  };
}

export async function revokeGitHubWebSession(
  rawToken: string | undefined
): Promise<void> {
  if (
    !rawToken ||
    !/^[A-Za-z0-9_-]{43}$/.test(rawToken)
  ) {
    return;
  }

  await supabase
    .from("jarvis_github_web_sessions")
    .update({
      revoked_at: new Date().toISOString(),
    })
    .eq("token_hash", sha256(rawToken))
    .is("revoked_at", null);
}

export const GITHUB_SESSION_MAX_AGE =
  SESSION_SECONDS;
