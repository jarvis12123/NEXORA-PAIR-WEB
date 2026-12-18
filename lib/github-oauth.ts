
import "server-only";

import {
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

import { env } from "@/lib/env";
import { supabase } from "@/lib/supabase";
import { encrypt, decrypt } from "@/lib/crypto";

export const GITHUB_SESSION_COOKIE = "nexora_github_session";
export const GITHUB_STATE_COOKIE = "nexora_github_state";
export const GITHUB_VERIFIER_COOKIE = "nexora_github_verifier";

const SESSION_SECONDS = 60 * 60 * 24 * 7;
const API_VERSION = "2022-11-28";

type GitHubUser = {
  id: number;
  login: string;
};

type OAuthTokenResponse = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  error?: string;
};

export type GitHubOAuthResult = {
  githubUser: GitHubUser;
  accessToken: string;
  refreshToken: string | null;
  accessTokenExpiresAt: string | null;
  refreshTokenExpiresAt: string | null;
};

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return (
    left.length === right.length &&
    timingSafeEqual(left, right)
  );
}

function expiryFromSeconds(value: unknown): string | null {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    return null;
  }

  return new Date(Date.now() + value * 1000).toISOString();
}

export function createOAuthState(): string {
  return randomBytes(32).toString("base64url");
}

export function createCodeVerifier(): string {
  return randomBytes(32).toString("base64url");
}

export function createCodeChallenge(verifier: string): string {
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

  url.searchParams.set("client_id", env("GITHUB_CLIENT_ID"));
  url.searchParams.set("redirect_uri", env("GITHUB_CALLBACK_URL"));
  url.searchParams.set("scope", "read:user");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");

  return url.toString();
}

async function exchangeTokenRequest(
  body: Record<string, string>
): Promise<OAuthTokenResponse & { access_token: string }> {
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
        ...body,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    }
  );

  if (!response.ok) {
    throw new Error("GitHub token exchange failed.");
  }

  const result = (await response.json()) as OAuthTokenResponse;

  if (
    result.error ||
    typeof result.access_token !== "string" ||
    result.access_token.length === 0
  ) {
    throw new Error("GitHub authorization was rejected.");
  }

  return {
    ...result,
    access_token: result.access_token,
  };
}

export async function exchangeGitHubCode(
  code: string,
  verifier: string
): Promise<GitHubOAuthResult> {
  const tokenResult = await exchangeTokenRequest({
    code,
    redirect_uri: env("GITHUB_CALLBACK_URL"),
    code_verifier: verifier,
  });

  const accessToken = tokenResult.access_token;

  const userResponse = await fetch("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": API_VERSION,
      "User-Agent": "NEXORA-JARVIS",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });

  if (!userResponse.ok) {
    throw new Error("Could not verify GitHub identity.");
  }

  const user: unknown = await userResponse.json();

  if (
    typeof user !== "object" ||
    user === null ||
    !("id" in user) ||
    !("login" in user)
  ) {
    throw new Error("Invalid GitHub user identity.");
  }

  const githubUser = user as {
    id: unknown;
    login: unknown;
  };

  if (
    typeof githubUser.id !== "number" ||
    !Number.isSafeInteger(githubUser.id) ||
    githubUser.id < 1 ||
    typeof githubUser.login !== "string" ||
    !/^[A-Za-z0-9-]{1,39}$/.test(githubUser.login)
  ) {
    throw new Error("Invalid GitHub user identity.");
  }

  return {
    githubUser: {
      id: githubUser.id,
      login: githubUser.login,
    },
    accessToken,
    refreshToken: tokenResult.refresh_token ?? null,
    accessTokenExpiresAt: expiryFromSeconds(tokenResult.expires_in),
    refreshTokenExpiresAt: expiryFromSeconds(
      tokenResult.refresh_token_expires_in
    ),
  };
}

