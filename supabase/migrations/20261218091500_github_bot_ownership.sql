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

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'jarvis_bot_instances_github_identity_fk'
  ) then
    alter table public.jarvis_bot_instances
      add constraint jarvis_bot_instances_github_identity_fk
      foreign key (github_identity_id)
      references public.jarvis_github_users(id)
      on delete restrict;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'jarvis_bot_pairing_github_identity_fk'
  ) then
    alter table public.jarvis_bot_pairing_requests
      add constraint jarvis_bot_pairing_github_identity_fk
      foreign key (github_identity_id)
      references public.jarvis_github_users(id)
      on delete restrict;
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'jarvis_bot_repositories_github_identity_fk'
  ) then
    alter table public.jarvis_bot_github_repositories
      add constraint jarvis_bot_repositories_github_identity_fk
      foreign key (github_identity_id)
      references public.jarvis_github_users(id)
      on delete restrict;
  end if;
end $$;

create index if not exists
  jarvis_bot_instances_github_identity_idx
on public.jarvis_bot_instances(github_identity_id);

create index if not exists
  jarvis_bot_pairing_github_identity_idx
on public.jarvis_bot_pairing_requests(github_identity_id);

create index if not exists
  jarvis_bot_repositories_github_identity_idx
on public.jarvis_bot_github_repositories(github_identity_id);

commit;
