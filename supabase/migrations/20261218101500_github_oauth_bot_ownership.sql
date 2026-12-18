
begin;

-- Keep existing legacy owner IDs unchanged.
-- New OAuth-owned Bots use github_identity_id instead.

alter table public.jarvis_bot_instances
  alter column owner_user_id drop not null;

alter table public.jarvis_bot_pairing_requests
  alter column owner_user_id drop not null;

-- Remove only the legacy auth.users foreign keys.
-- Existing owner_user_id values remain intact.
alter table public.jarvis_bot_instances
  drop constraint if exists jarvis_bot_instances_owner_user_id_fkey;

alter table public.jarvis_bot_pairing_requests
  drop constraint if exists jarvis_bot_pairing_requests_owner_user_id_fkey;

commit;
