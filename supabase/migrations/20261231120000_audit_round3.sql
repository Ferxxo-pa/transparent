-- Audit round 3. Devnet only. Safe to re-run.

alter table public.players add column if not exists is_ready boolean not null default false;
alter table public.games add column if not exists num_questions integer;
alter table public.games add column if not exists payout_mode text;
alter table public.games add column if not exists current_pot numeric not null default 0;
alter table public.games add column if not exists storyteller_choice text;

alter table public.powerup_receipts add column if not exists match_id uuid;
alter table public.powerup_receipts drop constraint if exists powerup_receipts_game_id_card_id_player_wallet_round_key;
create unique index if not exists powerup_receipts_match_card_player_round_idx
  on public.powerup_receipts (match_id, card_id, player_wallet, round);

alter table public.powerup_draws add column if not exists lease_until timestamptz;
alter table public.powerup_draws add column if not exists transfer_sig text;

create or replace function public.protect_game_columns()
returns trigger language plpgsql security definer as $$
begin
  if coalesce(current_setting('transparent.game_server', true), '') = '1' then
    return new;
  end if;
  if coalesce(auth.role(), 'postgres') not in ('anon', 'authenticated') then
    return new;
  end if;
  if new.status is distinct from old.status
     or new.game_phase is distinct from old.game_phase
     or new.current_round is distinct from old.current_round
     or new.current_question_index is distinct from old.current_question_index
     or new.current_hot_seat_player is distinct from old.current_hot_seat_player
     or new.host_wallet is distinct from old.host_wallet
     or new.buy_in_lamports is distinct from old.buy_in_lamports
     or new.room_code is distinct from old.room_code
     or new.storyteller_choice is distinct from old.storyteller_choice
     or new.current_round_mode is distinct from old.current_round_mode
     or new.storyteller_prompt is distinct from old.storyteller_prompt
     or new.current_question_text is distinct from old.current_question_text
     or new.phase_deadline_at is distinct from old.phase_deadline_at
     or new.hot_seat_history is distinct from old.hot_seat_history
     or new.match_id is distinct from old.match_id
  then
    raise exception 'protected game columns can only be changed via the game server (advance-phase / settle-game)';
  end if;
  return new;
end;
$$;

create or replace function public.mark_game_server()
returns void language plpgsql as $$
begin
  perform set_config('transparent.game_server', '1', true);
end;
$$;

drop function if exists public.offer_pot(uuid, text, integer);
create or replace function public.offer_pot(p_game_id uuid, p_wallet text, p_amount integer, p_match_id uuid, p_round integer)
returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  raise jsonb;
  credits jsonb;
  bounty integer;
  raises integer;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.match_id is distinct from p_match_id or g.current_round is distinct from p_round then raise exception 'stale match'; end if;
  if g.status <> 'playing' or g.game_phase <> 'answering' then raise exception 'offers are closed'; end if;
  if coalesce(g.skip_mode, 'degen') = 'chill' then raise exception 'chill tables do not bid'; end if;
  if p_wallet = g.current_hot_seat_player then raise exception 'the hot seat cannot offer'; end if;
  if p_amount <> 20 then raise exception 'each offer is 20'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  if coalesce(raise->>'status', 'open') <> 'open' then raise exception 'pot is closed'; end if;
  credits := coalesce(g.player_credits, '{}'::jsonb);
  bounty := coalesce((raise->>'bounty')::int, 0);
  raises := coalesce((raise->>'raises')::int, 0);
  if raises >= 3 or bounty + 20 > 60 then raise exception 'pot is closed'; end if;
  if coalesce((credits->>p_wallet)::int, 100) < 20 then raise exception 'not enough tokens'; end if;
  credits := jsonb_set(credits, array[p_wallet], to_jsonb(coalesce((credits->>p_wallet)::int, 100) - 20));
  raise := jsonb_set(raise, '{bounty}', to_jsonb(bounty + 20));
  raise := jsonb_set(raise, '{raises}', to_jsonb(raises + 1));
  raise := jsonb_set(raise, '{status}', '"open"');
  raise := jsonb_set(raise, array['escrow', p_wallet], to_jsonb(coalesce((raise->'escrow'->>p_wallet)::int, 0) + 20));
  update public.games set player_credits = credits, pot_raise = raise where id = p_game_id;
  return jsonb_build_object('player_credits', credits, 'pot_raise', raise, 'match_id', g.match_id, 'round', g.current_round);
