
begin;

alter table public.jarvis_github_web_sessions
  add column if not exists access_token_ciphertext text,
  add column if not exists access_token_iv text,
  add column if not exists access_token_auth_tag text,
  add column if not exists access_token_expires_at timestamptz,
  add column if not exists refresh_token_ciphertext text,
  add column if not exists refresh_token_iv text,
  add column if not exists refresh_token_auth_tag text,
  add column if not exists refresh_token_expires_at timestamptz,
  add column if not exists token_updated_at timestamptz;

-- OAuth tokens remain server-only. Browser roles get no direct access.
alter table public.jarvis_github_web_sessions
  enable row level security;

revoke all on public.jarvis_github_web_sessions
  from anon, authenticated;

grant all on public.jarvis_github_web_sessions
  to service_role;

commit;
