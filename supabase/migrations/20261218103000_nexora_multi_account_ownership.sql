begin;

-- Link GitHub identities to Website Supabase Auth users.
alter table public.jarvis_github_users
  add column if not exists website_user_id uuid
    references auth.users(id) on delete cascade;

alter table public.jarvis_github_users
  add column if not exists is_active boolean
    not null default false;

alter table public.jarvis_github_users
  add column if not exists last_connected_at timestamptz;

alter table public.jarvis_github_users
  add column if not exists disconnected_at timestamptz;

-- One active GitHub identity per Website user.
create unique index if not exists
  jarvis_github_users_one_active_per_website_user
on public.jarvis_github_users (website_user_id)
where website_user_id is not null
  and is_active = true;

create index if not exists
  jarvis_github_users_website_user_idx
on public.jarvis_github_users (website_user_id);

-- Attach GitHub identity to each Bot and its pairing history.
alter table public.jarvis_bot_instances
  add column if not exists github_identity_id uuid
    references public.jarvis_github_users(id) on delete restrict;

alter table public.jarvis_bot_pairing_requests
  add column if not exists github_identity_id uuid
    references public.jarvis_github_users(id) on delete restrict;

alter table public.jarvis_bot_github_repositories
  add column if not exists github_identity_id uuid
    references public.jarvis_github_users(id) on delete restrict;

create index if not exists
  jarvis_bot_instances_github_identity_idx
on public.jarvis_bot_instances (github_identity_id);

create index if not exists
  jarvis_bot_pairing_requests_github_identity_idx
on public.jarvis_bot_pairing_requests (github_identity_id);

create index if not exists
  jarvis_bot_github_repositories_identity_idx
on public.jarvis_bot_github_repositories (github_identity_id);

-- Support archived and logged-out Bot history.
alter table public.jarvis_bot_instances
  drop constraint if exists jarvis_bot_instances_status_check;

alter table public.jarvis_bot_instances
  add constraint jarvis_bot_instances_status_check
  check (
    status = any (
      array[
        'pairing_pending',
        'pairing',
        'session_saved',
        'running',
        'stopped',
        'error',
        'logged_out',
        'archived'
      ]::text[]
    )
  );

-- Only one active WhatsApp Bot per Website account.
-- Historical archived/logged-out Bots remain available.
create unique index if not exists
  jarvis_one_active_bot_per_website_user
on public.jarvis_bot_instances (owner_user_id)
where owner_user_id is not null
  and status in (
    'pairing_pending',
    'pairing',
    'session_saved',
    'running'
  );

commit;
