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

-- Validate Website ownership Foreign Key structurally.
do $$
declare
  v_rel regclass;
  v_auth_rel regclass;
  v_owner_attnum smallint;
  v_auth_id_attnum smallint;
  v_owner_type oid;
  v_existing boolean;
begin
  v_rel := to_regclass('public.jarvis_github_users');
  v_auth_rel := to_regclass('auth.users');

  if v_rel is null then
    raise exception 'GITHUB_USERS_TABLE_NOT_FOUND';
  end if;

  if v_auth_rel is null then
    raise exception 'AUTH_USERS_TABLE_NOT_FOUND';
  end if;

  select attnum, atttypid
    into v_owner_attnum, v_owner_type
  from pg_attribute
  where attrelid = v_rel
    and attname = 'website_user_id'
    and not attisdropped;

  if v_owner_attnum is null
     or v_owner_type <> 'uuid'::regtype then
    raise exception 'WEBSITE_USER_ID_COLUMN_MISSING_OR_INVALID';
  end if;

  select attnum
    into v_auth_id_attnum
  from pg_attribute
  where attrelid = v_auth_rel
    and attname = 'id'
    and atttypid = 'uuid'::regtype
    and not attisdropped;

  if v_auth_id_attnum is null then
    raise exception 'AUTH_USERS_ID_UUID_COLUMN_NOT_FOUND';
  end if;

  select exists (
    select 1
    from pg_constraint
    where conname = 'jarvis_github_users_website_user_id_fkey'
      and conrelid = v_rel
  )
  into v_existing;

  if v_existing then
    if not exists (
      select 1
      from pg_constraint c
      where c.conname =
        'jarvis_github_users_website_user_id_fkey'
        and c.conrelid = v_rel
        and c.contype = 'f'
        and c.conkey = ARRAY[v_owner_attnum]::smallint[]
        and c.confrelid = v_auth_rel
        and c.confkey = ARRAY[v_auth_id_attnum]::smallint[]
        and c.confdeltype = 'c'
        and c.convalidated = true
    ) then
      raise exception 'WEBSITE_USER_FOREIGN_KEY_INVALID';
    end if;
  else
    alter table public.jarvis_github_users
      add constraint jarvis_github_users_website_user_id_fkey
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
