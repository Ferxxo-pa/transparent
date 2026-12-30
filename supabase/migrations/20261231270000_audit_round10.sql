-- Audit round 10. Unique deposit signatures, retryable cancelled attempts,
-- and a former-owner retap that returns the card journey.

drop index if exists public.powerup_receipts_match_card_player_round_idx;
create unique index if not exists powerup_receipts_open_attempt_idx
  on public.powerup_receipts (match_id, card_id, player_wallet, round)
  where accepted = false and reconciled = false;

create unique index if not exists powerup_receipts_pending_sig_key
  on public.powerup_receipts (pending_sig)
  where pending_sig is not null;

create unique index if not exists powerup_receipts_tx_sig_key
  on public.powerup_receipts (tx_sig)
  where tx_sig is not null;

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
  if exists (
    select 1 from public.powerup_receipts
    where id is distinct from p_receipt
      and (pending_sig = p_sig or tx_sig = p_sig)
  ) then
    raise exception 'this deposit signature was already used';
  end if;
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
  if card.owner_wallet not in ('unclaimed', p_wallet) then
    select * into claim from public.powerup_claims
      where card_id = card.id and status = 'claimed'
      order by created_at desc limit 1;
    if found then return claim; end if;
    insert into public.powerup_claims (card_id, wallet, uid_hex, status, completed_at)
    values (card.id, card.owner_wallet, p_uid, 'claimed', now())
    returning * into claim;
    return claim;
  end if;
  select * into claim from public.powerup_claims where card_id = card.id and status = 'pending' order by created_at desc limit 1;
  if found then
    if claim.wallet <> p_wallet then raise exception 'this claim belongs to another login'; end if;
    return claim;
  end if;
  insert into public.powerup_claims (card_id, wallet, uid_hex, status)
  values (card.id, p_wallet, p_uid, 'pending')
  returning * into claim;
  return claim;
end;
$$;

grant execute on function public.register_play_intent(text, uuid, text, text, integer) to service_role;
grant execute on function public.record_play_signature(text, text) to service_role;
grant execute on function public.begin_powerup_claim(text, text) to service_role;
