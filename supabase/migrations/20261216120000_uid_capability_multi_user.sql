
-- Preserve worker-run relationship while changing
-- repository uniqueness from global to per-bot.

alter table public.jarvis_bot_worker_runs
  drop constraint if exists
  jarvis_bot_worker_runs_github_repository_id_fkey;

alter table public.jarvis_bot_github_repositories
  drop constraint if exists
  jarvis_bot_github_repositories_github_repository_id_key;

create unique index if not exists
  jarvis_bot_github_repositories_bot_repo_uidx
on public.jarvis_bot_github_repositories
  (bot_id, github_repository_id);

alter table public.jarvis_bot_worker_runs
  add constraint jarvis_bot_worker_runs_bot_repo_fkey
  foreign key (bot_id, github_repository_id)
  references public.jarvis_bot_github_repositories
    (bot_id, github_repository_id)
  on delete cascade;
