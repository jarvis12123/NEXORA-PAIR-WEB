
begin;

alter table public.jarvis_bot_github_repositories
  add column if not exists installation_id bigint;

create index if not exists
  jarvis_bot_github_repositories_installation_id_idx
on public.jarvis_bot_github_repositories (installation_id);

create table if not exists public.jarvis_github_app_install_intents (
  id uuid primary key default gen_random_uuid(),
  website_user_id uuid not null,
  github_user_id bigint not null,
  state_hash text not null unique,
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists
  jarvis_github_app_install_intents_expiry_idx
on public.jarvis_github_app_install_intents (expires_at);

create table if not exists public.jarvis_github_app_installations (
  id uuid primary key default gen_random_uuid(),
  installation_id bigint not null unique,
  app_id bigint not null,
  website_user_id uuid not null,
  github_user_id bigint not null,
  account_login text,
  account_type text,
  repository_selection text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.jarvis_github_app_install_intents
  enable row level security;

alter table public.jarvis_github_app_installations
  enable row level security;

commit;
