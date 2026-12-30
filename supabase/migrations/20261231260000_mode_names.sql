-- Canonical mode names for browser-created rooms.
-- Legacy aliases hot-take and custom become exposer and free-for-all.

update public.games set question_mode = 'exposer' where question_mode = 'hot-take';
update public.games set question_mode = 'free-for-all' where question_mode = 'custom';

create or replace function public.canonical_question_mode(p_mode text)
returns text language sql immutable as $$
  select case p_mode
    when 'hot-take' then 'exposer'
    when 'custom' then 'free-for-all'
    else coalesce(p_mode, 'classic')
  end;
$$;

create or replace function public.initialize_next_round(
  p_game_id uuid, p_match_id uuid, p_from_round integer, p_next_hot_seat text, p_start boolean default false
) returns jsonb language plpgsql security definer as $$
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
  if g.status in ('gameover', 'cancelled') then raise exception 'game is over'; end if;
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

grant execute on function public.canonical_question_mode(text) to anon, authenticated, service_role;
grant execute on function public.initialize_next_round(uuid, uuid, integer, text, boolean) to anon, authenticated, service_role;
