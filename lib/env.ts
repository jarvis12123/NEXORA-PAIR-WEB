const required = ["SUPABASE_URL","SUPABASE_SERVICE_ROLE_KEY","SESSION_SECRET","WORKER_API_URL","WORKER_API_TOKEN","SITE_USER","SITE_PASSWORD"] as const;
export function env(name: typeof required[number]) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing server environment variable: ${name}`);
  return value;
}
export function assertEnv() { required.forEach(env); }