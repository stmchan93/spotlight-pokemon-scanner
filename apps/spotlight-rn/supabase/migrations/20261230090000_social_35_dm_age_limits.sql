-- Social layer — part 35: DM limits for people under 18.
--
-- The app gets an age range from the App Store / Google Play where a law requires it. When the
-- person is under 18 (or declined to share where sharing is mandatory) it calls
-- set_my_dm_limit(true). From then on, DMs between them and anyone else need a mutual follow.
--
-- Only "DMs limited" is stored, never an age: the stores forbid sharing the range, and Texas
-- requires deleting it after use. For the same reason the table has no policies and every helper
-- is pinned to auth.uid(), so nobody can ask about someone else. A refused sender learns only
-- that the DM is refused.
--
-- Additive, idempotent, transactional.

begin;

create table if not exists public.dm_age_limits (
  user_id    uuid primary key references public.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.dm_age_limits enable row level security;
revoke all on public.dm_age_limits from anon, authenticated;

create or replace function public.set_my_dm_limit(p_limited boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    return;
  end if;
  if p_limited then
    insert into public.dm_age_limits (user_id) values (auth.uid()) on conflict do nothing;
  else
    delete from public.dm_age_limits where user_id = auth.uid();
  end if;
end;
$$;

create or replace function public.dm_limited_with(p_other uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select p_other is distinct from auth.uid()
    and exists (select 1 from public.dm_age_limits l where l.user_id in (auth.uid(), p_other))
    and not (
      exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = p_other)
      and exists (select 1 from public.follows f where f.follower_id = p_other and f.followee_id = auth.uid())
    );
$$;

create or replace function public.conversation_dm_limited(p_conversation uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select public.is_conversation_participant(p_conversation, auth.uid())
    and exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = p_conversation
        and cp.user_id <> auth.uid()
        and public.dm_limited_with(cp.user_id)
    );
$$;

revoke all on function public.set_my_dm_limit(boolean) from public, anon;
revoke all on function public.dm_limited_with(uuid) from public, anon;
revoke all on function public.conversation_dm_limited(uuid) from public, anon;
grant execute on function public.set_my_dm_limit(boolean) to authenticated;
grant execute on function public.dm_limited_with(uuid) to authenticated;
grant execute on function public.conversation_dm_limited(uuid) to authenticated;

-- The three policies below are the social_13 / social_19 versions plus the age limit.
drop policy if exists conv_participants_insert on public.conversation_participants;
create policy conv_participants_insert on public.conversation_participants for insert to authenticated
  with check (
    (
      user_id = auth.uid()
      or public.is_conversation_participant(conversation_id, auth.uid())
    )
    and not public.is_blocked(auth.uid(), user_id)
    and not public.dm_limited_with(user_id)
  );

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_conversation_participant(conversation_id, auth.uid())
    and not public.conversation_has_block(conversation_id, auth.uid())
    and not public.conversation_dm_limited(conversation_id)
  );

drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages for update to authenticated
  using (
    sender_id = auth.uid()
    and public.is_conversation_participant(conversation_id, auth.uid())
    and not public.conversation_has_block(conversation_id, auth.uid())
    and not public.conversation_dm_limited(conversation_id)
  )
  with check (
    sender_id = auth.uid()
    and public.is_conversation_participant(conversation_id, auth.uid())
    and not public.conversation_has_block(conversation_id, auth.uid())
    and not public.conversation_dm_limited(conversation_id)
  );

commit;
