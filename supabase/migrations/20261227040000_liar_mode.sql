-- Liar mode: the secret liar stays off the public games row until reveal.

alter table public.games drop constraint if exists games_question_mode_check;
alter table public.games
  add constraint games_question_mode_check
  check (question_mode in ('classic', 'custom', 'hot-take', 'storyteller', 'liar', 'exposer', 'free-for-all'));

alter table public.games add column if not exists current_round_mode text;
alter table public.games drop constraint if exists games_current_round_mode_check;
alter table public.games
  add constraint games_current_round_mode_check
  check (current_round_mode is null or current_round_mode in ('classic', 'exposer', 'storyteller', 'liar'));

alter table public.games add column if not exists liar_wallet text;
alter table public.games add column if not exists liar_votes jsonb not null default '{}'::jsonb;
alter table public.games add column if not exists used_liar_prompts text[] not null default '{}';

create table if not exists public.liar_secrets (
  game_id     uuid not null references public.games(id) on delete cascade,
  round       integer not null,
  liar_wallet text not null,
  created_at  timestamptz not null default now(),
  primary key (game_id, round)
);

alter table public.liar_secrets enable row level security;
revoke all on table public.liar_secrets from public, anon, authenticated;

create table if not exists public.liar_votes (
  game_id       uuid not null references public.games(id) on delete cascade,
  round         integer not null,
  voter_wallet  text not null,
  target_wallet text not null,
  created_at    timestamptz not null default now(),
  primary key (game_id, round, voter_wallet)
);

alter table public.liar_votes enable row level security;
revoke all on table public.liar_votes from public, anon, authenticated;

