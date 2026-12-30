-- Audit round 7. Devnet only. Immutable deposit intents, resumable claims,
-- serialized card rooms, and one next-round initializer.

alter table public.powerup_receipts add column if not exists intent_kind text;
alter table public.powerup_receipts add column if not exists intent_mint text;
alter table public.powerup_receipts add column if not exists intent_locked boolean not null default false;
alter table public.powerup_receipts add column if not exists reconciled boolean not null default false;
alter table public.powerup_history add column if not exists match_id uuid;
alter table public.powerup_claims add column if not exists completed_at timestamptz;

create unique index if not exists games_active_card_uid_idx
  on public.games (card_uid)
  where card_uid is not null and status in ('waiting', 'playing', 'voting');

create unique index if not exists powerup_claims_one_open_idx
  on public.powerup_claims (card_id)
  where status = 'pending';

create or replace function public.register_play_intent(
  p_receipt text, p_game_id uuid, p_card_id text, p_wallet text, p_round integer
) returns public.powerup_receipts language plpgsql security definer as $$
declare
  g public.games%rowtype;
  card public.powerup_cards%rowtype;
  receipt public.powerup_receipts%rowtype;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.current_round is distinct from p_round then raise exception 'stale round'; end if;
  select * into card from public.powerup_cards where id = p_card_id;
  if not found or card.owner_wallet is distinct from p_wallet then raise exception 'this card is not in your hand'; end if;
  select * into receipt from public.powerup_receipts where id = p_receipt;
  if found then
    if receipt.game_id is distinct from p_game_id
      or receipt.match_id is distinct from g.match_id
      or receipt.card_id is distinct from p_card_id
      or receipt.player_wallet is distinct from p_wallet
      or receipt.round is distinct from p_round
      or receipt.intent_kind is distinct from card.kind
      or receipt.intent_mint is distinct from card.mint_address then
      raise exception 'play intent is immutable';
    end if;
    return receipt;
  end if;
  insert into public.powerup_receipts (
    id, game_id, match_id, card_id, player_wallet, round, accepted, intent_kind, intent_mint, intent_locked
  ) values (
    p_receipt, p_game_id, g.match_id, p_card_id, p_wallet, p_round, false, card.kind, card.mint_address, true
  ) returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.begin_powerup_claim(p_uid text, p_wallet text)
returns public.powerup_claims language plpgsql security definer as $$
declare
  card public.powerup_cards%rowtype;
  claim public.powerup_claims%rowtype;
begin
  if p_uid !~ '^[0-9A-F]{14}$' then raise exception 'invalid card uid'; end if;
  select * into card from public.powerup_cards where nfc_serial = p_uid for update;
  if not found then raise exception 'not a power-up card'; end if;
  if card.owner_wallet = p_wallet then
    select * into claim from public.powerup_claims
      where card_id = card.id and wallet = p_wallet and status = 'claimed'
      order by created_at desc limit 1;
    if found then return claim; end if;
    insert into public.powerup_claims (card_id, wallet, uid_hex, status, completed_at)
    values (card.id, p_wallet, p_uid, 'claimed', now())
    returning * into claim;
    return claim;
  end if;
  select * into claim from public.powerup_claims where card_id = card.id and status = 'pending' order by created_at desc limit 1;
  if found then
    if claim.wallet <> p_wallet then raise exception 'this claim belongs to another login'; end if;
    return claim;
  end if;
  if card.owner_wallet not in ('unclaimed', p_wallet) then raise exception 'this card is already claimed'; end if;
  insert into public.powerup_claims (card_id, wallet, uid_hex, status)
  values (card.id, p_wallet, p_uid, 'pending')
  returning * into claim;
  return claim;
end;
$$;

create or replace function public.finish_powerup_claim(p_claim uuid, p_sig text)
returns public.powerup_cards language plpgsql security definer as $$
declare
  claim public.powerup_claims%rowtype;
  card public.powerup_cards%rowtype;
begin
  select * into claim from public.powerup_claims where id = p_claim for update;
  if not found then raise exception 'claim missing'; end if;
  if claim.status = 'claimed' then
    select * into card from public.powerup_cards where id = claim.card_id;
    return card;
  end if;
  if p_sig is null or p_sig = '' then raise exception 'confirmed claim signature required'; end if;
  update public.powerup_cards set owner_wallet = claim.wallet where id = claim.card_id returning * into card;
  update public.powerup_claims set status = 'claimed', tx_sig = p_sig, completed_at = now() where id = claim.id;
  return card;
end;
$$;

create or replace function public.create_card_room(
  p_reservation uuid, p_uid text, p_wallet text, p_name text, p_mode text, p_spice text, p_room text
) returns public.games language plpgsql security definer as $$
declare
  held public.tap_reservations%rowtype;
  game public.games%rowtype;
