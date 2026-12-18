begin;

-- GitHub identities are the owners of self-service Bot accounts.
create table if not exists public.jarvis_github_users (
  id uuid primary key default gen_random_uuid(),
  github_user_id bigint not null unique,
  github_login text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Store only hashed opaque session tokens.
create table if not exists public.jarvis_github_web_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_user_id uuid not null
    references public.jarvis_github_users(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index if not exists
  jarvis_github_web_sessions_owner_idx
on public.jarvis_github_web_sessions(owner_user_id);

create index if not exists
  jarvis_github_web_sessions_expiry_idx
on public.jarvis_github_web_sessions(expires_at);

alter table public.jarvis_github_users
  enable row level security;

alter table public.jarvis_github_web_sessions
  enable row level security;

revoke all on public.jarvis_github_users
  from anon, authenticated;

revoke all on public.jarvis_github_web_sessions
  from anon, authenticated;

grant all on public.jarvis_github_users
  to service_role;

grant all on public.jarvis_github_web_sessions
  to service_role;

commit;
