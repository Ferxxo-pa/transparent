-- Round-once scoring, server-side storyteller reveal, and session overwrite protection.
-- Safe to re-run.

alter table public.games add column if not exists scored_rounds integer[] not null default '{}';
alter table public.players add column if not exists joined_round integer not null default 0;

drop function if exists public.issue_player_session(uuid, text, text);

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

  select token into v_existing
    from public.player_sessions
   where game_id = p_game_id and wallet = p_wallet;

  if v_existing is null then
    insert into public.player_sessions (game_id, wallet, token)
    values (p_game_id, p_wallet, p_token);
    return;
  end if;

  if v_existing = p_token then
    return;
  end if;

  if p_previous_token is not null and p_previous_token = v_existing then
    update public.player_sessions
       set token = p_token, created_at = now()
     where game_id = p_game_id and wallet = p_wallet;
    return;
  end if;

  raise exception 'player session already issued';
end;
$$;

create or replace function public.reveal_and_score_storyteller(
  p_game_id uuid,
  p_token text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game public.games%rowtype;
  v_wallet text;
  v_choice text;
  v_round integer;
  v_hot text;
  v_multiplier integer;
  v_total integer;
  v_scores jsonb;
  v_deltas jsonb := '{}'::jsonb;
  v_scored integer[];
  v_vote record;
  v_correct text;
  v_fooled integer := 0;
  v_believed integer := 0;
  v_vote_count integer := 0;
  v_existing jsonb;
  v_delta integer;
  v_teller_delta integer;
begin
  if p_token is null or length(p_token) < 16 then
    raise exception 'player session required';
  end if;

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
  if v_wallet <> v_game.host_wallet and not exists (
    select 1 from public.players where game_id = p_game_id and wallet_address = v_wallet
  ) then
    raise exception 'not a player in this game';
  end if;

  v_round := coalesce(v_game.current_round, 0);
  v_hot := v_game.current_hot_seat_player;
  v_scored := coalesce(v_game.scored_rounds, '{}');
  v_scores := coalesce(v_game.scores, '{}'::jsonb);

  select choice into v_choice
    from public.storyteller_secrets
   where game_id = p_game_id and round = v_round;

  if v_choice is null then
    raise exception 'storyteller choice missing';
  end if;

  if v_round = any(v_scored) then
    update public.games
       set game_phase = 'storyteller-reveal',
           storyteller_choice = v_choice
     where id = p_game_id;
    return jsonb_build_object(
      'choice', v_choice,
      'scores', v_scores,
      'deltas', coalesce(v_game.last_round_deltas, '{}'::jsonb),
      'scored_rounds', to_jsonb(v_scored)
    );
  end if;

  v_total := coalesce(v_game.num_questions, 0);
  if v_total <= 0 then
    select count(*) into v_total from public.players where game_id = p_game_id;
  end if;
  v_multiplier := case when v_total > 0 and v_round = v_total - 1 then 2 else 1 end;
  v_correct := case when v_choice = 'truth' then 'transparent' else 'fake' end;

  for v_vote in
    select voter_wallet, vote from public.votes
     where game_id = p_game_id and round = v_round
  loop
    v_vote_count := v_vote_count + 1;
    v_existing := coalesce(v_scores -> v_vote.voter_wallet, '{"transparent":0,"fake":0,"rounds":0,"points":0}'::jsonb);
    if v_vote.vote = v_correct then
      v_delta := v_multiplier;
      v_scores := jsonb_set(v_scores, array[v_vote.voter_wallet], jsonb_build_object(
        'transparent', coalesce((v_existing->>'transparent')::int, 0) + 1,
        'fake', coalesce((v_existing->>'fake')::int, 0),
        'rounds', coalesce((v_existing->>'rounds')::int, 0) + 1,
        'points', coalesce((v_existing->>'points')::int, 0) + v_delta,
        'fakeRounds', coalesce((v_existing->>'fakeRounds')::int, 0),
        'skipped', coalesce((v_existing->>'skipped')::boolean, false)
      ));
    else
      v_delta := 0;
      v_fooled := v_fooled + 1;
      v_scores := jsonb_set(v_scores, array[v_vote.voter_wallet], jsonb_build_object(
        'transparent', coalesce((v_existing->>'transparent')::int, 0),
        'fake', coalesce((v_existing->>'fake')::int, 0) + 1,
        'rounds', coalesce((v_existing->>'rounds')::int, 0) + 1,
        'points', coalesce((v_existing->>'points')::int, 0),
        'fakeRounds', coalesce((v_existing->>'fakeRounds')::int, 0),
        'skipped', coalesce((v_existing->>'skipped')::boolean, false)
      ));
    end if;
    if v_vote.vote = 'transparent' then
      v_believed := v_believed + 1;
    end if;
    v_deltas := jsonb_set(v_deltas, array[v_vote.voter_wallet], to_jsonb(v_delta));
  end loop;

  if v_hot is not null then
    v_existing := coalesce(v_scores -> v_hot, '{"transparent":0,"fake":0,"rounds":0,"points":0}'::jsonb);
    if v_choice = 'fake' then
      v_teller_delta := v_fooled * v_multiplier;
    elsif v_believed > v_vote_count / 2.0 then
      v_teller_delta := v_multiplier;
    else
      v_teller_delta := 0;
    end if;
    v_scores := jsonb_set(v_scores, array[v_hot], jsonb_build_object(
      'transparent', coalesce((v_existing->>'transparent')::int, 0) + case when v_choice = 'truth' and v_believed > v_vote_count / 2.0 then 1 else 0 end,
      'fake', coalesce((v_existing->>'fake')::int, 0) + case when v_choice = 'fake' and v_fooled > 0 then 1 else 0 end,
      'rounds', coalesce((v_existing->>'rounds')::int, 0) + 1,
      'points', coalesce((v_existing->>'points')::int, 0) + v_teller_delta,
      'fakeRounds', coalesce((v_existing->>'fakeRounds')::int, 0) + case when v_choice = 'fake' and v_fooled = 0 then 1 else 0 end,
      'skipped', coalesce((v_existing->>'skipped')::boolean, false)
    ));
    v_deltas := jsonb_set(
      v_deltas,
      array[v_hot],
      to_jsonb(coalesce((v_deltas ->> v_hot)::int, 0) + v_teller_delta)
    );
  end if;

  v_scored := array_append(v_scored, v_round);

  update public.games
     set game_phase = 'storyteller-reveal',
         storyteller_choice = v_choice,
         scores = v_scores,
         last_round_deltas = v_deltas,
         scored_rounds = v_scored,
         phase_deadline_at = now() + interval '12 seconds'
   where id = p_game_id;

  return jsonb_build_object(
    'choice', v_choice,
    'scores', v_scores,
    'deltas', v_deltas,
    'scored_rounds', to_jsonb(v_scored)
  );
end;
$$;

revoke all on function public.issue_player_session(uuid, text, text) from public;
revoke all on function public.issue_player_session(uuid, text, text, text) from public;
revoke all on function public.reveal_and_score_storyteller(uuid, text) from public;
grant execute on function public.issue_player_session(uuid, text, text, text) to anon, authenticated, service_role;
grant execute on function public.reveal_and_score_storyteller(uuid, text) to anon, authenticated, service_role;