begin
  perform pg_advisory_xact_lock(hashtext(p_uid));
  select * into held from public.tap_reservations where id = p_reservation for update;
  if not found or held.used_at is not null or held.expires_at < now() then
    raise exception 'tap reservation is not open';
  end if;
  select * into game from public.games
    where card_uid = p_uid and status in ('waiting', 'playing', 'voting')
    order by created_at desc limit 1;
  if found then
    if not exists (select 1 from public.players where game_id = game.id and wallet_address = p_wallet) then
      if game.status <> 'waiting' then raise exception 'this table already started. ask the host to approve a join.'; end if;
      insert into public.players (game_id, wallet_address, display_name, has_paid)
      values (game.id, p_wallet, coalesce(p_name, 'player'), true);
    end if;
    update public.tap_reservations set used_at = now(), wallet = p_wallet where id = p_reservation;
    return game;
  end if;
  insert into public.games (room_code, room_name, host_wallet, buy_in_lamports, question_mode, status, host_plays, card_uid, spice)
  values (p_room, 'table', p_wallet, 0, coalesce(p_mode, 'classic'), 'waiting', true, p_uid, coalesce(p_spice, 'mild'))
  returning * into game;
  insert into public.players (game_id, wallet_address, display_name, has_paid)
  values (game.id, p_wallet, coalesce(p_name, 'player'), true);
  update public.tap_reservations set used_at = now(), wallet = p_wallet where id = p_reservation;
  return game;
end;
$$;

create or replace function public.cast_question_vote(
  p_game_id uuid, p_round integer, p_voter text, p_question_id uuid
) returns void language plpgsql security definer set search_path = public as $$
declare
  g public.games%rowtype;
  submission public.question_submissions%rowtype;
begin
  select * into g from public.games where id = p_game_id;
  if not found then raise exception 'game missing'; end if;
  if g.current_round is distinct from p_round then raise exception 'vote is for another round'; end if;
  if g.game_phase is distinct from 'voting-question' then raise exception 'question voting is closed'; end if;
  select * into submission from public.question_submissions where id = p_question_id;
  if not found or submission.game_id <> p_game_id or submission.round <> p_round or submission.match_id is distinct from g.match_id then
    raise exception 'question not found for this match';
  end if;
  insert into public.question_votes (game_id, match_id, round, voter_wallet, question_id)
  values (p_game_id, g.match_id, p_round, p_voter, p_question_id);
  update public.question_submissions set votes = votes + 1 where id = p_question_id;
exception
  when unique_violation then
    raise exception 'already voted on a question this round';
end;
$$;

create or replace function public.initialize_next_round(
  p_game_id uuid, p_match_id uuid, p_from_round integer, p_next_hot_seat text, p_start boolean default false
) returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  mode text;
  bag text[];
  next_round integer;
  prompt text;
  used text[];
  liar text;
  prev_liar text;
  deadline timestamptz;
  phase text;
  history jsonb;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.match_id is distinct from p_match_id then raise exception 'stale match'; end if;
  if not p_start and g.current_round is distinct from p_from_round then raise exception 'stale round'; end if;
  next_round := case when p_start then 0 else p_from_round + 1 end;
  bag := coalesce(g.ffa_bag, '{}');
  if g.question_mode = 'free-for-all' then
    if coalesce(array_length(bag, 1), 0) = 0 then
      select array_agg(item order by random()) into bag from unnest(array['classic','exposer','storyteller','liar']) item;
    end if;
    mode := bag[1];
    bag := bag[2:];
  else
    mode := coalesce(g.question_mode, 'classic');
  end if;
  history := coalesce(g.hot_seat_history, '{}'::jsonb) || jsonb_build_object(next_round::text, p_next_hot_seat);
  if mode = 'liar' then
    used := coalesce(g.used_liar_prompts, '{}');
    prompt := (array[
      'What is a small habit you hope nobody notices?',
      'What is the last thing you pretended to understand?',
      'What is a compliment you still remember?',
      'What is the most ordinary thing that made your day?'
    ])[1 + floor(random() * 4)::int];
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
    prompt := (array[
      'Tell us about the most embarrassing thing that happened to you in public.',
      'Tell us about a time you completely bombed at something you thought you''d be good at.',
      'Tell us about the worst text you accidentally sent to the wrong person.'
    ])[1 + floor(random() * 3)::int];
    phase := 'storyteller-prep';
    deadline := now() + interval '20 seconds';
    used := array_append(used, prompt);
  elsif mode = 'exposer' then
    prompt := '';
    phase := 'submitting-questions';
    deadline := now() + interval '45 seconds';
  else
    prompt := coalesce(nullif(g.current_question_text, ''), 'Tell the table something true.');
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
    current_question_text = prompt,
    storyteller_prompt = case when mode in ('liar', 'storyteller') then prompt else storyteller_prompt end,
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
) returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  prior jsonb;
  paid jsonb;
  started jsonb;
  saved jsonb;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  select pass_results.result into prior from public.pass_results where pass_results.match_id = p_match_id and pass_results.round = p_round;
  if prior is not null then return prior || jsonb_build_object('replay', true); end if;
  if g.status in ('gameover', 'cancelled') then raise exception 'game is over'; end if;
  paid := public.pass_question(p_game_id, p_wallet, p_match_id, p_round);
  if p_round + 1 >= p_total_rounds then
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

