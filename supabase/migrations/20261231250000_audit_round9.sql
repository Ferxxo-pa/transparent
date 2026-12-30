-- Audit round 9. Devnet only.
-- Explicit Data API grants, deposit recovery states, confirmed settlement,
-- first finder, and terminal liar votes.

alter table public.powerup_draws add column if not exists transfer_blockhash text;
alter table public.powerup_draws add column if not exists transfer_last_valid_height bigint;
alter table public.powerup_claims add column if not exists tx_blockhash text;
alter table public.powerup_claims add column if not exists tx_last_valid_height bigint;
alter table public.powerup_receipts add column if not exists deposit_blockhash text;
alter table public.powerup_receipts add column if not exists deposit_last_valid_height bigint;

-- Least-privilege Data API grants. RLS stays in force.
grant usage on schema public to anon, authenticated, service_role;

do $$
declare
  t text;
  browser_rw text[] := array[
    'games', 'players', 'votes', 'question_submissions', 'predictions',
    'player_stats', 'name_consent', 'waitlist'
  ];
  browser_ro text[] := array[
    'question_votes', 'card_join_requests', 'powerup_cards', 'powerup_plays',
    'powerup_receipts', 'powerup_history', 'powerup_draws'
  ];
  service_tables text[] := array[
    'games', 'players', 'votes', 'question_submissions', 'question_votes',
    'predictions', 'player_stats', 'name_consent', 'waitlist',
    'card_join_requests', 'player_sessions', 'storyteller_secrets',
    'liar_secrets', 'liar_votes', 'powerup_cards', 'powerup_plays',
    'powerup_receipts', 'powerup_history', 'powerup_draws', 'powerup_claims',
    'game_keys', 'tap_reservations', 'cards', 'credits_ledger', 'card_claim_rate',
    'question_gen_rate', 'pass_results', 'privy_wallets', 'scheduler_runs',
    'classic_questions', 'mode_prompts'
  ];
begin
  foreach t in array service_tables loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select, insert, update, delete on table public.%I to service_role', t);
    end if;
  end loop;
  foreach t in array browser_rw loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select, insert, update on table public.%I to anon, authenticated', t);
    end if;
  end loop;
  if to_regclass('public.players') is not null then
    grant delete on table public.players to anon, authenticated;
  end if;
  foreach t in array browser_ro loop
    if to_regclass('public.' || t) is not null then
      execute format('grant select on table public.%I to anon, authenticated', t);
    end if;
  end loop;
end $$;

grant usage, select on all sequences in schema public to anon, authenticated, service_role;

