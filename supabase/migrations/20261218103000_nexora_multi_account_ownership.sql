
begin;

-- Link GitHub identities to Website Supabase Auth users.
alter table public.jarvis_github_users
  add column if not exists website_user_id uuid;

alter table public.jarvis_github_users
  add column if not exists is_active boolean
    not null default false;

alter table public.jarvis_github_users
  add column if not exists last_connected_at timestamptz;

alter table public.jarvis_github_users
  add column if not exists disconnected_at timestamptz;

-- Ensure Website ownership is protected by a foreign key.
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname =
      'jarvis_github_users_website_user_id_fkey'
      and conrelid =
        'public.jarvis_github_users'::regclass
  ) then
    alter table public.jarvis_github_users
      add constraint
        jarvis_github_users_website_user_id_fkey
      foreign key (website_user_id)
      references auth.users(id)
      on delete cascade;
  end if;
end;
$$;

-- One active GitHub identity per Website account.
create unique index if not exists
  jarvis_github_users_one_active_per_website_user
on public.jarvis_github_users (website_user_id)
where website_user_id is not null
  and is_active = true;

create index if not exists
  jarvis_github_users_website_user_idx
on public.jarvis_github_users (website_user_id);

-- Support archived and logged-out Bot history.
alter table public.jarvis_bot_instances
  drop constraint if exists
    jarvis_bot_instances_status_check;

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

-- Only one active Bot per Website account.
-- Historical logged-out and archived Bots remain available.
create unique index if not exists
  jarvis_one_active_bot_per_website_user
on public.jarvis_bot_instances (owner_user_id)
where status in (
  'pairing_pending',
  'pairing',
  'session_saved',
  'running'
);

commit;
