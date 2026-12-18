
begin;

create or replace function public.jarvis_link_github_identity(
  p_website_user_id uuid,
  p_github_user_id bigint,
  p_github_login text
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_identity_id uuid;
  v_lock_key bigint;
begin
  -- Validate all untrusted inputs.
  if p_website_user_id is null
     or p_github_user_id is null
     or p_github_user_id <= 0
     or p_github_login is null
     or p_github_login !~ '^[A-Za-z0-9-]{1,39}$'
  then
    raise exception 'INVALID_GITHUB_LINK_INPUT';
  end if;

  -- Acquire deterministic transaction-scoped locks.
  -- This serializes linking for both the Website user
  -- and the GitHub identity.
  for v_lock_key in
    select lock_key
    from unnest(array[
      hashtextextended(
        'website:' || p_website_user_id::text, 0
      ),
      hashtextextended(
        'github:' || p_github_user_id::text, 0
      )
    ]::bigint[]) as lock_keys(lock_key)
    order by lock_key
  loop
    perform pg_advisory_xact_lock(v_lock_key);
  end loop;

  -- Find and lock an existing GitHub identity.
  select id
    into v_identity_id
  from public.jarvis_github_users
  where github_user_id = p_github_user_id
  for update;

  if v_identity_id is not null then
    if exists (
      select 1
      from public.jarvis_github_users
      where id = v_identity_id
        and website_user_id is not null
        and website_user_id <> p_website_user_id
    ) then
      raise exception 'GITHUB_IDENTITY_ALREADY_LINKED';
    end if;
  else
    -- Insert inactive first to avoid violating the
    -- one-active-identity-per-Website-user index.
    insert into public.jarvis_github_users (
      github_user_id,
      github_login,
      website_user_id,
      is_active,
      last_connected_at
    )
    values (
      p_github_user_id,
      p_github_login,
      p_website_user_id,
      false,
      now()
    )
    returning id into v_identity_id;
  end if;

  -- Never transfer records owned by another Website account.
  if exists (
    select 1
    from public.jarvis_bot_instances
    where github_identity_id = v_identity_id
      and owner_user_id <> p_website_user_id
  ) then
    raise exception 'BOT_OWNERSHIP_CONFLICT';
  end if;

  if exists (
    select 1
    from public.jarvis_bot_pairing_requests
    where github_identity_id = v_identity_id
      and owner_user_id <> p_website_user_id
  ) then
    raise exception 'PAIRING_OWNERSHIP_CONFLICT';
  end if;

  if exists (
    select 1
    from public.jarvis_bot_github_repositories
    where github_identity_id = v_identity_id
      and owner_user_id <> p_website_user_id
  ) then
    raise exception 'REPOSITORY_OWNERSHIP_CONFLICT';
  end if;

  -- Preserve existing records and fill missing Website owners.
  update public.jarvis_bot_instances
  set owner_user_id = p_website_user_id
  where github_identity_id = v_identity_id
    and owner_user_id is null;

  update public.jarvis_bot_pairing_requests
  set owner_user_id = p_website_user_id
  where github_identity_id = v_identity_id
    and owner_user_id is null;

  update public.jarvis_bot_github_repositories
  set owner_user_id = p_website_user_id
  where github_identity_id = v_identity_id
    and owner_user_id is null;

  -- Deactivate other GitHub identities for this Website user.
  update public.jarvis_github_users
  set
    is_active = false,
    disconnected_at = now()
  where website_user_id = p_website_user_id
    and id <> v_identity_id
    and is_active = true;

  -- Revoke sessions and remove encrypted tokens
  -- belonging to the user's other GitHub identities.
  update public.jarvis_github_web_sessions
  set
    revoked_at = now(),
    access_token_ciphertext = null,
    access_token_iv = null,
    access_token_auth_tag = null,
    access_token_expires_at = null,
    refresh_token_ciphertext = null,
    refresh_token_iv = null,
    refresh_token_auth_tag = null,
    refresh_token_expires_at = null,
    token_updated_at = now()
  where owner_user_id in (
    select id
    from public.jarvis_github_users
    where website_user_id = p_website_user_id
      and id <> v_identity_id
  )
  and revoked_at is null;

  -- Revoke previous sessions for the selected identity too.
  update public.jarvis_github_web_sessions
  set
    revoked_at = now(),
    access_token_ciphertext = null,
    access_token_iv = null,
    access_token_auth_tag = null,
    access_token_expires_at = null,
    refresh_token_ciphertext = null,
    refresh_token_iv = null,
    refresh_token_auth_tag = null,
    refresh_token_expires_at = null,
    token_updated_at = now()
  where owner_user_id = v_identity_id
    and revoked_at is null;

  -- Activate the selected identity only after other identities
  -- have been deactivated.
  update public.jarvis_github_users
  set
    website_user_id = p_website_user_id,
    github_login = p_github_login,
    is_active = true,
    last_connected_at = now(),
    disconnected_at = null,
    updated_at = now()
  where id = v_identity_id;

  return v_identity_id;
end;
$$;

revoke all on function public.jarvis_link_github_identity(
  uuid,
  bigint,
  text
) from public, anon, authenticated;

grant execute on function public.jarvis_link_github_identity(
  uuid,
  bigint,
  text
) to service_role;

commit;
