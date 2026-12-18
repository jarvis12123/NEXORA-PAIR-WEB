
begin;

-- Verify canonical Website ownership without changing data.
-- Check the actual PostgreSQL catalog definitions rather
-- than comparing formatted constraint-definition strings.

do $$
declare
  v_table text;
  v_constraint text;
  v_rel regclass;
  v_owner_attnum smallint;
  v_auth_id_attnum smallint;
begin
  select attnum
    into v_auth_id_attnum
  from pg_attribute
  where attrelid = 'auth.users'::regclass
    and attname = 'id'
    and not attisdropped;

  if v_auth_id_attnum is null then
    raise exception 'AUTH_USERS_ID_COLUMN_NOT_FOUND';
  end if;

  for v_table, v_constraint in
    select *
    from (
      values
        (
          'jarvis_bot_instances',
          'jarvis_bot_instances_owner_user_id_fkey'
        ),
        (
          'jarvis_bot_pairing_requests',
          'jarvis_bot_pairing_requests_owner_user_id_fkey'
        ),
        (
          'jarvis_bot_github_repositories',
          'jarvis_bot_github_repositories_owner_user_id_fkey'
        )
    ) as expected(table_name, constraint_name)
  loop
    v_rel := to_regclass(format('public.%I', v_table));

    if v_rel is null then
      raise exception 'OWNERSHIP_TABLE_NOT_FOUND: %', v_table;
    end if;

    select attnum
      into v_owner_attnum
    from pg_attribute
    where attrelid = v_rel
      and attname = 'owner_user_id'
      and not attisdropped;

    if v_owner_attnum is null then
      raise exception 'OWNERSHIP_COLUMN_NOT_FOUND: %', v_table;
    end if;

    if not exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = v_table
        and column_name = 'owner_user_id'
        and is_nullable = 'NO'
    ) then
      raise exception
        'OWNERSHIP_COLUMN_MISSING_OR_NULLABLE: %',
        v_table;
    end if;

    -- Require the exact expected FK:
    -- owner_user_id -> auth.users(id), ON DELETE CASCADE.
    if not exists (
      select 1
      from pg_constraint c
      where c.conname = v_constraint
        and c.conrelid = v_rel
        and c.contype = 'f'
        and c.conkey = ARRAY[v_owner_attnum]::smallint[]
        and c.confrelid = 'auth.users'::regclass
        and c.confkey = ARRAY[v_auth_id_attnum]::smallint[]
        and c.confdeltype = 'c'
        and c.convalidated = true
    ) then
      raise exception
        'OWNERSHIP_FOREIGN_KEY_MISSING_OR_INVALID: %',
        v_table;
    end if;
  end loop;
end;
$$;

commit;