end;
$$;

drop function if exists public.collect_offer(uuid, text);
create or replace function public.collect_offer(p_game_id uuid, p_wallet text, p_match_id uuid, p_round integer)
returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  raise jsonb;
  credits jsonb;
  bounty integer;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.match_id is distinct from p_match_id or g.current_round is distinct from p_round then raise exception 'stale match'; end if;
  if g.game_phase <> 'answering' or p_wallet <> g.current_hot_seat_player then raise exception 'only the hot seat can collect'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  if coalesce(raise->>'status', 'open') <> 'open' then raise exception 'pot is closed'; end if;
  credits := coalesce(g.player_credits, '{}'::jsonb);
  bounty := coalesce((raise->>'bounty')::int, 0);
  credits := jsonb_set(credits, array[p_wallet], to_jsonb(coalesce((credits->>p_wallet)::int, 100) + bounty));
  raise := '{"bounty":0,"raises":0,"escrow":{},"status":"closed"}'::jsonb;
  update public.games set player_credits = credits, pot_raise = raise, game_phase = 'cross-exam' where id = p_game_id;
  return jsonb_build_object('player_credits', credits, 'pot_raise', raise, 'game_phase', 'cross-exam');
end;
$$;

drop function if exists public.pass_question(uuid, text);
create or replace function public.pass_question(p_game_id uuid, p_wallet text, p_match_id uuid, p_round integer)
returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  raise jsonb;
  credits jsonb;
  cost integer;
  wallet text;
  amount integer;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.match_id is distinct from p_match_id or g.current_round is distinct from p_round then raise exception 'stale match'; end if;
  if g.game_phase <> 'answering' or p_wallet <> g.current_hot_seat_player then raise exception 'only the hot seat can pass'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  if coalesce(raise->>'status', 'open') <> 'open' then
    return jsonb_build_object('player_credits', g.player_credits, 'pot_raise', raise, 'cost', 0, 'replay', true, 'game_phase', g.game_phase, 'current_round', g.current_round, 'status', g.status);
  end if;
  credits := coalesce(g.player_credits, '{}'::jsonb);
  for wallet, amount in select key, value::int from jsonb_each_text(coalesce(raise->'escrow', '{}'::jsonb)) loop
    credits := jsonb_set(credits, array[wallet], to_jsonb(coalesce((credits->>wallet)::int, 100) + amount));
  end loop;
  cost := 0;
  if coalesce(g.skip_mode, 'degen') <> 'chill' then
    cost := case when coalesce((raise->>'bounty')::int, 0) > 0 then (raise->>'bounty')::int else 10 end;
    if coalesce((credits->>p_wallet)::int, 100) < cost then cost := 0; end if;
  end if;
  credits := jsonb_set(credits, array[p_wallet], to_jsonb(coalesce((credits->>p_wallet)::int, 100) - cost));
  raise := '{"bounty":0,"raises":0,"escrow":{},"status":"closed"}'::jsonb;
  update public.games
    set player_credits = credits,
        pot_raise = raise
    where id = p_game_id;
  return jsonb_build_object('player_credits', credits, 'pot_raise', raise, 'cost', cost, 'current_round', g.current_round, 'game_phase', g.game_phase);
end;
$$;

create or replace function public.begin_match(p_game_id uuid)
returns uuid language plpgsql security definer as $$
declare
  next_id uuid := gen_random_uuid();
begin
  perform public.mark_game_server();
  update public.games
    set match_id = next_id,
        room_id = coalesce(room_id, id),
        scored_rounds = '{}',
        scores = '{}'::jsonb,
        current_round = 0,
        powerup_state = null,
        pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb
    where id = p_game_id;
  return next_id;
end;
$$;

create or replace function public.start_table(p_game_id uuid, p_hot_seat text, p_rounds integer)
returns uuid language plpgsql security definer as $$
declare
  mid uuid;
begin
  perform public.mark_game_server();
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

