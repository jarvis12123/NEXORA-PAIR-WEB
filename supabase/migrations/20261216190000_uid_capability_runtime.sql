
begin;

-- 1. This website uses capability ownership, not Supabase Auth login.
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

-- 2. Allow multiple repositories per bot.
alter table public.jarvis_bot_github_repositories
  drop constraint if exists jarvis_bot_github_repositories_bot_id_key;

alter table public.jarvis_bot_github_repositories
  drop constraint if exists jarvis_bot_github_repositories_full_name_key;

create unique index if not exists
  jarvis_bot_github_repositories_bot_repo_uidx
on public.jarvis_bot_github_repositories
  (bot_id, github_repository_id);

create index if not exists
  jarvis_bot_github_repositories_bot_id_idx
on public.jarvis_bot_github_repositories (bot_id);

-- 3. Capability token hashes only. Never store raw tokens.
create table if not exists public.jarvis_bot_access_tokens (
  id uuid primary key default gen_random_uuid(),
  bot_id uuid not null
    references public.jarvis_bot_instances(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists
  jarvis_bot_access_tokens_bot_id_idx
on public.jarvis_bot_access_tokens(bot_id);

alter table public.jarvis_bot_access_tokens
  enable row level security;

revoke all on public.jarvis_bot_access_tokens
  from anon, authenticated;

grant all on public.jarvis_bot_access_tokens
  to service_role;

-- 4. Persistent rate limiting for serverless Vercel functions.
create table if not exists public.jarvis_pair_rate_limits (
  bucket_key text primary key,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table public.jarvis_pair_rate_limits
  enable row level security;

revoke all on public.jarvis_pair_rate_limits
  from anon, authenticated;

grant all on public.jarvis_pair_rate_limits
  to service_role;

-- 5. Atomic rate-limit counter.
create or replace function public.jarvis_consume_pair_rate_limit(
  p_bucket_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_count integer;
begin
  if p_bucket_key is null
     or length(p_bucket_key) < 8
     or p_limit < 1
     or p_window_seconds < 1 then
    raise exception 'Invalid rate limit arguments';
  end if;

  insert into public.jarvis_pair_rate_limits as existing (
    bucket_key,
    window_started_at,
    request_count,
    updated_at
  )
  values (
    p_bucket_key,
    now(),
    1,
    now()
  )
  on conflict (bucket_key)
  do update set
    window_started_at =
      case
        when existing.window_started_at <=
          now() - make_interval(secs => p_window_seconds)
        then now()
        else existing.window_started_at
      end,
    request_count =
      case
        when existing.window_started_at <=
          now() - make_interval(secs => p_window_seconds)
        then 1
        else existing.request_count + 1
      end,
    updated_at = now()
  returning request_count into v_count;

  return v_count <= p_limit;
end;
$$;

revoke all on function public.jarvis_consume_pair_rate_limit(
  text, integer, integer
) from public, anon, authenticated;

grant execute on function public.jarvis_consume_pair_rate_limit(
  text, integer, integer
) to service_role;

commit;
