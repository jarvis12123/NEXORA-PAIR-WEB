
import "server-only";

const API = "https://api.github.com";
const VERSION = "2022-11-28";

export type GitHubInstallation = {
  id: number;
  account: {
    id: number;
    login: string;
    type: string;
  } | null;
  repository_selection: string;
  target_type: string;
};

export type GitHubRepository = {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  owner: {
    id: number;
    login: string;
    type: string;
  };
};

export async function githubApi<T>(
  token: string,
  path: string
): Promise<T> {
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new Error("Invalid GitHub API path.");
  }

  const response = await fetch(`${API}${path}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": VERSION,
      "User-Agent": "NEXORA-JARVIS",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });

  if (!response.ok) {
    if (response.status === 401) {
      throw new Error("GITHUB_TOKEN_EXPIRED");
    }

    if (response.status === 403) {
      throw new Error("GITHUB_PERMISSION_DENIED");
    }

    if (response.status === 404) {
      throw new Error("GITHUB_RESOURCE_NOT_FOUND");
    }

    throw new Error(`GITHUB_API_ERROR_${response.status}`);
  }

  return (await response.json()) as T;
}

export async function getInstallations(
  token: string
): Promise<GitHubInstallation[]> {
  const result = await githubApi<{
    installations: GitHubInstallation[];
  }>(token, "/user/installations?per_page=100");

  return result.installations ?? [];
}

export async function getInstallationRepositories(
  token: string,
  installationId: number
): Promise<GitHubRepository[]> {
  const installations = await getInstallations(token);

  if (!installations.some((item) => item.id === installationId)) {
    throw new Error("INSTALLATION_NOT_OWNED");
  }

  const repositories: GitHubRepository[] = [];

  for (let page = 1; page <= 10; page++) {
    const result = await githubApi<{
      total_count: number;
      repositories: GitHubRepository[];
    }>(
      token,
      `/user/installations/${installationId}/repositories?per_page=100&page=${page}`
    );

    const batch = result.repositories ?? [];
    repositories.push(...batch);

    if (batch.length < 100 || repositories.length >= result.total_count) {
      break;
    }
  }

  return repositories;
}
