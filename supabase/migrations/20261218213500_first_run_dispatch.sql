
begin;

-- One first-run dispatch attempt per Bot.
create table if not exists public.jarvis_bot_first_run_dispatches (
  bot_id uuid primary key
    references public.jarvis_bot_instances(id)
    on delete cascade,

  github_repository_id bigint not null
    check (github_repository_id > 0),

  status text not null default 'dispatching'
    check (
      status in ('dispatching', 'dispatched', 'failed')
    ),

  attempted_at timestamptz not null default now(),
  dispatched_at timestamptz,

  http_status smallint,
  failure_code text
);

create index if not exists
  jarvis_bot_first_run_dispatches_status_idx
on public.jarvis_bot_first_run_dispatches(status);

alter table public.jarvis_bot_first_run_dispatches
  enable row level security;

revoke all on public.jarvis_bot_first_run_dispatches
  from public, anon, authenticated;

grant select, insert, update
  on public.jarvis_bot_first_run_dispatches
  to service_role;

commit;
