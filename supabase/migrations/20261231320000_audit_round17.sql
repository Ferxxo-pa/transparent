-- Audit round 17. Game RPCs are service-role only. The browser uses game-action.

drop function if exists public.increment_question_votes(uuid);
drop function if exists public.start_table(uuid, text, integer);
drop function if exists public.reset_match(uuid);

create or replace function public.start_table(
  p_game_id uuid, p_hot_seat text, p_rounds integer, p_caller text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  mid uuid;
  host text;
  current_status text;
begin
  perform public.mark_game_server();
  select host_wallet, status into host, current_status from public.games where id = p_game_id;
  if host is null then raise exception 'game missing'; end if;
  if current_status is distinct from 'waiting' then raise exception 'table is not waiting'; end if;
  if p_caller is not null and p_caller is distinct from host then raise exception 'only the host can start'; end if;
  if p_hot_seat is distinct from host and not exists (
    select 1 from public.players where game_id = p_game_id and wallet_address = p_hot_seat
  ) then
    raise exception 'hot seat is not seated at this table';
  end if;
  mid := public.begin_match(p_game_id);
  update public.games
    set status = 'playing',
        current_round = 0,
        current_hot_seat_player = coalesce(current_hot_seat_player, p_hot_seat),
        num_questions = coalesce(num_questions, p_rounds),
        host_seen_at = now()
    where id = p_game_id;
  return mid;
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
  next_id := public.begin_match(p_game_id);
  update public.games set status = 'waiting', game_phase = null, current_hot_seat_player = null, player_credits = '{}'::jsonb where id = p_game_id;
  update public.players set is_ready = false where game_id = p_game_id;
  return next_id;
end;
$$;

create or replace function public.initialize_next_round(
  p_game_id uuid, p_match_id uuid, p_from_round integer, p_next_hot_seat text, p_start boolean default false
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  g public.games%rowtype;
  mode text;
  room_mode text;
  bag text[];
  next_round integer;
  prompt text;
  used text[];
  used_idx integer[];
  qidx integer;
  liar text;
  prev_liar text;
  deadline timestamptz;
  phase text;
  history jsonb;
  spicy boolean;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.match_id is distinct from p_match_id then raise exception 'stale match'; end if;
  if g.status is distinct from 'playing' then raise exception 'game is not playing'; end if;
  if p_next_hot_seat is distinct from g.host_wallet and not exists (
    select 1 from public.players where game_id = p_game_id and wallet_address = p_next_hot_seat
  ) then
    raise exception 'hot seat is not seated at this table';
  end if;
  if not p_start and g.current_round is distinct from p_from_round then raise exception 'stale round'; end if;
  next_round := case when p_start then 0 else p_from_round + 1 end;
  spicy := coalesce(g.spice, 'mild') = 'spicy';
  bag := coalesce(g.ffa_bag, '{}');
  room_mode := public.canonical_question_mode(g.question_mode);
  if room_mode is distinct from g.question_mode then
    update public.games set question_mode = room_mode where id = p_game_id;
  end if;
  if room_mode = 'free-for-all' then
    if coalesce(array_length(bag, 1), 0) = 0 then
      select array_agg(item order by random()) into bag from unnest(array['classic','exposer','storyteller','liar']) item;
    end if;
    mode := bag[1];
    bag := bag[2:];
  else
    mode := room_mode;
  end if;
  history := coalesce(g.hot_seat_history, '{}'::jsonb) || jsonb_build_object(next_round::text, p_next_hot_seat);
  used_idx := coalesce(g.used_question_indices, '{}');
  qidx := g.current_question_index;
  if mode = 'liar' then
    used := coalesce(g.used_liar_prompts, '{}');
    select body into prompt from public.mode_prompts
      where mode_prompts.mode = 'liar' and (spicy or mode_prompts.mild) and not (body = any(used))
      order by random() limit 1;
    if prompt is null then
      select body into prompt from public.mode_prompts where mode_prompts.mode = 'liar' and (spicy or mode_prompts.mild) order by random() limit 1;
    end if;
    select liar_wallet into prev_liar from public.liar_secrets where game_id = p_game_id and round = next_round - 1;
    select wallet_address into liar from public.players
      where game_id = p_game_id and (prev_liar is null or wallet_address <> prev_liar)
      order by random() limit 1;
    if liar is null then
      select wallet_address into liar from public.players where game_id = p_game_id order by random() limit 1;
    end if;
    if liar is null then raise exception 'no players'; end if;
    insert into public.liar_secrets (game_id, round, liar_wallet)
    values (p_game_id, next_round, liar)
    on conflict (game_id, round) do update set liar_wallet = excluded.liar_wallet;
    delete from public.liar_votes where game_id = p_game_id and round = next_round;
    phase := 'liar-discuss';
    deadline := now() + interval '60 seconds';
    used := array_append(used, prompt);
  elsif mode = 'storyteller' then
    used := coalesce(g.used_storyteller_prompts, '{}');
    select body into prompt from public.mode_prompts
      where mode_prompts.mode = 'storyteller' and (spicy or mode_prompts.mild) and not (body = any(used))
      order by random() limit 1;
    if prompt is null then
      select body into prompt from public.mode_prompts where mode_prompts.mode = 'storyteller' and (spicy or mode_prompts.mild) order by random() limit 1;
    end if;
    phase := 'storyteller-prep';
    deadline := now() + interval '20 seconds';
    used := array_append(used, prompt);
  elsif mode = 'exposer' then
    prompt := '';
    phase := 'submitting-questions';
    deadline := now() + interval '45 seconds';
  else
    select idx, body into qidx, prompt from public.classic_questions
      where (spicy or mild) and not (idx = any(used_idx))
      order by random() limit 1;
    if prompt is null then
      select idx, body into qidx, prompt from public.classic_questions where spicy or mild order by random() limit 1;
    end if;
    used_idx := array_append(used_idx, qidx);
    phase := 'answering';
    deadline := null;
    mode := 'classic';
  end if;
  update public.games set
    status = case when p_start then 'playing' else status end,
    current_round = next_round,
    current_hot_seat_player = p_next_hot_seat,
    game_phase = phase,
    current_round_mode = mode,
    current_question_index = case when mode = 'classic' then qidx else current_question_index end,
    current_question_text = prompt,
    used_question_indices = case when mode = 'classic' then used_idx else used_question_indices end,
    storyteller_prompt = case when mode in ('liar', 'storyteller') then prompt else null end,
    storyteller_choice = null,
    phase_deadline_at = deadline,
    ffa_bag = bag,
    hot_seat_history = history,
    used_liar_prompts = case when mode = 'liar' then used else used_liar_prompts end,
    used_storyteller_prompts = case when mode = 'storyteller' then used else used_storyteller_prompts end,
    liar_wallet = null,
    liar_votes = '{}'::jsonb,
    pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb,
    winning_question_author = null,
    last_round_deltas = '{}'::jsonb,
    dig_deeper = jsonb_build_object('lifetime', coalesce((dig_deeper->>'lifetime')::int, 0))
  where id = p_game_id;
  select * into g from public.games where id = p_game_id;
  return jsonb_build_object(
    'current_round', g.current_round,
    'current_hot_seat_player', g.current_hot_seat_player,
    'game_phase', g.game_phase,
    'current_round_mode', g.current_round_mode,
    'current_question_index', g.current_question_index,
    'current_question_text', g.current_question_text,
    'phase_deadline_at', g.phase_deadline_at,
    'ffa_bag', to_jsonb(g.ffa_bag),
    'pot_raise', g.pot_raise,
    'player_credits', g.player_credits,
    'status', g.status
  );
end;
$$;

create or replace function public.pass_and_advance(
  p_game_id uuid, p_wallet text, p_match_id uuid, p_round integer, p_next_hot_seat text,
  p_total_rounds integer, p_question_index integer, p_question_text text, p_round_mode text
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  g public.games%rowtype;
  prior jsonb;
  paid jsonb;
  started jsonb;
  saved jsonb;
  total integer;
  seated integer;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  select pass_results.result into prior from public.pass_results where pass_results.match_id = p_match_id and pass_results.round = p_round;
  if prior is not null then return prior || jsonb_build_object('replay', true); end if;
  if g.status in ('gameover', 'cancelled') then raise exception 'game is over'; end if;
  select count(*) into seated from public.players where game_id = p_game_id;
  total := case
    when coalesce(g.num_questions, 0) = -2 then greatest(seated, 1) * 2
    when coalesce(g.num_questions, 0) > 0 then g.num_questions
    else greatest(seated, 1)
  end;
  paid := public.pass_question(p_game_id, p_wallet, p_match_id, p_round);
  if p_round + 1 >= total then
    update public.games set status = 'gameover', pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"closed"}'::jsonb
      where id = p_game_id and match_id = p_match_id;
    select * into g from public.games where id = p_game_id;
    saved := jsonb_build_object(
      'player_credits', g.player_credits, 'pot_raise', g.pot_raise, 'advanced', true, 'replay', false,
      'status', g.status, 'current_round', g.current_round
    );
  else
    started := public.initialize_next_round(p_game_id, p_match_id, p_round, p_next_hot_seat, false);
    select * into g from public.games where id = p_game_id;
    saved := started || jsonb_build_object(
      'player_credits', g.player_credits,
      'pot_raise', g.pot_raise,
      'advanced', true,
      'replay', false,
      'status', g.status
    );
  end if;
  insert into public.pass_results (match_id, round, result) values (p_match_id, p_round, saved);
  return saved;
end;
$$;

create or replace function public.put_storyteller_secret(
  p_game_id uuid, p_round integer, p_choice text, p_wallet text
) returns void language plpgsql security definer set search_path = public as $$
declare
  g public.games%rowtype;
begin
  if p_choice not in ('truth', 'fake') then raise exception 'invalid storyteller choice'; end if;
  select * into g from public.games where id = p_game_id;
  if g.id is null then raise exception 'game missing'; end if;
  if g.status is distinct from 'playing' or g.game_phase is distinct from 'storyteller-prep' then
    raise exception 'storyteller choice is closed';
  end if;
  if g.current_round is distinct from p_round then raise exception 'choice is for another round'; end if;
  if g.current_hot_seat_player is distinct from p_wallet then
    raise exception 'only the hot-seat player may set the storyteller choice';
  end if;
  insert into public.storyteller_secrets (game_id, round, choice, hot_seat_wallet)
  values (p_game_id, p_round, p_choice, p_wallet)
  on conflict (game_id, round)
  do update set choice = excluded.choice, hot_seat_wallet = excluded.hot_seat_wallet;
end;
$$;

create table if not exists public.question_highlights (
  game_id uuid not null,
  round integer not null,
  wallet text not null,
  question_id uuid not null,
  primary key (game_id, round, wallet)
);
alter table public.question_highlights enable row level security;
revoke all on table public.question_highlights from public, anon, authenticated;
grant select, insert, update, delete on table public.question_highlights to service_role;

create or replace function public.highlight_question(p_game_id uuid, p_token text, p_question_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_wallet text;
  g public.games%rowtype;
begin
  select wallet into v_wallet from public.player_sessions where game_id = p_game_id and token = p_token;
  if v_wallet is null then raise exception 'player session required'; end if;
  select * into g from public.games where id = p_game_id;
  if g.status is distinct from 'playing' or g.game_phase is distinct from 'voting-question' then
    raise exception 'question voting is closed';
  end if;
  if not exists (
    select 1 from public.question_votes
     where game_id = p_game_id and round = g.current_round and voter_wallet = v_wallet and question_id = p_question_id
  ) then
    raise exception 'highlight requires your vote';
  end if;
  insert into public.question_highlights (game_id, round, wallet, question_id)
  values (p_game_id, g.current_round, v_wallet, p_question_id);
  update public.question_submissions set votes = votes + 1 where id = p_question_id and game_id = p_game_id;
exception
  when unique_violation then
    raise exception 'already highlighted this round';
end;
$$;

-- Reveal scoring stays in the previous function bodies. The public names add host and phase checks.

CREATE OR REPLACE FUNCTION public.reveal_and_score_liar_round17(p_game_id uuid, p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  perform public.mark_game_server();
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
    perform public.mark_game_server();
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
$function$;

CREATE OR REPLACE FUNCTION public.reveal_and_score_storyteller_round17(p_game_id uuid, p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  perform public.mark_game_server();
  if p_token is null or length(p_token) < 16 then raise exception 'player session required'; end if;
  select wallet into v_wallet from public.player_sessions where game_id = p_game_id and token = p_token;
  if v_wallet is null then raise exception 'player session required'; end if;
  select * into v_game from public.games where id = p_game_id;
  if v_game.id is null then raise exception 'game not found'; end if;
  if v_wallet <> v_game.host_wallet and not exists (
    select 1 from public.players where game_id = p_game_id and wallet_address = v_wallet
  ) then raise exception 'not a player in this game'; end if;
  v_round := coalesce(v_game.current_round, 0);
  v_hot := v_game.current_hot_seat_player;
  v_scored := coalesce(v_game.scored_rounds, '{}');
  v_scores := coalesce(v_game.scores, '{}'::jsonb);
  select choice into v_choice from public.storyteller_secrets where game_id = p_game_id and round = v_round;
  if v_choice is null then raise exception 'storyteller choice missing'; end if;
  if v_round = any(v_scored) then
    update public.games set game_phase = 'storyteller-reveal', storyteller_choice = v_choice where id = p_game_id;
    return jsonb_build_object('choice', v_choice, 'scores', v_scores, 'deltas', coalesce(v_game.last_round_deltas, '{}'::jsonb), 'scored_rounds', to_jsonb(v_scored));
  end if;
  v_total := coalesce(v_game.num_questions, 0);
  if v_total <= 0 then select count(*) into v_total from public.players where game_id = p_game_id; end if;
  v_multiplier := case when v_total > 0 and v_round = v_total - 1 then 2 else 1 end;
  v_correct := case when v_choice = 'truth' then 'transparent' else 'fake' end;
  for v_vote in
    select voter_wallet, vote from public.votes
     where game_id = p_game_id and round = v_round and match_id = v_game.match_id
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
    if v_vote.vote = 'transparent' then v_believed := v_believed + 1; end if;
    v_deltas := jsonb_set(v_deltas, array[v_vote.voter_wallet], to_jsonb(v_delta));
  end loop;
  if v_hot is not null then
    v_existing := coalesce(v_scores -> v_hot, '{"transparent":0,"fake":0,"rounds":0,"points":0}'::jsonb);
    if v_choice = 'fake' then v_teller_delta := v_fooled * v_multiplier;
    elsif v_believed > v_vote_count / 2.0 then v_teller_delta := v_multiplier;
    else v_teller_delta := 0;
    end if;
    v_scores := jsonb_set(v_scores, array[v_hot], jsonb_build_object(
      'transparent', coalesce((v_existing->>'transparent')::int, 0) + case when v_choice = 'truth' and v_believed > v_vote_count / 2.0 then 1 else 0 end,
      'fake', coalesce((v_existing->>'fake')::int, 0) + case when v_choice = 'fake' and v_fooled > 0 then 1 else 0 end,
      'rounds', coalesce((v_existing->>'rounds')::int, 0) + 1,
      'points', coalesce((v_existing->>'points')::int, 0) + v_teller_delta,
      'fakeRounds', coalesce((v_existing->>'fakeRounds')::int, 0) + case when v_choice = 'fake' and v_fooled = 0 then 1 else 0 end,
      'skipped', coalesce((v_existing->>'skipped')::boolean, false)
    ));
    v_deltas := jsonb_set(v_deltas, array[v_hot], to_jsonb(coalesce((v_deltas ->> v_hot)::int, 0) + v_teller_delta));
  end if;
  v_scored := array_append(v_scored, v_round);
  update public.games
     set game_phase = 'storyteller-reveal', storyteller_choice = v_choice, scores = v_scores,
         last_round_deltas = v_deltas, scored_rounds = v_scored, phase_deadline_at = now() + interval '12 seconds'
   where id = p_game_id;
  return jsonb_build_object('choice', v_choice, 'scores', v_scores, 'deltas', v_deltas, 'scored_rounds', to_jsonb(v_scored));
end;
$function$;


create or replace function public.reveal_and_score_liar(p_game_id uuid, p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_wallet text;
  v_game public.games%rowtype;
begin
  select wallet into v_wallet from public.player_sessions where game_id = p_game_id and token = p_token;
  if v_wallet is null then raise exception 'player session required'; end if;
  select * into v_game from public.games where id = p_game_id;
  if v_game.id is null then raise exception 'game not found'; end if;
  if v_wallet is distinct from v_game.host_wallet then raise exception 'only the host can reveal'; end if;
  if v_game.status is distinct from 'playing' or v_game.game_phase not in ('liar-vote', 'liar-reveal') then
    raise exception 'liar reveal is closed';
  end if;
  return public.reveal_and_score_liar_round17(p_game_id, p_token);
end;
$$;

create or replace function public.reveal_and_score_storyteller(p_game_id uuid, p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_wallet text;
  v_game public.games%rowtype;
begin
  select wallet into v_wallet from public.player_sessions where game_id = p_game_id and token = p_token;
  if v_wallet is null then raise exception 'player session required'; end if;
  select * into v_game from public.games where id = p_game_id;
  if v_game.id is null then raise exception 'game not found'; end if;
  if v_wallet is distinct from v_game.host_wallet then raise exception 'only the host can reveal'; end if;
  if v_game.status is distinct from 'playing' or v_game.game_phase not in ('storyteller-voting', 'storyteller-reveal') then
    raise exception 'storyteller reveal is closed';
  end if;
  return public.reveal_and_score_storyteller_round17(p_game_id, p_token);
end;
$$;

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

revoke all on function public.issue_player_session(uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.start_table(uuid, text, integer, text) from public, anon, authenticated;
revoke all on function public.reset_match(uuid, text) from public, anon, authenticated;
revoke all on function public.initialize_next_round(uuid, uuid, integer, text, boolean) from public, anon, authenticated;
revoke all on function public.pass_and_advance(uuid, text, uuid, integer, text, integer, integer, text, text) from public, anon, authenticated;
revoke all on function public.offer_pot(uuid, text, integer, uuid, integer) from public, anon, authenticated;
revoke all on function public.collect_offer(uuid, text, uuid, integer) from public, anon, authenticated;
revoke all on function public.cast_question_vote(uuid, integer, text, uuid) from public, anon, authenticated;
revoke all on function public.put_storyteller_secret(uuid, integer, text, text) from public, anon, authenticated;
revoke all on function public.get_storyteller_choice(uuid, text, text) from public, anon, authenticated;
revoke all on function public.get_liar_role(uuid, text) from public, anon, authenticated;
revoke all on function public.start_liar_round(uuid, text, integer, text, timestamptz, jsonb, text[], text[], jsonb, integer, jsonb, text) from public, anon, authenticated;
revoke all on function public.cast_liar_vote(uuid, text, text) from public, anon, authenticated;
revoke all on function public.reveal_and_score_liar(uuid, text) from public, anon, authenticated;
revoke all on function public.reveal_and_score_storyteller(uuid, text) from public, anon, authenticated;
revoke all on function public.request_card_join(uuid, text, text) from public, anon, authenticated;
revoke all on function public.highlight_question(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.reveal_and_score_liar_round17(uuid, text) from public, anon, authenticated;
revoke all on function public.reveal_and_score_storyteller_round17(uuid, text) from public, anon, authenticated;

grant execute on function public.issue_player_session(uuid, text, text, text) to service_role;
grant execute on function public.start_table(uuid, text, integer, text) to service_role;
grant execute on function public.reset_match(uuid, text) to service_role;
grant execute on function public.initialize_next_round(uuid, uuid, integer, text, boolean) to service_role;
grant execute on function public.pass_and_advance(uuid, text, uuid, integer, text, integer, integer, text, text) to service_role;
grant execute on function public.offer_pot(uuid, text, integer, uuid, integer) to service_role;
grant execute on function public.collect_offer(uuid, text, uuid, integer) to service_role;
grant execute on function public.cast_question_vote(uuid, integer, text, uuid) to service_role;
grant execute on function public.put_storyteller_secret(uuid, integer, text, text) to service_role;
grant execute on function public.get_storyteller_choice(uuid, text, text) to service_role;
grant execute on function public.get_liar_role(uuid, text) to service_role;
grant execute on function public.start_liar_round(uuid, text, integer, text, timestamptz, jsonb, text[], text[], jsonb, integer, jsonb, text) to service_role;
grant execute on function public.cast_liar_vote(uuid, text, text) to service_role;
grant execute on function public.reveal_and_score_liar(uuid, text) to service_role;
grant execute on function public.reveal_and_score_storyteller(uuid, text) to service_role;
grant execute on function public.request_card_join(uuid, text, text) to service_role;
grant execute on function public.highlight_question(uuid, text, uuid) to service_role;
