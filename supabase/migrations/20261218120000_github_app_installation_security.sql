
begin;

-- 1. Bind every verified repository to its GitHub App installation.
alter table public.jarvis_bot_github_repositories
  add column if not exists installation_id bigint;

do $$
begin
  alter table public.jarvis_bot_github_repositories
    add constraint jarvis_bot_github_repositories_installation_id_check
    check (installation_id is null or installation_id > 0);
exception
  when duplicate_object then null;
end;
$$;

create index if not exists
  jarvis_bot_github_repositories_installation_id_idx
on public.jarvis_bot_github_repositories (installation_id);

-- 2. One-time OAuth installation intents.
create table if not exists public.jarvis_github_app_install_intents (
  id uuid primary key default gen_random_uuid(),
  website_user_id uuid not null references auth.users(id) on delete cascade,
  github_user_id bigint not null check (github_user_id > 0),
  state_hash text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists
  jarvis_github_app_install_intents_expiry_idx
on public.jarvis_github_app_install_intents (expires_at);

-- 3. Verified GitHub App installations.
create table if not exists public.jarvis_github_app_installations (
  id uuid primary key default gen_random_uuid(),
  installation_id bigint not null unique check (installation_id > 0),
  app_id bigint not null check (app_id = 6247753),
  website_user_id uuid not null references auth.users(id) on delete cascade,
  github_user_id bigint not null check (github_user_id > 0),
  account_login text,
  account_type text,
  repository_selection text not null
    check (repository_selection in ('all', 'selected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists
  jarvis_github_app_installations_owner_idx
on public.jarvis_github_app_installations
  (website_user_id, github_user_id);

-- 4. RLS and service-role-only access.
alter table public.jarvis_github_app_install_intents
  enable row level security;

alter table public.jarvis_github_app_installations
  enable row level security;

revoke all on public.jarvis_github_app_install_intents
  from anon, authenticated;

revoke all on public.jarvis_github_app_installations
  from anon, authenticated;

grant select, insert, update, delete
  on public.jarvis_github_app_install_intents
  to service_role;

grant select, insert, update
  on public.jarvis_github_app_installations
  to service_role;

-- 5. Atomic installation ownership save.
-- A conflicting installation can never be reassigned
-- to another Website user or GitHub account.
create or replace function public.jarvis_save_github_app_installation(
  p_installation_id bigint,
  p_app_id bigint,
  p_website_user_id uuid,
  p_github_user_id bigint,
  p_account_login text,
  p_account_type text,
  p_repository_selection text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_saved_id uuid;
begin
  if p_installation_id is null
     or p_installation_id <= 0
     or p_app_id <> 6247753
     or p_website_user_id is null
     or p_github_user_id is null
     or p_github_user_id <= 0
     or p_repository_selection not in ('all', 'selected')
  then
    return false;
  end if;

  insert into public.jarvis_github_app_installations (
    installation_id,
    app_id,
    website_user_id,
    github_user_id,
    account_login,
    account_type,
    repository_selection,
    updated_at
  )
  values (
    p_installation_id,
    p_app_id,
    p_website_user_id,
    p_github_user_id,
    p_account_login,
    p_account_type,
    p_repository_selection,
    now()
  )
  on conflict (installation_id)
  do update set
    account_login = excluded.account_login,
    account_type = excluded.account_type,
    repository_selection = excluded.repository_selection,
    updated_at = now()
  where
    jarvis_github_app_installations.website_user_id =
      excluded.website_user_id
    and jarvis_github_app_installations.github_user_id =
      excluded.github_user_id
    and jarvis_github_app_installations.app_id =
      excluded.app_id
  returning id into v_saved_id;

  return v_saved_id is not null;
end;
$$;

revoke all on function public.jarvis_save_github_app_installation(
  bigint, bigint, uuid, bigint, text, text, text
) from public, anon, authenticated;

grant execute on function public.jarvis_save_github_app_installation(
  bigint, bigint, uuid, bigint, text, text, text
) to service_role;

-- 6. Atomic verified repository binding.
create or replace function public.jarvis_save_verified_github_repository(
  p_bot_id uuid,
  p_owner_user_id uuid,
  p_github_identity_id uuid,
  p_github_user_id bigint,
  p_installation_id bigint,
  p_github_repository_id bigint,
  p_github_owner_id bigint,
  p_owner text,
  p_repository_name text,
  p_default_branch text,
  p_workflow_path text,
  p_verified_sha text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_saved_id uuid;
begin
  if p_bot_id is null
     or p_owner_user_id is null
     or p_github_identity_id is null
     or p_github_user_id is null
     or p_installation_id is null
     or p_github_repository_id is null
     or p_github_owner_id is null
     or p_github_repository_id <= 0
     or p_github_owner_id <= 0
     or p_installation_id <= 0
     or p_workflow_path <> '.github/workflows/main-bot.yml'
     or coalesce(trim(p_owner), '') = ''
     or coalesce(trim(p_repository_name), '') = ''
     or coalesce(trim(p_default_branch), '') = ''
     or coalesce(trim(p_verified_sha), '') = ''
  then
    return false;
  end if;

  -- Confirm the Bot belongs to this Website user
  -- and the exact linked GitHub identity.
  if not exists (
    select 1
    from public.jarvis_bot_instances b
    where b.id = p_bot_id
      and b.owner_user_id = p_owner_user_id
      and b.github_identity_id = p_github_identity_id
  ) then
    return false;
  end if;

  -- Confirm the App installation belongs to the same
  -- Website user and GitHub account.
  if not exists (
    select 1
    from public.jarvis_github_app_installations i
    where i.installation_id = p_installation_id
      and i.app_id = 6247753
      and i.website_user_id = p_owner_user_id
      and i.github_user_id = p_github_user_id
  ) then
    return false;
  end if;

  insert into public.jarvis_bot_github_repositories (
    bot_id,
    owner_user_id,
    github_identity_id,
    installation_id,
    github_repository_id,
    github_owner_id,
    owner,
    repository_name,
    full_name,
    default_branch,
    workflow_path,
    verification_status,
    last_verified_sha,
    verified_at,
    updated_at
  )
  values (
    p_bot_id,
    p_owner_user_id,
    p_github_identity_id,
    p_installation_id,
    p_github_repository_id,
    p_github_owner_id,
    p_owner,
    p_repository_name,
    p_owner || '/' || p_repository_name,
    p_default_branch,
    p_workflow_path,
    'verified',
    p_verified_sha,
    now(),
    now()
  )
  on conflict (full_name)
  do update set
    installation_id = excluded.installation_id,
    default_branch = excluded.default_branch,
    workflow_path = excluded.workflow_path,
    verification_status = 'verified',
    last_verified_sha = excluded.last_verified_sha,
    verified_at = now(),
    updated_at = now()
  where
    jarvis_bot_github_repositories.bot_id =
      excluded.bot_id
    and jarvis_bot_github_repositories.owner_user_id =
      excluded.owner_user_id
    and jarvis_bot_github_repositories.github_identity_id =
      excluded.github_identity_id
    and jarvis_bot_github_repositories.installation_id =
      excluded.installation_id
    and jarvis_bot_github_repositories.github_repository_id =
      excluded.github_repository_id
    and jarvis_bot_github_repositories.github_owner_id =
      excluded.github_owner_id
  returning id into v_saved_id;

  return v_saved_id is not null;
end;
$$;

revoke all on function public.jarvis_save_verified_github_repository(
  uuid, uuid, uuid, bigint, bigint, bigint, bigint,
  text, text, text, text, text
) from public, anon, authenticated;

grant execute on function public.jarvis_save_verified_github_repository(
  uuid, uuid, uuid, bigint, bigint, bigint, bigint,
  text, text, text, text, text
) to service_role;

commit;
