
import "server-only";

import { createSign } from "node:crypto";

const API = "https://api.github.com";
const API_VERSION = "2022-11-28";
const EXPECTED_APP_ID = 6247753;

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function getAppId(): number {
  const value = process.env.GITHUB_APP_ID?.trim();

  if (!value || !/^[1-9]\d{0,15}$/.test(value)) {
    throw new Error("GITHUB_APP_ID is missing or invalid.");
  }

  const id = Number(value);

  if (!Number.isSafeInteger(id) || id !== EXPECTED_APP_ID) {
    throw new Error("Unexpected GitHub App ID.");
  }

  return id;
}

function getPrivateKey(): string {
  const value = process.env.GITHUB_APP_PRIVATE_KEY;

  if (!value?.trim()) {
    throw new Error("GITHUB_APP_PRIVATE_KEY is missing.");
  }

  return value.replace(/\\n/g, "\n").trim();
}

export function createGitHubAppJwt(): string {
  const now = Math.floor(Date.now() / 1000);
  const appId = getAppId();

  const header = encode({
    alg: "RS256",
    typ: "JWT",
  });

  const payload = encode({
    iat: now - 30,
    exp: now + 8 * 60,
    iss: String(appId),
  });

  const unsigned = `${header}.${payload}`;

  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();

  const signature = signer.sign(getPrivateKey()).toString("base64url");

  return `${unsigned}.${signature}`;
}

export async function createInstallationAccessToken(
  installationId: number
): Promise<string> {
  if (
    !Number.isSafeInteger(installationId) ||
    installationId <= 0
  ) {
    throw new Error("Invalid installation ID.");
  }

  const jwt = createGitHubAppJwt();

  const response = await fetch(
    `${API}/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": API_VERSION,
        "Content-Type": "application/json",
        "User-Agent": "NEXORA-JARVIS",
      },
      body: JSON.stringify({}),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    }
  );

  if (!response.ok) {
    const status = response.status;

    if (status === 401 || status === 403) {
      throw new Error("GITHUB_APP_AUTHORIZATION_FAILED");
    }

    if (status === 404) {
      throw new Error("GITHUB_APP_INSTALLATION_NOT_FOUND");
    }

    throw new Error(`GITHUB_APP_TOKEN_ERROR_${status}`);
  }

  const data = await response.json() as {
    token?: unknown;
    expires_at?: unknown;
  };

  if (
    typeof data.token !== "string" ||
    !data.token ||
    typeof data.expires_at !== "string"
  ) {
    throw new Error("GitHub returned an invalid installation token.");
  }

  if (Date.parse(data.expires_at) <= Date.now()) {
    throw new Error("GitHub installation token is already expired.");
  }

  return data.token;
}
