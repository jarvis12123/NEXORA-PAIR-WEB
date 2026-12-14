-- At-most-once confirmation marker for successful WhatsApp pairing.
-- Run in Supabase SQL Editor for project dxuadwvmidvjsofoetqq.
create table if not exists public.jarvis_pairing_notifications (
  pairing_id uuid primary key,
  status text not null check (status in ('sending', 'sent', 'failed')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  error_message text
);

alter table public.jarvis_pairing_notifications enable row level security;
revoke all on table public.jarvis_pairing_notifications from public, anon, authenticated;
grant select, insert, update, delete on table public.jarvis_pairing_notifications to service_role;
