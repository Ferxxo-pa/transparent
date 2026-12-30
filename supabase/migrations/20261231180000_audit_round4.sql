-- Audit round 4. Devnet only.

drop function if exists public.start_liar_round(uuid, text, integer, text, timestamptz, jsonb, jsonb, text[], jsonb, integer, jsonb, text);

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
begin
  perform public.mark_game_server();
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
  perform public.mark_game_server();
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
     where game_id = p_game_id and round = v_round and (match_id is null or match_id = v_game.match_id)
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

grant execute on function public.start_liar_round(uuid, text, integer, text, timestamptz, jsonb, text[], text[], jsonb, integer, jsonb, text) to anon, authenticated, service_role;

alter table public.powerup_draws add column if not exists lease_owner text;
alter table public.question_votes add column if not exists match_id uuid;
alter table public.question_votes drop constraint if exists question_votes_game_id_round_voter_wallet_key;
create unique index if not exists question_votes_match_round_voter_idx on public.question_votes (match_id, round, voter_wallet);
alter table public.tap_reservations add column if not exists wallet text;
alter table public.powerup_receipts add column if not exists pending_sig text;

drop function if exists public.claim_draw(uuid, uuid, text, text, text);
create or replace function public.claim_draw(p_match_id uuid, p_game_id uuid, p_card_id text, p_seed text, p_recipient text, p_owner text)
returns public.powerup_draws language plpgsql security definer as $$
declare
  row public.powerup_draws%rowtype;
begin
  insert into public.powerup_draws (game_id, match_id, card_id, seed, recipient, transfer_status, counts_applied, lease_until, lease_owner)
  values (p_game_id, p_match_id, p_card_id, p_seed, p_recipient, 'drawn', false, now() + interval '30 seconds', p_owner)
  on conflict (match_id, card_id) do nothing;
  select * into row from public.powerup_draws where match_id = p_match_id and card_id = p_card_id for update;
  if row.transfer_status = 'transferred' then
    return row;
  end if;
  if row.lease_owner is null or row.lease_until is null or row.lease_until < now() or row.lease_owner = p_owner then
    update public.powerup_draws
      set lease_owner = p_owner, lease_until = now() + interval '30 seconds'
      where match_id = p_match_id and card_id = p_card_id
      returning * into row;
  end if;
  return row;
end;
$$;

create or replace function public.finalize_transfer(p_match_id uuid, p_card_id text, p_recipient text, p_sig text)
returns void language plpgsql security definer as $$
declare
  row public.powerup_draws%rowtype;
  card public.powerup_cards%rowtype;
begin
  select * into row from public.powerup_draws where match_id = p_match_id and card_id = p_card_id for update;
  if not found then raise exception 'draw missing'; end if;
  if row.counts_applied then return; end if;
  select * into card from public.powerup_cards where id = p_card_id for update;
  update public.powerup_cards
    set owner_wallet = p_recipient,
        games_played = coalesce(games_played, 0) + 1,
        tables_played = coalesce(tables_played, 0) + 1,
        uses = coalesce(uses, 0) + 1,
        chain_status = case when mint_address is null then chain_status else 'transferred' end
    where id = p_card_id;
  insert into public.powerup_history (card_id, asset_address, game_id, from_wallet, to_wallet, tx_sig, event)
  values (p_card_id, card.mint_address, row.game_id, card.owner_wallet, p_recipient, p_sig, 'transfer');
  update public.powerup_draws
    set transfer_status = 'transferred', counts_applied = true, transfer_sig = p_sig
    where match_id = p_match_id and card_id = p_card_id;
end;
$$;

create or replace function public.recover_abandoned_matches()
returns integer language plpgsql security definer as $$
declare
  n integer := 0;
  g record;
begin
  perform public.mark_game_server();
  for g in
    select id, match_id from public.games
    where status = 'playing' and (host_seen_at is null or host_seen_at < now() - interval '90 seconds')
  loop
    update public.games set status = 'gameover' where id = g.id and match_id = g.match_id and status = 'playing';
    n := n + 1;
  end loop;
  return n;
end;
$$;

do $$
begin
  create extension if not exists pg_cron;
  create extension if not exists pg_net;
  perform cron.schedule('recover-abandoned-matches', '* * * * *', 'select public.recover_abandoned_matches()');
exception when others then
  raise notice 'scheduled recovery is recorded for hosted Supabase; local postgres skipped cron';
end $$;

