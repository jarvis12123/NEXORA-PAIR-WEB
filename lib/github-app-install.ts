
import "server-only";

import {
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

import { supabase } from "@/lib/supabase";

const API_VERSION = "2022-11-28";

export const GITHUB_APP_INSTALL_STATE_COOKIE =
  "nexora_github_app_install_state";

type GitHubUser = {
  id: number;
  login: string;
};

type GitHubInstallation = {
  id: number;
  app_id: number;
  account: {
    id: number;
    login: string;
    type: string;
  } | null;
  repository_selection: string;
};

function appId(): number {
  const value = process.env.GITHUB_APP_ID?.trim();

  if (!value || !/^[1-9]\d{0,15}$/.test(value)) {
    throw new Error("GITHUB_APP_ID is missing or invalid.");
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed)) {
    throw new Error("GITHUB_APP_ID is invalid.");
  }

  return parsed;
}

function appSlug(): string {
  const value = process.env.GITHUB_APP_SLUG?.trim();

  if (!value || !/^[a-z0-9-]{1,100}$/.test(value)) {
    throw new Error("GITHUB_APP_SLUG is missing or invalid.");
  }

  return value;
}

function hash(value: string): string {
  return createHash("sha256")
    .update(value, "utf8")
    .digest("hex");
}

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);

  return (
    left.length === right.length &&
    timingSafeEqual(left, right)
  );
}

export function verifyInstallState(
  expected: string,
  received: string
): boolean {
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(expected) ||
    !/^[A-Za-z0-9_-]{43}$/.test(received)
  ) {
    return false;
  }

  return equal(expected, received);
}

export async function createInstallIntent(
  websiteUserId: string,
  githubUserId: number
): Promise<{ state: string; url: string }> {
  const state = randomBytes(32).toString("base64url");

  const expiresAt = new Date(
    Date.now() + 10 * 60 * 1000
  ).toISOString();

  const { error } = await supabase
    .from("jarvis_github_app_install_intents")
    .insert({
      website_user_id: websiteUserId,
      github_user_id: githubUserId,
      state_hash: hash(state),
      expires_at: expiresAt,
    });

  if (error) {
    console.error("Install intent creation failed:", error.message);
    throw new Error("Could not start GitHub App installation.");
  }

  const url = new URL(
    `https://github.com/apps/${appSlug()}/installations/new`
  );

  url.searchParams.set("state", state);

  return { state, url: url.toString() };
}

export async function consumeInstallIntent(
  state: string,
  websiteUserId: string,
  githubUserId: number
): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(state)) {
    return false;
  }

  const { data: intent, error } = await supabase
    .from("jarvis_github_app_install_intents")
    .select("id")
    .eq("state_hash", hash(state))
    .eq("website_user_id", websiteUserId)
    .eq("github_user_id", githubUserId)
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  if (error || !intent) {
    return false;
  }

  // Atomic one-time consumption. Concurrent callbacks cannot both win.
  const { data: consumed, error: consumeError } = await supabase
    .from("jarvis_github_app_install_intents")
    .update({ consumed_at: new Date().toISOString() })
    .eq("id", intent.id)
    .is("consumed_at", null)
    .select("id")
    .maybeSingle();

  return !consumeError && Boolean(consumed);
}

export async function exchangeGitHubInstallCode(
  code: string
): Promise<{ accessToken: string; user: GitHubUser }> {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
  const callbackUrl = process.env.GITHUB_CALLBACK_URL?.trim();

  if (!clientId || !clientSecret || !callbackUrl) {
    throw new Error("GitHub OAuth environment is incomplete.");
  }

  const tokenResponse = await fetch(
    "https://github.com/login/oauth/access_token",
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: callbackUrl,
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    }
  );

  if (!tokenResponse.ok) {
    throw new Error("GitHub installation authorization failed.");
  }

  const tokenData = await tokenResponse.json() as {
    access_token?: string;
    error?: string;
  };

  if (
    tokenData.error ||
    typeof tokenData.access_token !== "string" ||
    !tokenData.access_token
  ) {
    throw new Error("GitHub did not return an access token.");
  }

  const accessToken = tokenData.access_token;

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
    throw new Error("Could not verify the GitHub account.");
  }

  const userData = await userResponse.json() as {
    id?: unknown;
    login?: unknown;
  };

  if (
    typeof userData.id !== "number" ||
    !Number.isSafeInteger(userData.id) ||
    userData.id < 1 ||
    typeof userData.login !== "string" ||
    !/^[A-Za-z0-9-]{1,39}$/.test(userData.login)
  ) {
    throw new Error("GitHub returned an invalid account identity.");
  }

  return {
    accessToken,
    user: {
      id: userData.id,
      login: userData.login,
    },
  };
}

export async function verifyUserInstallation(
  accessToken: string,
  installationId: number
): Promise<GitHubInstallation> {
  const response = await fetch(
    "https://api.github.com/user/installations?per_page=100",
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": API_VERSION,
        "User-Agent": "NEXORA-JARVIS",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    }
  );

  if (!response.ok) {
    throw new Error("Could not verify GitHub App installation.");
  }

  const data = await response.json() as {
    installations?: GitHubInstallation[];
  };

  const expectedAppId = appId();

  const installation = (data.installations ?? []).find(
    (item) =>
      item.id === installationId &&
      item.app_id === expectedAppId
  );

  if (!installation) {
    throw new Error("GITHUB_APP_INSTALLATION_NOT_VERIFIED");
  }

  return installation;
}

export async function saveVerifiedInstallation(input: {
  installation: GitHubInstallation;
  websiteUserId: string;
  githubUserId: number;
}): Promise<void> {
  const { installation, websiteUserId, githubUserId } = input;

  const { data: existing, error: lookupError } = await supabase
    .from("jarvis_github_app_installations")
    .select("website_user_id,github_user_id,app_id")
    .eq("installation_id", installation.id)
    .maybeSingle();

  if (lookupError) {
    throw new Error("Could not check existing installation ownership.");
  }

  if (
    existing &&
    (
      existing.website_user_id !== websiteUserId ||
      Number(existing.github_user_id) !== githubUserId ||
      Number(existing.app_id) !== appId()
    )
  ) {
    throw new Error("GITHUB_INSTALLATION_OWNERSHIP_CONFLICT");
  }

  const { error } = await supabase
    .from("jarvis_github_app_installations")
    .upsert(
      {
        installation_id: installation.id,
        app_id: appId(),
        website_user_id: websiteUserId,
        github_user_id: githubUserId,
        account_login: installation.account?.login ?? null,
        account_type: installation.account?.type ?? null,
        repository_selection: installation.repository_selection,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "installation_id" }
    );

  if (error) {
    throw new Error("Could not save verified GitHub installation.");
  }
}
