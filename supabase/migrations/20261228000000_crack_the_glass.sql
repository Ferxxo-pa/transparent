-- Clear the per-round crack when a new liar round starts, keeping the table's lifetime count.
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
