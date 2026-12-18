const required = [
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SESSION_SECRET",
  "WORKER_API_URL",
  "WORKER_API_TOKEN",
  "GITHUB_CLIENT_ID",
  "GITHUB_CLIENT_SECRET",
  "GITHUB_CALLBACK_URL",
] as const;

type EnvName = (typeof required)[number];

export function env(name: EnvName): string {
  const value = process.env[name];

  if (!value || !value.trim()) {
    throw new Error(
      `Missing server environment variable: ${name}`
    );
  }

  return value.trim();
}

export function assertEnv(): void {
  for (const name of required) {
    env(name);
  }
}