grant execute on function public.start_table(uuid, text, integer) to anon, authenticated, service_role;
grant execute on function public.begin_match(uuid) to anon, authenticated, service_role;
grant execute on function public.collect_offer(uuid, text, uuid, integer) to anon, authenticated, service_role;
grant execute on function public.initialize_next_round(uuid, uuid, integer, text, boolean) to anon, authenticated, service_role;
grant execute on function public.advance_phase_server(uuid, uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.pass_and_advance(uuid, text, uuid, integer, text, integer, integer, text, text) to anon, authenticated, service_role;
grant execute on function public.cast_question_vote(uuid, integer, text, uuid) to anon, authenticated, service_role;
grant execute on function public.cast_liar_vote(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.issue_player_session(uuid, text, text, text) to anon, authenticated, service_role;
grant execute on function public.reveal_and_score_storyteller(uuid, text) to anon, authenticated, service_role;
grant execute on function public.reveal_and_score_liar(uuid, text) to anon, authenticated, service_role;
grant execute on function public.start_liar_round(uuid, text, integer, text, timestamptz, jsonb, text[], text[], jsonb, integer, jsonb, text) to anon, authenticated, service_role;
grant execute on function public.offer_pot(uuid, text, integer, uuid, integer) to anon, authenticated, service_role;
grant execute on function public.pass_question(uuid, text, uuid, integer) to anon, authenticated, service_role;
grant execute on function public.request_card_join(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.get_liar_role(uuid, text) to anon, authenticated, service_role;
grant execute on function public.put_storyteller_secret(uuid, integer, text, text) to anon, authenticated, service_role;
grant execute on function public.get_storyteller_choice(uuid, text) to anon, authenticated, service_role;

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
  update public.powerup_cards
    set owner_wallet = claim.wallet,
        first_finder = coalesce(first_finder, claim.wallet)
    where id = claim.card_id
    returning * into card;
  update public.powerup_claims set status = 'claimed', tx_sig = p_sig, completed_at = now() where id = claim.id;
  return card;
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
  v_status text;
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
  select current_round, game_phase, status into v_round, v_phase, v_status from public.games where id = p_game_id;
  if v_status in ('gameover', 'cancelled') or v_status is distinct from 'playing' then
    raise exception 'game is over';
  end if;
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
  if g.status in ('gameover', 'cancelled') then raise exception 'game is over'; end if;
  if g.current_round is distinct from p_round then raise exception 'stale round'; end if;
  select * into card from public.powerup_cards where id = p_card_id for update;
  if not found or card.owner_wallet is distinct from p_wallet then raise exception 'this card is not in your hand'; end if;
  select * into receipt from public.powerup_receipts
    where player_wallet = p_wallet and accepted = false and reconciled = false
      and deposit_state in ('unsigned', 'broadcast', 'confirmed')
    order by created_at desc limit 1 for update;
  if found and receipt.id is distinct from p_receipt then
    if receipt.deposit_state = 'unsigned' then
      update public.powerup_receipts set reconciled = true, deposit_state = 'returned' where id = receipt.id;
    else
      return receipt;
    end if;
  end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if found then
    if receipt.deposit_state in ('returned', 'failed', 'expired') or receipt.reconciled then
      raise exception 'this deposit is already closed';
    end if;
    if receipt.deposit_state = 'unsigned' and receipt.pending_sig is null and (
      receipt.match_id is distinct from g.match_id or receipt.intent_mint is distinct from card.mint_address or receipt.card_id is distinct from p_card_id
    ) then
      update public.powerup_receipts set reconciled = true, deposit_state = 'returned' where id = receipt.id;
    elsif receipt.game_id is distinct from p_game_id
      or receipt.match_id is distinct from g.match_id
      or receipt.card_id is distinct from p_card_id
      or receipt.player_wallet is distinct from p_wallet
      or receipt.round is distinct from p_round
      or receipt.intent_kind is distinct from card.kind
      or receipt.intent_mint is distinct from card.mint_address then
      raise exception 'play intent is immutable';
    else
      return receipt;
    end if;
  end if;
  insert into public.powerup_receipts (
    id, game_id, match_id, card_id, player_wallet, round, accepted, intent_kind, intent_mint, intent_locked, deposit_state
  ) values (
    p_receipt, p_game_id, g.match_id, p_card_id, p_wallet, p_round, false, card.kind, card.mint_address, true, 'unsigned'
  ) returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.record_play_signature(p_receipt text, p_sig text)
returns public.powerup_receipts language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  if p_sig is null or p_sig = '' then raise exception 'signed asset transfer required'; end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found or not receipt.intent_locked then raise exception 'play intent required'; end if;
  if receipt.deposit_state in ('returned', 'failed', 'expired') or receipt.reconciled then
    raise exception 'this deposit is already closed';
  end if;
  if receipt.pending_sig is not null and receipt.pending_sig is distinct from p_sig then
    raise exception 'the first recorded signature is immutable';
  end if;
  update public.powerup_receipts
    set pending_sig = coalesce(pending_sig, p_sig),
        tx_sig = coalesce(tx_sig, p_sig),
        deposit_state = case when deposit_state = 'unsigned' then 'broadcast' else deposit_state end
    where id = p_receipt
    returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.cancel_unsigned_intent(p_receipt text, p_wallet text)
returns void language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found then return; end if;
  if receipt.player_wallet is distinct from p_wallet then raise exception 'this deposit belongs to another wallet'; end if;
  if receipt.deposit_state = 'returned' and receipt.reconciled then return; end if;
  if receipt.deposit_state <> 'unsigned' or receipt.pending_sig is not null then
    raise exception 'only an unsigned deposit can be cancelled';
  end if;
  update public.powerup_receipts set reconciled = true, deposit_state = 'returned' where id = p_receipt;
end;
$$;

create or replace function public.mark_deposit_state(p_receipt text, p_state text)
returns public.powerup_receipts language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  if p_state not in ('unsigned', 'broadcast', 'confirmed', 'applied', 'returned', 'failed', 'expired') then
    raise exception 'unknown deposit state';
  end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found then raise exception 'receipt missing'; end if;
  if receipt.deposit_state in ('applied', 'returned') and receipt.deposit_state is distinct from p_state then
    raise exception 'this deposit is already closed';
  end if;
  update public.powerup_receipts
    set deposit_state = p_state,
        reconciled = case when p_state in ('returned', 'failed', 'expired') then true else reconciled end
    where id = p_receipt
    returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.accept_play(
  p_receipt text, p_game_id uuid, p_card_id text, p_wallet text, p_round integer, p_kind text, p_tx_sig text
) returns jsonb language plpgsql security definer as $$
declare
  v_result jsonb;
  deadline timestamptz;
  card public.powerup_cards%rowtype;
  receipt public.powerup_receipts%rowtype;
  g public.games%rowtype;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found or not receipt.intent_locked then raise exception 'play intent required'; end if;
  if receipt.accepted then return receipt.result; end if;
  if receipt.deposit_state in ('returned', 'failed', 'expired') or receipt.reconciled then
    raise exception 'this deposit is already closed';
  end if;
  select * into card from public.powerup_cards where id = receipt.card_id for update;
  if not found then raise exception 'card missing'; end if;
  if receipt.game_id is distinct from p_game_id
    or receipt.match_id is distinct from g.match_id
    or receipt.card_id is distinct from p_card_id
    or receipt.player_wallet is distinct from p_wallet
    or receipt.round is distinct from p_round
    or receipt.round is distinct from g.current_round
    or receipt.intent_kind is distinct from card.kind
    or receipt.intent_mint is distinct from card.mint_address then
    raise exception 'play intent does not match this deposit';
  end if;
  if receipt.pending_sig is null and p_tx_sig is not null then
    perform public.record_play_signature(p_receipt, p_tx_sig);
  elsif p_tx_sig is not null and receipt.pending_sig is distinct from p_tx_sig then
    raise exception 'the first recorded signature is immutable';
  end if;
  v_result := public.accept_play_round5(p_receipt, receipt.game_id, receipt.card_id, receipt.player_wallet, receipt.round, card.kind, coalesce(receipt.pending_sig, p_tx_sig));
  select phase_deadline_at into deadline from public.games where id = p_game_id;
  v_result := v_result || jsonb_build_object('phase_deadline_at', deadline);
  update public.powerup_receipts set result = v_result, deposit_state = 'applied', accepted = true where id = p_receipt;
  return v_result;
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
  if row.transfer_confirmed_at is null then raise exception 'transfer is not confirmed'; end if;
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

revoke all on function public.mark_deposit_state(text, text) from public, anon, authenticated;
grant execute on function public.mark_deposit_state(text, text) to service_role;
grant execute on function public.finish_powerup_claim(uuid, text) to service_role;
grant execute on function public.register_play_intent(text, uuid, text, text, integer) to service_role;
grant execute on function public.record_play_signature(text, text) to service_role;
grant execute on function public.cancel_unsigned_intent(text, text) to service_role;
grant execute on function public.accept_play(text, uuid, text, text, integer, text, text) to service_role;
grant execute on function public.finalize_transfer(uuid, text, text, text, text) to service_role;
grant execute on function public.cast_liar_vote(uuid, text, text) to anon, authenticated, service_role;
