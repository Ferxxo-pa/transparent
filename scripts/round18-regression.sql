-- Round 18: browser roles have no direct write path on public tables.
-- The allowlist is empty.

do $$
declare
  rec record;
  allowed text[] := array[]::text[]; -- intentionally empty
begin
  for rec in
    select table_name, grantee, privilege_type
    from information_schema.role_table_grants
    where table_schema = 'public'
      and grantee in ('anon', 'authenticated')
      and privilege_type in ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
  loop
    if rec.table_name = any(allowed) then
      continue;
    end if;
    raise exception '% can % %', rec.grantee, rec.privilege_type, rec.table_name;
  end loop;

  for rec in
    select tablename, policyname, cmd
    from pg_policies
    where schemaname = 'public' and cmd <> 'SELECT'
  loop
    raise exception 'write policy % on % remains', rec.policyname, rec.tablename;
  end loop;
end $$;

do $$
begin
  if has_function_privilege('anon', 'public.mark_game_server()', 'execute')
     or has_function_privilege('authenticated', 'public.mark_game_server()', 'execute')
     or has_function_privilege('anon', 'public.guard_receipt_signature()', 'execute')
     or has_function_privilege('authenticated', 'public.guard_receipt_signature()', 'execute')
     or has_function_privilege('anon', 'public.reject_terminal_vote()', 'execute')
     or has_function_privilege('authenticated', 'public.reject_terminal_vote()', 'execute') then
    raise exception 'browser role can execute an internal helper';
  end if;
end $$;

-- Rematch clears sessions, and an expired token is not a live session.
insert into public.games (id, room_code, room_name, host_wallet, status, match_id)
values ('a1811111-1111-1111-1111-111111111111', '181-181', 'session', 'hosthosthost', 'gameover', 'b1811111-1111-1111-1111-111111111111');
insert into public.players (game_id, wallet_address, display_name)
values ('a1811111-1111-1111-1111-111111111111', 'hosthosthost', 'host');
insert into public.player_sessions (game_id, wallet, token, expires_at)
values ('a1811111-1111-1111-1111-111111111111', 'hosthosthost', 'session-token-round18', now() - interval '1 minute');

do $$
begin
  if exists (
    select 1 from public.player_sessions
    where game_id = 'a1811111-1111-1111-1111-111111111111'
      and token = 'session-token-round18'
      and expires_at > now()
  ) then
    raise exception 'expired session still counted as live';
  end if;
  perform public.reset_match('a1811111-1111-1111-1111-111111111111', 'hosthosthost');
  if exists (select 1 from public.player_sessions where game_id = 'a1811111-1111-1111-1111-111111111111') then
    raise exception 'reset_match left a player session';
  end if;
end $$;