create or replace function public.start_liar_round(
  p_game_id uuid,
  p_token text,
  p_round integer,
  p_prompt text,
  p_deadline timestamptz,
  p_scores jsonb default null,
  p_ffa_bag jsonb default null,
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
begin
  select wallet into v_wallet
    from public.player_sessions
   where game_id = p_game_id and token = p_token;
  select host_wallet into v_host from public.games where id = p_game_id;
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
     set status = coalesce(p_status, status),
         current_round = p_round,
         game_phase = 'liar-discuss',
         current_round_mode = 'liar',
         current_question_text = p_prompt,
         storyteller_prompt = p_prompt,
         phase_deadline_at = p_deadline,
         liar_wallet = null,
         liar_votes = '{}'::jsonb,
         scores = coalesce(p_scores, scores),
         ffa_bag = coalesce(p_ffa_bag, ffa_bag),
         used_liar_prompts = coalesce(p_used_prompts, used_liar_prompts),
         hot_seat_history = coalesce(p_hot_seat_history, hot_seat_history),
         num_questions = coalesce(p_num_questions, num_questions),
         player_credits = coalesce(p_player_credits, player_credits),
         last_round_deltas = '{}'::jsonb,
         storyteller_choice = null,
         dig_deeper = jsonb_build_object('lifetime', coalesce((dig_deeper->>'lifetime')::int, 0))
   where id = p_game_id;
end;
$$;

create or replace function public.get_liar_role(
  p_game_id uuid,
  p_token text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet text;
  v_round integer;
  v_liar text;
begin
  if p_token is null or length(p_token) < 16 then
    return null;
  end if;
  select wallet into v_wallet
    from public.player_sessions
   where game_id = p_game_id and token = p_token;
  if v_wallet is null then
    return null;
  end if;
  select current_round into v_round from public.games where id = p_game_id;
  select liar_wallet into v_liar
    from public.liar_secrets
   where game_id = p_game_id and round = v_round;
  if v_liar is null then
    return null;
  end if;
  return jsonb_build_object('isLiar', v_wallet = v_liar);
end;
$$;

create or replace function public.cast_liar_vote(
  p_game_id uuid,
  p_token text,
  p_target text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet text;
  v_round integer;
  v_phase text;
  v_votes jsonb;
begin
  select wallet into v_wallet
    from public.player_sessions
   where game_id = p_game_id and token = p_token;
  if v_wallet is null then
    raise exception 'player session required';
  end if;
  if p_target is null or p_target = v_wallet then
    raise exception 'cannot vote for yourself';
  end if;
  select current_round, game_phase into v_round, v_phase from public.games where id = p_game_id;
  if v_phase <> 'liar-vote' then
    raise exception 'voting is closed';
  end if;
  if not exists (
    select 1 from public.players where game_id = p_game_id and wallet_address = p_target
  ) then
    raise exception 'unknown player';
  end if;
  insert into public.liar_votes (game_id, round, voter_wallet, target_wallet)
  values (p_game_id, v_round, v_wallet, p_target)
  on conflict (game_id, round, voter_wallet) do nothing;

  select coalesce(jsonb_object_agg(voter_wallet, target_wallet), '{}'::jsonb)
    into v_votes
    from public.liar_votes
   where game_id = p_game_id and round = v_round;

  update public.games set liar_votes = v_votes where id = p_game_id;
  return v_votes;
end;
$$;

create or replace function public.reveal_and_score_liar(
  p_game_id uuid,
  p_token text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_wallet text;
  v_game public.games%rowtype;
  v_round integer;
  v_liar text;
  v_scored integer[];
  v_scores jsonb;
  v_deltas jsonb := '{}'::jsonb;
  v_total integer;
  v_multiplier integer;
  v_caught integer := 0;
  v_voters integer := 0;
  v_vote record;
  v_existing jsonb;
  v_delta integer;
  v_liar_delta integer := 0;
begin
  select wallet into v_wallet
    from public.player_sessions
   where game_id = p_game_id and token = p_token;
  if v_wallet is null then
    raise exception 'player session required';
  end if;

  select * into v_game from public.games where id = p_game_id;
  if v_game.id is null then
    raise exception 'game not found';
  end if;

  v_round := coalesce(v_game.current_round, 0);
  v_scored := coalesce(v_game.scored_rounds, '{}');
  v_scores := coalesce(v_game.scores, '{}'::jsonb);

  select liar_wallet into v_liar
    from public.liar_secrets
   where game_id = p_game_id and round = v_round;
  if v_liar is null then
    raise exception 'liar missing';
  end if;

  if v_round = any(v_scored) then
    update public.games
       set game_phase = 'liar-reveal',
           liar_wallet = v_liar
     where id = p_game_id;
    return jsonb_build_object(
      'liar', v_liar,
      'scores', v_scores,
      'deltas', coalesce(v_game.last_round_deltas, '{}'::jsonb),
      'scored_rounds', to_jsonb(v_scored),
      'votes', coalesce(v_game.liar_votes, '{}'::jsonb)
    );
  end if;

  v_total := coalesce(v_game.num_questions, 0);
  if v_total <= 0 then
    select count(*) into v_total from public.players where game_id = p_game_id;
  end if;
  v_multiplier := case when v_total > 0 and v_round = v_total - 1 then 2 else 1 end;

  for v_vote in
    select voter_wallet, target_wallet from public.liar_votes
     where game_id = p_game_id and round = v_round and voter_wallet <> target_wallet
  loop
    v_voters := v_voters + 1;
    v_existing := coalesce(v_scores -> v_vote.voter_wallet, '{"transparent":0,"fake":0,"rounds":0,"points":0}'::jsonb);
    if v_vote.target_wallet = v_liar then
      v_caught := v_caught + 1;
      v_delta := v_multiplier;
    else
      v_delta := 0;
    end if;
    v_scores := jsonb_set(v_scores, array[v_vote.voter_wallet], jsonb_build_object(
      'transparent', coalesce((v_existing->>'transparent')::int, 0),
      'fake', coalesce((v_existing->>'fake')::int, 0),
      'rounds', coalesce((v_existing->>'rounds')::int, 0) + 1,
      'points', coalesce((v_existing->>'points')::int, 0) + v_delta,
      'fakeRounds', coalesce((v_existing->>'fakeRounds')::int, 0),
      'skipped', coalesce((v_existing->>'skipped')::boolean, false)
    ));
    v_deltas := jsonb_set(v_deltas, array[v_vote.voter_wallet], to_jsonb(v_delta));
  end loop;

  if v_caught < (v_voters / 2.0) then
    v_liar_delta := 2 * v_multiplier;
  end if;
  v_existing := coalesce(v_scores -> v_liar, '{"transparent":0,"fake":0,"rounds":0,"points":0}'::jsonb);
  v_scores := jsonb_set(v_scores, array[v_liar], jsonb_build_object(
    'transparent', coalesce((v_existing->>'transparent')::int, 0),
    'fake', coalesce((v_existing->>'fake')::int, 0),
    'rounds', coalesce((v_existing->>'rounds')::int, 0) + 1,
    'points', coalesce((v_existing->>'points')::int, 0) + v_liar_delta,
    'fakeRounds', coalesce((v_existing->>'fakeRounds')::int, 0),
    'skipped', coalesce((v_existing->>'skipped')::boolean, false)
  ));
  v_deltas := jsonb_set(v_deltas, array[v_liar], to_jsonb(coalesce((v_deltas ->> v_liar)::int, 0) + v_liar_delta));

  v_scored := array_append(v_scored, v_round);
  update public.games
     set game_phase = 'liar-reveal',
         liar_wallet = v_liar,
         scores = v_scores,
         last_round_deltas = v_deltas,
         scored_rounds = v_scored,
         phase_deadline_at = now() + interval '12 seconds'
   where id = p_game_id;

  return jsonb_build_object(
    'liar', v_liar,
    'scores', v_scores,
    'deltas', v_deltas,
    'scored_rounds', to_jsonb(v_scored),
    'votes', coalesce(v_game.liar_votes, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.start_liar_round(uuid, text, integer, text, timestamptz, jsonb, jsonb, text[], jsonb, integer, jsonb, text) from public;
revoke all on function public.get_liar_role(uuid, text) from public;
revoke all on function public.cast_liar_vote(uuid, text, text) from public;
revoke all on function public.reveal_and_score_liar(uuid, text) from public;
grant execute on function public.start_liar_round(uuid, text, integer, text, timestamptz, jsonb, jsonb, text[], jsonb, integer, jsonb, text) to anon, authenticated, service_role;
grant execute on function public.get_liar_role(uuid, text) to anon, authenticated, service_role;
grant execute on function public.cast_liar_vote(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.reveal_and_score_liar(uuid, text) to anon, authenticated, service_role;