create or replace function public.reset_match(p_game_id uuid)
returns uuid language plpgsql security definer as $$
declare
  next_id uuid;
begin
  perform public.mark_game_server();
  next_id := public.begin_match(p_game_id);
  update public.games set status = 'waiting', game_phase = null, current_hot_seat_player = null, player_credits = '{}'::jsonb where id = p_game_id;
  update public.players set is_ready = false where game_id = p_game_id;
  return next_id;
end;
$$;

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
  if not exists (
    select 1 from jsonb_array_elements(coalesce(hands->p_wallet, '[]'::jsonb)) card where card->>'id' = p_card_id
  ) then raise exception 'this card is not in your hand'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  credits := coalesce(g.player_credits, '{}'::jsonb);
  if p_kind = 'reverse' then
    if g.game_phase <> 'answering' then raise exception 'reverse is not playable now'; end if;
    select value into next_seat from jsonb_array_elements_text(roster) value where value <> g.current_hot_seat_player limit 1;
    if next_seat is null then raise exception 'no one to reverse to'; end if;
  elsif p_kind = 'double' then
    if g.game_phase <> 'answering' or coalesce((raise->>'bounty')::int, 0) <> 20 then raise exception 'double it needs a 20 pot'; end if;
    raise := jsonb_set(raise, '{bounty}', '40');
    raise := jsonb_set(raise, '{gamePaid}', '20');
  elsif p_kind = 'crack' then
    if g.game_phase not in ('cross-exam', 'storyteller-telling', 'liar-discuss') then raise exception 'crack the glass during the grill'; end if;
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
        current_hot_seat_player = coalesce(next_seat, current_hot_seat_player)
    where id = p_game_id;
  update public.powerup_receipts set result = jsonb_build_object('powerup_state', state, 'card_id', p_card_id, 'hot_seat', next_seat, 'pot_raise', raise) where id = p_receipt;
  return jsonb_build_object('powerup_state', state, 'card_id', p_card_id, 'hot_seat', next_seat, 'pot_raise', raise);
end;
$$;

create or replace function public.claim_draw(p_match_id uuid, p_game_id uuid, p_card_id text, p_seed text, p_recipient text)
returns public.powerup_draws language plpgsql security definer as $$
declare
  row public.powerup_draws%rowtype;
begin
  insert into public.powerup_draws (game_id, match_id, card_id, seed, recipient, transfer_status, counts_applied, lease_until)
  values (p_game_id, p_match_id, p_card_id, p_seed, p_recipient, 'drawn', false, now() + interval '30 seconds')
  on conflict (match_id, card_id) do nothing;
  select * into row from public.powerup_draws where match_id = p_match_id and card_id = p_card_id for update;
  if row.transfer_status <> 'transferred' and (row.lease_until is null or row.lease_until < now() or row.recipient = p_recipient) then
    update public.powerup_draws set lease_until = now() + interval '30 seconds' where match_id = p_match_id and card_id = p_card_id
      returning * into row;
  end if;
  return row;
end;
$$;

create or replace function public.request_card_join(p_game_id uuid, p_wallet text, p_name text)
returns void language plpgsql security definer as $$
begin
  insert into public.card_join_requests (game_id, wallet, name)
  values (p_game_id, p_wallet, coalesce(nullif(p_name, ''), 'player'))
  on conflict (game_id, wallet) do update set name = excluded.name;
end;
$$;

grant execute on function public.offer_pot(uuid, text, integer, uuid, integer) to anon, authenticated, service_role;
grant execute on function public.collect_offer(uuid, text, uuid, integer) to anon, authenticated, service_role;
grant execute on function public.pass_question(uuid, text, uuid, integer) to anon, authenticated, service_role;
grant execute on function public.begin_match(uuid) to anon, authenticated, service_role;
grant execute on function public.start_table(uuid, text, integer) to anon, authenticated, service_role;
grant execute on function public.reset_match(uuid) to anon, authenticated, service_role;
grant execute on function public.accept_play(text, uuid, text, text, integer, text, text) to anon, authenticated, service_role;
grant execute on function public.claim_draw(uuid, uuid, text, text, text) to service_role;
grant execute on function public.request_card_join(uuid, text, text) to anon, authenticated, service_role;
