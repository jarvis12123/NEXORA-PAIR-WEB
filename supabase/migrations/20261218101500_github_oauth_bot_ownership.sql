
begin;

-- Preserve the existing canonical Website ownership.
-- Existing owner_user_id columns must remain NOT NULL.
-- Existing auth.users foreign keys must remain intact.
-- This migration intentionally performs no destructive changes.

do $$
declare
  v_table text;
  v_constraint text;
begin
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
    if not exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and information_schema.columns.table_name = v_table
        and column_name = 'owner_user_id'
        and is_nullable = 'NO'
    ) then
      raise exception
        'OWNERSHIP_COLUMN_MISSING_OR_NULLABLE: %',
        v_table;
    end if;

    if not exists (
      select 1
      from pg_constraint
      where conname = v_constraint
        and conrelid = format('public.%I', v_table)::regclass
        and contype = 'f'
        and pg_get_constraintdef(oid) =
          'FOREIGN KEY (owner_user_id) REFERENCES auth.users(id) ON DELETE CASCADE'
    ) then
      raise exception
        'OWNERSHIP_FOREIGN_KEY_MISSING_OR_INVALID: %',
        v_table;
    end if;
  end loop;
end;
$$;

commit;