export async function createWebSession(
  oauth: GitHubOAuthResult
): Promise<string> {
  const { githubUser } = oauth;

  const { data: owner, error: ownerError } = await supabase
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

  const access = encrypt(oauth.accessToken);
  const refresh = oauth.refreshToken
    ? encrypt(oauth.refreshToken)
    : null;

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

      access_token_ciphertext: access.ciphertext,
      access_token_iv: access.iv,
      access_token_auth_tag: access.auth_tag,
      access_token_expires_at: oauth.accessTokenExpiresAt,

      refresh_token_ciphertext: refresh?.ciphertext ?? null,
      refresh_token_iv: refresh?.iv ?? null,
      refresh_token_auth_tag: refresh?.auth_tag ?? null,
      refresh_token_expires_at: oauth.refreshTokenExpiresAt,

      token_updated_at: new Date().toISOString(),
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
  if (!rawToken || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
    return null;
  }

  const { data: session, error } = await supabase
    .from("jarvis_github_web_sessions")
    .select(`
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

  if (error || !session) return null;

  const owner = Array.isArray(session.jarvis_github_users)
    ? session.jarvis_github_users[0]
    : session.jarvis_github_users;

  if (!owner) return null;

  return {
    ownerUserId: session.owner_user_id,
    githubUserId: owner.github_user_id,
    githubLogin: owner.github_login,
  };
}

async function refreshAccessToken(
  sessionId: string,
  refreshToken: string
): Promise<string> {
  const result = await exchangeTokenRequest({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });

  const access = encrypt(result.access_token);
  const refresh = result.refresh_token
    ? encrypt(result.refresh_token)
    : null;

  const update: Record<string, unknown> = {
    access_token_ciphertext: access.ciphertext,
    access_token_iv: access.iv,
    access_token_auth_tag: access.auth_tag,
    access_token_expires_at: expiryFromSeconds(result.expires_in),
    token_updated_at: new Date().toISOString(),
  };

  if (refresh) {
    update.refresh_token_ciphertext = refresh.ciphertext;
    update.refresh_token_iv = refresh.iv;
    update.refresh_token_auth_tag = refresh.auth_tag;
    update.refresh_token_expires_at = expiryFromSeconds(
      result.refresh_token_expires_in
    );
  }

  const { error } = await supabase
    .from("jarvis_github_web_sessions")
    .update(update)
    .eq("id", sessionId)
    .is("revoked_at", null);

  if (error) {
    throw new Error("Could not update GitHub access token.");
  }

  return result.access_token;
}

export async function getGitHubAccessToken(
  rawToken: string | undefined
): Promise<string | null> {
  if (!rawToken || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
    return null;
  }

  const { data: session, error } = await supabase
    .from("jarvis_github_web_sessions")
    .select(`
      id,
      access_token_ciphertext,
      access_token_iv,
      access_token_auth_tag,
      access_token_expires_at,
      refresh_token_ciphertext,
      refresh_token_iv,
      refresh_token_auth_tag,
      refresh_token_expires_at
    `)
    .eq("token_hash", sha256(rawToken))
    .is("revoked_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  if (error || !session) return null;

  if (
    !session.access_token_ciphertext ||
    !session.access_token_iv ||
    !session.access_token_auth_tag
  ) {
    return null;
  }

  const expiresAt = session.access_token_expires_at
    ? new Date(session.access_token_expires_at).getTime()
    : null;

  const needsRefresh =
    expiresAt !== null &&
    expiresAt <= Date.now() + 2 * 60 * 1000;

  if (needsRefresh) {
    if (
      !session.refresh_token_ciphertext ||
      !session.refresh_token_iv ||
      !session.refresh_token_auth_tag
    ) {
      throw new Error("GitHub access token expired. Please sign in again.");
    }

    const refreshExpiresAt = session.refresh_token_expires_at
      ? new Date(session.refresh_token_expires_at).getTime()
      : null;

    if (refreshExpiresAt !== null && refreshExpiresAt <= Date.now()) {
      throw new Error("GitHub refresh token expired. Please sign in again.");
    }

    const refreshToken = decrypt({
      ciphertext: session.refresh_token_ciphertext,
      iv: session.refresh_token_iv,
      auth_tag: session.refresh_token_auth_tag,
    });

    return refreshAccessToken(session.id, refreshToken);
  }

  return decrypt({
    ciphertext: session.access_token_ciphertext,
    iv: session.access_token_iv,
    auth_tag: session.access_token_auth_tag,
  });
}

export async function revokeGitHubWebSession(
  rawToken: string | undefined
): Promise<void> {
  if (!rawToken || !/^[A-Za-z0-9_-]{43}$/.test(rawToken)) {
    return;
  }

  await supabase
    .from("jarvis_github_web_sessions")
    .update({
      revoked_at: new Date().toISOString(),

      access_token_ciphertext: null,
      access_token_iv: null,
      access_token_auth_tag: null,
      access_token_expires_at: null,

      refresh_token_ciphertext: null,
      refresh_token_iv: null,
      refresh_token_auth_tag: null,
      refresh_token_expires_at: null,
      token_updated_at: new Date().toISOString(),
    })
    .eq("token_hash", sha256(rawToken))
    .is("revoked_at", null);
}

export const GITHUB_SESSION_MAX_AGE = SESSION_SECONDS;
