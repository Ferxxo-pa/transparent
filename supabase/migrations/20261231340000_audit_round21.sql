-- Round 21: atomic room cap, durable rate limits, and stake debit.

create table if not exists public.action_rate_limits (
  bucket text primary key,
  window_started_at timestamptz not null default now(),
  hits integer not null default 0
);

alter table public.action_rate_limits enable row level security;
revoke all on table public.action_rate_limits from public, anon, authenticated;

create or replace function public.take_rate_limit(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
) returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  current_hits integer;
begin
  if p_bucket is null or length(p_bucket) < 3 or p_limit < 1 or p_window_seconds < 1 then
    raise exception 'invalid rate limit';
  end if;

  insert into public.action_rate_limits (bucket, window_started_at, hits)
  values (p_bucket, now(), 1)
  on conflict (bucket) do update
    set hits = case
          when public.action_rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then 1
          else public.action_rate_limits.hits + 1
        end,
        window_started_at = case
          when public.action_rate_limits.window_started_at <= now() - make_interval(secs => p_window_seconds) then now()
          else public.action_rate_limits.window_started_at
        end
  returning hits into current_hits;

  delete from public.action_rate_limits
   where window_started_at <= now() - make_interval(secs => p_window_seconds * 2);

  return current_hits <= p_limit;
end;
$$;

create or replace function public.create_waiting_game(p_host text, p_game jsonb)
returns public.games
language plpgsql
security definer
set search_path = public
as $$
declare
  waiting_count integer;
  created public.games;
begin
  if p_host is null or length(p_host) < 8 then
    raise exception 'host wallet required';
  end if;
  perform pg_advisory_xact_lock(hashtext('waiting-room:' || p_host));
  select count(*) into waiting_count
    from public.games
   where host_wallet = p_host and status = 'waiting';
  if waiting_count >= 3 then
    raise exception 'too many waiting rooms';
  end if;

  insert into public.games (
    room_code, room_name, host_wallet, buy_in_lamports, status, question_mode,
    custom_questions, payout_mode, num_questions, game_pda, spice, classic_sub_mode,
    host_plays, rounds_mode
  ) values (
    p_game->>'room_code',
    coalesce(p_game->>'room_name', 'Game Room'),
    p_host,
    coalesce((p_game->>'buy_in_lamports')::bigint, 0),
    'waiting',
    coalesce(p_game->>'question_mode', 'classic'),
    case when p_game ? 'custom_questions' then array(select jsonb_array_elements_text(p_game->'custom_questions')) else null end,
    p_game->>'payout_mode',
    case when p_game ? 'num_questions' then (p_game->>'num_questions')::integer else null end,
    p_game->>'game_pda',
    coalesce(p_game->>'spice', 'mild'),
    p_game->>'classic_sub_mode',
    coalesce((p_game->>'host_plays')::boolean, true),
    p_game->>'rounds_mode'
  )
  returning * into created;
  return created;
end;
$$;

create or replace function public.cast_stake_vote_server(
  p_game_id uuid,
  p_wallet text,
  p_vote text,
  p_stake integer
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  g public.games%rowtype;
  credits jsonb;
  available integer;
begin
  if p_vote not in ('transparent', 'fake') then
    raise exception 'invalid vote';
  end if;
  if p_stake is null or p_stake < 0 or p_stake > 100 then
    raise exception 'invalid stake';
  end if;

  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.status not in ('playing', 'voting') then raise exception 'voting is closed'; end if;
  if coalesce(g.game_phase, '') not in ('storyteller-voting', 'voting-honesty', 'voting') then
    raise exception 'stake vote is closed';
  end if;
  if not exists (
    select 1 from public.players where game_id = p_game_id and wallet_address = p_wallet
  ) and g.host_wallet is distinct from p_wallet then
    raise exception 'not a player in this game';
  end if;

  credits := coalesce(g.player_credits, '{}'::jsonb);
  available := coalesce((credits->>p_wallet)::integer, 100);
  if p_stake > available then
    raise exception 'stake exceeds credits';
  end if;
  if p_stake > 0 then
    credits := jsonb_set(credits, array[p_wallet], to_jsonb(available - p_stake));
  end if;

  update public.games
     set stake_votes = coalesce(stake_votes, '{}'::jsonb) || jsonb_build_object(p_wallet, jsonb_build_object('vote', p_vote, 'stake', p_stake)),
         player_credits = credits
   where id = p_game_id;

  return jsonb_build_object('player_credits', credits);
end;
$$;

revoke all on function public.take_rate_limit(text, integer, integer) from public, anon, authenticated;
revoke all on function public.create_waiting_game(text, jsonb) from public, anon, authenticated;
revoke all on function public.cast_stake_vote_server(uuid, text, text, integer) from public, anon, authenticated;
grant execute on function public.take_rate_limit(text, integer, integer) to service_role;
grant execute on function public.create_waiting_game(text, jsonb) to service_role;
grant execute on function public.cast_stake_vote_server(uuid, text, text, integer) to service_role;
