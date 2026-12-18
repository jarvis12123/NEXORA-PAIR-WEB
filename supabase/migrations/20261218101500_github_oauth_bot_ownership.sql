begin;

-- Keep the existing auth.users foreign keys.
-- Only allow nullable ownership for future migration compatibility.
-- New NEXORA accounts will still use their Supabase Auth user ID.

alter table public.jarvis_bot_instances
  alter column owner_user_id drop not null;

alter table public.jarvis_bot_pairing_requests
  alter column owner_user_id drop not null;

alter table public.jarvis_bot_github_repositories
  alter column owner_user_id drop not null;

commit;
