
-- NEXORA Multi-User UID / Capability Access
-- Additive migration: preserves existing rows and legacy tables.

begin;

-- 1. Remove website-login ownership dependency.
-- Existing owner_user_id values are preserved.
alter table public.jarvis_bot_instances
  alter column owner_user_id drop not null;

alter table public.jarvis_bot_instances
  drop constraint if exists jarvis_bot_instances_owner_user_id_fkey;

alter table public.jarvis_bot_pairing_requests
  alter column owner_user_id drop not null;

alter table public.jarvis_bot_pairing_requests
  drop constraint if exists jarvis_bot_pairing_requests_owner_user_id_fkey;

alter table public.jarvis_bot_github_repositories
  alter column owner_user_id drop not null;

alter table public.jarvis_bot_github_repositories
  drop constraint if exists jarvis_bot_github_repositories_owner_user_id_fkey;

-- 2. Allow multiple GitHub repositories for one bot UID.
-- Replace global uniqueness with per-bot repository uniqueness.
alter table public.jarvis_bot_github_repositories
  drop constraint if exists jarvis_bot_github_repositories_bot_id_key;

alter table public.jarvis_bot_github_repositories
  drop constraint if exists jarvis_bot_github_repositories_full_name_key;

alter table public.jarvis_bot_github_repositories
  drop constraint if exists jarvis_bot_github_repositories_github_repository_id_key;

create unique index if not exists
  jarvis_bot_github_repositories_bot_repo_uidx
on public.jarvis_bot_github_repositories
  (bot_id, github_repository_id);

create index if not exists
  jarvis_bot_github_repositories_bot_id_idx
on public.jarvis_bot_github_repositories
  (bot_id);

-- 3. Store only hashes of website capability tokens.
-- Never store raw browser access tokens in this table.
create table if not exists public.jarvis_bot_access_tokens (
  id uuid primary key default gen_random_uuid(),

  bot_id uuid not null
    references public.jarvis_bot_instances(id)
    on delete cascade,

  token_hash text not null unique,

  created_at timestamptz not null default now(),
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists
  jarvis_bot_access_tokens_bot_id_idx
on public.jarvis_bot_access_tokens
  (bot_id);

create index if not exists
  jarvis_bot_access_tokens_active_idx
on public.jarvis_bot_access_tokens
  (token_hash)
where revoked_at is null;

-- 4. Keep token records inaccessible to browser roles.
alter table public.jarvis_bot_access_tokens
  enable row level security;

-- Intentionally no anon/authenticated policies.
-- Server-side service_role access only.

comment on table public.jarvis_bot_access_tokens is
  'Stores SHA-256 hashes of NEXORA UID capability tokens. Raw tokens must never be stored.';

comment on column public.jarvis_bot_access_tokens.token_hash is
  'SHA-256 hex digest of a high-entropy random capability token.';

commit;
