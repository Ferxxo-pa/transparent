-- Audit round 18. Browser roles cannot write public tables directly.

do $$
declare
  t text;
begin
  for t in
    select tablename from pg_tables where schemaname = 'public'
  loop
    execute format('revoke insert, update, delete, truncate on table public.%I from public, anon, authenticated', t);
  end loop;
end $$;

do $$
declare
  pol record;
begin
  for pol in
    select tablename, policyname
    from pg_policies
    where schemaname = 'public' and cmd <> 'SELECT'
  loop
    execute format('drop policy if exists %I on public.%I', pol.policyname, pol.tablename);
  end loop;
end $$;

alter table public.player_sessions add column if not exists expires_at timestamptz;
update public.player_sessions set expires_at = created_at + interval '4 hours' where expires_at is null;
alter table public.player_sessions alter column expires_at set default (now() + interval '4 hours');
alter table public.player_sessions alter column expires_at set not null;

create or replace function public.issue_player_session(
  p_game_id uuid,
  p_wallet text,
  p_token text,
  p_previous_token text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing text;
  v_expires timestamptz;
begin
  if p_wallet is null or length(p_wallet) < 8 or p_token is null or length(p_token) < 16 then
    raise exception 'invalid player session';
  end if;
  if not exists (
    select 1 from public.players
     where game_id = p_game_id and wallet_address = p_wallet
  ) and not exists (
    select 1 from public.games
     where id = p_game_id and host_wallet = p_wallet
  ) then
    raise exception 'player is not in this game';
  end if;

  select token, expires_at into v_existing, v_expires
    from public.player_sessions
   where game_id = p_game_id and wallet = p_wallet;

  if v_existing is null or v_expires <= now() then
    insert into public.player_sessions (game_id, wallet, token, expires_at)
    values (p_game_id, p_wallet, p_token, now() + interval '4 hours')
    on conflict (game_id, wallet) do update
      set token = excluded.token, created_at = now(), expires_at = excluded.expires_at;
    return;
  end if;

  if v_existing = p_token then
    return;
  end if;

  if p_previous_token is not null and p_previous_token = v_existing then
    update public.player_sessions
       set token = p_token, created_at = now(), expires_at = now() + interval '4 hours'
     where game_id = p_game_id and wallet = p_wallet;
    return;
  end if;

  raise exception 'player session already issued';
end;
$$;

create or replace function public.reset_match(p_game_id uuid, p_caller text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  next_id uuid;
  current_status text;
  host text;
begin
  perform public.mark_game_server();
  select status, host_wallet into current_status, host from public.games where id = p_game_id;
  if current_status is null then raise exception 'game missing'; end if;
  if current_status <> 'gameover' then raise exception 'only a finished game can rematch'; end if;
  if p_caller is not null and p_caller is distinct from host then raise exception 'only the host can rematch'; end if;
  delete from public.player_sessions where game_id = p_game_id;
  next_id := public.begin_match(p_game_id);
  update public.games set status = 'waiting', game_phase = null, current_hot_seat_player = null, player_credits = '{}'::jsonb where id = p_game_id;
  update public.players set is_ready = false where game_id = p_game_id;
  return next_id;
end;
$$;

create or replace function public.start_liar_round(
  p_game_id uuid,
  p_token text,
  p_round integer,
  p_prompt text,
  p_deadline timestamptz,
  p_scores jsonb default null,
  p_ffa_bag text[] default null,
  p_used_prompts text[] default null,
  p_hot_seat_history jsonb default null,
  p_num_questions integer default null,
  p_player_credits jsonb default null,
  p_status text default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet text;
  v_host text;
  v_prev text;
  v_count integer;
  v_liar text;
  g public.games%rowtype;
begin
  select wallet into v_wallet
    from public.player_sessions
   where game_id = p_game_id and token = p_token and expires_at > now();
  select * into g from public.games where id = p_game_id;
  v_host := g.host_wallet;
  if v_wallet is null or v_wallet <> v_host then
    raise exception 'only the host may start a liar round';
  end if;

  select liar_wallet into v_prev
    from public.liar_secrets
   where game_id = p_game_id and round = p_round - 1;

  select count(*) into v_count
    from public.players
   where game_id = p_game_id
     and coalesce(joined_round, 0) <= p_round;

  select wallet_address into v_liar
    from public.players
   where game_id = p_game_id
     and coalesce(joined_round, 0) <= p_round
     and (v_count < 3 or v_prev is null or wallet_address <> v_prev)
   order by random()
   limit 1;

  if v_liar is null then
    select wallet_address into v_liar
      from public.players
     where game_id = p_game_id
     order by random()
     limit 1;
  end if;

  insert into public.liar_secrets (game_id, round, liar_wallet)
  values (p_game_id, p_round, v_liar)
  on conflict (game_id, round) do update set liar_wallet = excluded.liar_wallet;

  delete from public.liar_votes where game_id = p_game_id and round = p_round;

  update public.games
     set status = 'playing',
         current_round = p_round,
         game_phase = 'liar-discuss',
         current_round_mode = 'liar',
         current_question_text = p_prompt,
         storyteller_prompt = p_prompt,
         phase_deadline_at = p_deadline,
         liar_wallet = null,
         liar_votes = '{}'::jsonb,
         scores = g.scores,
         ffa_bag = coalesce(p_ffa_bag, ffa_bag),
         used_liar_prompts = coalesce(p_used_prompts, used_liar_prompts),
         hot_seat_history = coalesce(p_hot_seat_history, hot_seat_history),
         num_questions = coalesce(g.num_questions, p_num_questions),
         player_credits = g.player_credits,
         last_round_deltas = '{}'::jsonb,
         storyteller_choice = null,
         dig_deeper = jsonb_build_object('lifetime', coalesce((dig_deeper->>'lifetime')::int, 0))
   where id = p_game_id;
end;
$$;

do $$
declare
  fn record;
  src text;
begin
  for fn in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosrc ilike '%player_sessions%'
      and p.proname <> 'issue_player_session'
      and p.proname <> 'reset_match'
      and p.proname <> 'start_liar_round'
  loop
    src := pg_get_functiondef(fn.oid);
    src := replace(src, 'token = p_token;', 'token = p_token and expires_at > now();');
    src := replace(src, 'token = p_token and expires_at > now() and expires_at > now();', 'token = p_token and expires_at > now();');
    execute src;
  end loop;
end $$;

revoke all on function public.mark_game_server() from public, anon, authenticated;
revoke all on function public.guard_receipt_signature() from public, anon, authenticated;
revoke all on function public.reject_terminal_vote() from public, anon, authenticated;
revoke all on function public.issue_player_session(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.reset_match(uuid, text) from public, anon, authenticated;
revoke all on function public.start_liar_round(uuid, text, integer, text, timestamptz, jsonb, text[], text[], jsonb, integer, jsonb, text) from public, anon, authenticated;
grant execute on function public.issue_player_session(uuid, text, text, text) to service_role;
grant execute on function public.reset_match(uuid, text) to service_role;
grant execute on function public.start_liar_round(uuid, text, integer, text, timestamptz, jsonb, text[], text[], jsonb, integer, jsonb, text) to service_role;

do $$
declare
  fn record;
begin
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    execute format('alter function %s set search_path = public', fn.sig);
  end loop;
end $$;