create or replace function public.accept_play(
  p_receipt text, p_game_id uuid, p_card_id text, p_wallet text, p_round integer, p_kind text, p_tx_sig text
) returns jsonb language plpgsql security definer as $$
declare
  result jsonb;
  deadline timestamptz;
  card public.powerup_cards%rowtype;
  receipt public.powerup_receipts%rowtype;
begin
  select * into card from public.powerup_cards where id = p_card_id;
  if not found then raise exception 'card missing'; end if;
  select * into receipt from public.powerup_receipts where id = p_receipt;
  if found and receipt.intent_locked and (
    receipt.card_id is distinct from p_card_id
    or receipt.player_wallet is distinct from p_wallet
    or receipt.round is distinct from p_round
    or receipt.intent_kind is distinct from card.kind
  ) then
    raise exception 'play intent does not match this deposit';
  end if;
  result := public.accept_play_round5(p_receipt, p_game_id, p_card_id, p_wallet, p_round, card.kind, p_tx_sig);
  select phase_deadline_at into deadline from public.games where id = p_game_id;
  result := result || jsonb_build_object('phase_deadline_at', deadline);
  update public.powerup_receipts set result = result where id = p_receipt;
  return result;
end;
$$;

create or replace function public.finalize_transfer(
  p_match_id uuid, p_card_id text, p_recipient text, p_sig text, p_lease_owner text
) returns void language plpgsql security definer as $$
declare
  row public.powerup_draws%rowtype;
  card public.powerup_cards%rowtype;
begin
  if p_sig is null or p_sig = '' or p_sig like 'chain-%' then
    raise exception 'confirmed signature required';
  end if;
  select * into row from public.powerup_draws where match_id = p_match_id and card_id = p_card_id for update;
  if not found then raise exception 'draw missing'; end if;
  if row.counts_applied then return; end if;
  if row.lease_owner is distinct from p_lease_owner then raise exception 'lease owner required'; end if;
  if row.recipient is distinct from p_recipient then raise exception 'recipient does not match the draw'; end if;
  if row.transfer_sig is distinct from p_sig then raise exception 'signature is not the persisted confirmation'; end if;
  select * into card from public.powerup_cards where id = p_card_id for update;
  update public.powerup_cards
    set owner_wallet = p_recipient,
        games_played = coalesce(games_played, 0) + 1,
        tables_played = coalesce(tables_played, 0) + 1,
        uses = coalesce(uses, 0) + 1,
        chain_status = case when mint_address is null then chain_status else 'transferred' end
    where id = p_card_id;
  insert into public.powerup_history (card_id, asset_address, game_id, match_id, from_wallet, to_wallet, tx_sig, event)
  values (p_card_id, card.mint_address, row.game_id, p_match_id, card.owner_wallet, p_recipient, p_sig, 'transfer');
  update public.powerup_draws
    set transfer_status = 'transferred', counts_applied = true
    where match_id = p_match_id and card_id = p_card_id;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.predictions;
exception when duplicate_object then null;
end $$;

revoke all on function public.register_play_intent(text, uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.initialize_next_round(uuid, uuid, integer, text, boolean) from public;
grant execute on function public.register_play_intent(text, uuid, text, text, integer) to service_role;
grant execute on function public.initialize_next_round(uuid, uuid, integer, text, boolean) to anon, authenticated, service_role;
grant execute on function public.pass_and_advance(uuid, text, uuid, integer, text, integer, integer, text, text) to anon, authenticated, service_role;
grant execute on function public.accept_play(text, uuid, text, text, integer, text, text) to service_role;
grant execute on function public.finalize_transfer(uuid, text, text, text, text) to service_role;
grant execute on function public.begin_powerup_claim(text, text) to service_role;
grant execute on function public.finish_powerup_claim(uuid, text) to service_role;
grant execute on function public.create_card_room(uuid, text, text, text, text, text, text) to service_role;