create or replace function public.accept_play(
  p_receipt text, p_game_id uuid, p_card_id text, p_wallet text, p_round integer, p_kind text, p_tx_sig text
) returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  prior public.powerup_receipts%rowtype;
  state jsonb;
  hands jsonb;
  plays jsonb;
  raise jsonb;
  credits jsonb;
  next_seat text;
  roster jsonb;
  dig jsonb;
  mine integer;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  select * into prior from public.powerup_receipts where id = p_receipt;
  if found and prior.accepted then return prior.result; end if;
  if g.current_round is distinct from p_round then raise exception 'stale round'; end if;
  state := coalesce(g.powerup_state, '{}'::jsonb);
  hands := coalesce(state->'hands', '{}'::jsonb);
  plays := coalesce(state->'plays', '[]'::jsonb);
  roster := coalesce(state->'roster', '[]'::jsonb);
  if jsonb_array_length(roster) > 0 and jsonb_array_length(roster) < 3 then raise exception 'circulation needs 3 players'; end if;
  select count(*) into mine from jsonb_array_elements(plays) play where play->>'playerWallet' = p_wallet;
  if mine >= 2 then raise exception 'two cards a game'; end if;
  if exists (select 1 from jsonb_array_elements(plays) play where play->>'playerWallet' = p_wallet and (play->>'round')::int = p_round) then
    raise exception 'one card a round';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(coalesce(hands->p_wallet, '[]'::jsonb)) card where card->>'id' = p_card_id
  ) then raise exception 'this card is not in your hand'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  credits := coalesce(g.player_credits, '{}'::jsonb);
  dig := coalesce(g.dig_deeper, '{}'::jsonb);
  if p_kind = 'reverse' then
    if g.game_phase <> 'answering' then raise exception 'reverse is not playable now'; end if;
    if g.winning_question_author is not null and g.winning_question_author <> g.current_hot_seat_player then
      next_seat := g.winning_question_author;
    else
      select value into next_seat from jsonb_array_elements_text(roster) value where value <> g.current_hot_seat_player limit 1;
    end if;
    if next_seat is null then raise exception 'no one to reverse to'; end if;
  elsif p_kind = 'double' then
    if g.game_phase <> 'answering' or coalesce((raise->>'bounty')::int, 0) <> 20 then raise exception 'double it needs a 20 pot'; end if;
    raise := jsonb_set(raise, '{bounty}', '40');
    raise := jsonb_set(raise, '{gamePaid}', '20');
  elsif p_kind = 'crack' then
    if g.game_phase not in ('cross-exam', 'storyteller-telling', 'liar-discuss') then raise exception 'crack the glass during the grill'; end if;
    dig := jsonb_set(dig, '{lifetime}', to_jsonb(coalesce((dig->>'lifetime')::int, 0) + 1));
    dig := jsonb_set(dig, '{crackedAt}', to_jsonb(now()));
    dig := jsonb_set(dig, '{prompt}', '"the card asks"');
  else
    raise exception 'unknown card';
  end if;
  insert into public.powerup_receipts (id, game_id, match_id, card_id, player_wallet, round, tx_sig, accepted, result)
  values (p_receipt, p_game_id, g.match_id, p_card_id, p_wallet, p_round, p_tx_sig, true, '{}'::jsonb)
  on conflict (id) do update set accepted = true, tx_sig = coalesce(excluded.tx_sig, public.powerup_receipts.tx_sig);
  insert into public.powerup_plays (game_id, match_id, card_id, player_wallet, round, kind)
  values (p_game_id, g.match_id, p_card_id, p_wallet, p_round, p_kind);
  plays := plays || jsonb_build_array(jsonb_build_object('cardId', p_card_id, 'playerWallet', p_wallet, 'round', p_round, 'kind', p_kind));
  hands := jsonb_set(hands, array[p_wallet], coalesce((
    select jsonb_agg(card) from jsonb_array_elements(coalesce(hands->p_wallet, '[]'::jsonb)) card
    where card->>'id' <> p_card_id
  ), '[]'::jsonb));
  state := jsonb_set(state, '{hands}', hands);
  state := jsonb_set(state, '{plays}', plays);
  update public.games
    set powerup_state = state,
        pot_raise = raise,
        player_credits = credits,
        dig_deeper = dig,
        phase_deadline_at = case when p_kind = 'crack' then coalesce(phase_deadline_at, now()) + interval '20 seconds' else phase_deadline_at end,
        current_hot_seat_player = coalesce(next_seat, current_hot_seat_player)
    where id = p_game_id;
  update public.powerup_receipts set result = jsonb_build_object('powerup_state', state, 'card_id', p_card_id, 'hot_seat', next_seat, 'pot_raise', raise, 'dig_deeper', dig) where id = p_receipt;
  return jsonb_build_object('powerup_state', state, 'card_id', p_card_id, 'hot_seat', next_seat, 'pot_raise', raise, 'dig_deeper', dig);
end;
$$;

create or replace function public.pass_and_advance(p_game_id uuid, p_wallet text, p_match_id uuid, p_round integer, p_next_hot_seat text, p_total_rounds integer)
returns jsonb language plpgsql security definer as $$
declare
  paid jsonb;
begin
  perform public.mark_game_server();
  paid := public.pass_question(p_game_id, p_wallet, p_match_id, p_round);
  if coalesce((paid->>'replay')::boolean, false) then
    return paid;
  end if;
  if p_round + 1 >= p_total_rounds then
    update public.games set status = 'gameover', pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb where id = p_game_id and match_id = p_match_id;
  else
    update public.games
      set current_round = p_round + 1,
          current_hot_seat_player = p_next_hot_seat,
          game_phase = 'answering',
          pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb
      where id = p_game_id and match_id = p_match_id;
  end if;
  return paid || jsonb_build_object('advanced', true, 'current_round', p_round + 1);
end;
$$;

revoke all on function public.accept_play(text, uuid, text, text, integer, text, text) from public, anon, authenticated;
grant execute on function public.accept_play(text, uuid, text, text, integer, text, text) to service_role;
grant execute on function public.claim_draw(uuid, uuid, text, text, text, text) to service_role;
grant execute on function public.finalize_transfer(uuid, text, text, text) to service_role;
grant execute on function public.recover_abandoned_matches() to service_role;
grant execute on function public.pass_and_advance(uuid, text, uuid, integer, text, integer) to anon, authenticated, service_role;

create or replace function public.cast_question_vote(
  p_game_id uuid,
  p_round integer,
  p_voter text,
  p_question_id uuid
) returns void language plpgsql security definer set search_path = public as $$
declare
  mid uuid;
begin
  select match_id into mid from public.games where id = p_game_id;
  insert into public.question_votes (game_id, match_id, round, voter_wallet, question_id)
  values (p_game_id, mid, p_round, p_voter, p_question_id);
  update public.question_submissions
     set votes = votes + 1
   where id = p_question_id and game_id = p_game_id and round = p_round;
  if not found then raise exception 'question not found for this round'; end if;
exception
  when unique_violation then
    raise exception 'already voted on a question this round';
end;
$$;
