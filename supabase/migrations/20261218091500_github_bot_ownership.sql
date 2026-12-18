begin;

-- Link each Bot to its verified GitHub identity.
alter table public.jarvis_bot_instances
  add column if not exists github_identity_id uuid;

-- Pairing requests retain the identity that initiated them.
alter table public.jarvis_bot_pairing_requests
  add column if not exists github_identity_id uuid;

-- Repository registrations belong to a GitHub identity.
alter table public.jarvis_bot_github_repositories
  add column if not exists github_identity_id uuid;

-- Validate the target table and its primary identity column.
do $$
declare
  v_target regclass;
  v_target_attnum smallint;
  v_table text;
  v_constraint text;
  v_rel regclass;
  v_source_attnum smallint;
  v_source_type oid;
  v_existing boolean;
begin
  v_target := to_regclass('public.jarvis_github_users');

  if v_target is null then
    raise exception 'GITHUB_USERS_TABLE_NOT_FOUND';
  end if;

  select attnum
    into v_target_attnum
  from pg_attribute
  where attrelid = v_target
    and attname = 'id'
    and atttypid = 'uuid'::regtype
    and not attisdropped;

  if v_target_attnum is null then
    raise exception 'GITHUB_USERS_ID_UUID_COLUMN_NOT_FOUND';
  end if;

  for v_table, v_constraint in
    select *
    from (
      values
        (
          'jarvis_bot_instances',
          'jarvis_bot_instances_github_identity_fk'
        ),
        (
          'jarvis_bot_pairing_requests',
          'jarvis_bot_pairing_github_identity_fk'
        ),
        (
          'jarvis_bot_github_repositories',
          'jarvis_bot_repositories_github_identity_fk'
        )
    ) as expected(table_name, constraint_name)
  loop
    v_rel := to_regclass(format('public.%I', v_table));

    if v_rel is null then
      raise exception 'GITHUB_OWNERSHIP_TABLE_NOT_FOUND: %', v_table;
    end if;

    select attnum, atttypid
      into v_source_attnum, v_source_type
    from pg_attribute
    where attrelid = v_rel
      and attname = 'github_identity_id'
      and not attisdropped;

    if v_source_attnum is null
       or v_source_type <> 'uuid'::regtype then
      raise exception
        'GITHUB_IDENTITY_COLUMN_MISSING_OR_INVALID: %',
        v_table;
    end if;

    select exists (
      select 1
      from pg_constraint
      where conname = v_constraint
        and conrelid = v_rel
    )
    into v_existing;

    if v_existing then
      if not exists (
        select 1
        from pg_constraint c
        where c.conname = v_constraint
          and c.conrelid = v_rel
          and c.contype = 'f'
          and c.conkey = ARRAY[v_source_attnum]::smallint[]
          and c.confrelid = v_target
          and c.confkey = ARRAY[v_target_attnum]::smallint[]
          and c.confdeltype = 'r'
          and c.convalidated = true
      ) then
        raise exception
          'GITHUB_IDENTITY_FOREIGN_KEY_INVALID: %',
          v_table;
      end if;
    else
      execute format(
        'alter table %s add constraint %I
         foreign key (%I)
         references %s (%I)
         on delete restrict',
        v_rel,
        v_constraint,
        'github_identity_id',
        v_target,
        'id'
      );
    end if;
  end loop;
end;
$$;

-- Index GitHub identity lookups.
create index if not exists
  jarvis_bot_instances_github_identity_idx
on public.jarvis_bot_instances (github_identity_id);

create index if not exists
  jarvis_bot_pairing_github_identity_idx
on public.jarvis_bot_pairing_requests (github_identity_id);

create index if not exists
  jarvis_bot_repositories_github_identity_idx
on public.jarvis_bot_github_repositories (github_identity_id);

commit;
