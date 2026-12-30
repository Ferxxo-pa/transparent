-- Audit round 11. Sponsored deposit signatures, unique payout signatures,
-- locked apply-or-return decisions, and prepared transaction bytes.

alter table public.powerup_receipts add column if not exists prepared_tx text;
alter table public.powerup_receipts add column if not exists signed_tx text;
alter table public.powerup_receipts add column if not exists player_sig text;
alter table public.powerup_receipts add column if not exists return_sig text;

alter table public.powerup_draws add column if not exists transfer_attempt_at timestamptz;

create unique index if not exists powerup_draws_transfer_sig_key
  on public.powerup_draws (transfer_sig)
  where transfer_sig is not null;

create or replace function public.store_prepared_deposit(
  p_receipt text, p_tx text, p_blockhash text, p_height bigint
) returns public.powerup_receipts language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  if p_tx is null or p_tx = '' then raise exception 'prepared transaction required'; end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found or not receipt.intent_locked then raise exception 'play intent required'; end if;
  if receipt.deposit_state in ('returned', 'failed', 'expired') or receipt.reconciled then
    raise exception 'this deposit is already closed';
  end if;
  if receipt.prepared_tx is not null and receipt.prepared_tx is distinct from p_tx then
    raise exception 'the prepared transaction is immutable';
  end if;
  update public.powerup_receipts
    set prepared_tx = coalesce(prepared_tx, p_tx),
        deposit_blockhash = coalesce(deposit_blockhash, p_blockhash),
        deposit_last_valid_height = coalesce(deposit_last_valid_height, p_height)
    where id = p_receipt
    returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.store_player_signature(
  p_receipt text, p_player_sig text, p_signed_tx text
) returns public.powerup_receipts language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found or not receipt.intent_locked then raise exception 'play intent required'; end if;
  if receipt.deposit_state in ('returned', 'failed', 'expired') or receipt.reconciled then
    raise exception 'this deposit is already closed';
  end if;
  if receipt.player_sig is not null and receipt.player_sig is distinct from p_player_sig then
    raise exception 'the first player signature is immutable';
  end if;
  update public.powerup_receipts
    set player_sig = coalesce(player_sig, p_player_sig),
        signed_tx = coalesce(signed_tx, p_signed_tx)
    where id = p_receipt
    returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.mark_deposit_state(p_receipt text, p_state text)
returns public.powerup_receipts language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  if p_state not in ('unsigned', 'broadcast', 'confirmed', 'applied', 'returned', 'failed', 'expired', 'return_pending') then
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
  plays jsonb;
  mine integer;
  bounty integer;
  cracked boolean;
  unplayable boolean;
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
    or receipt.card_id is distinct from p_card_id
    or receipt.player_wallet is distinct from p_wallet
    or receipt.round is distinct from p_round
    or receipt.intent_kind is distinct from card.kind
    or receipt.intent_mint is distinct from card.mint_address then
    raise exception 'play intent does not match this deposit';
  end if;
  if receipt.pending_sig is null and p_tx_sig is not null then
    perform public.record_play_signature(p_receipt, p_tx_sig);
    select * into receipt from public.powerup_receipts where id = p_receipt;
  elsif p_tx_sig is not null and receipt.pending_sig is distinct from p_tx_sig then
    raise exception 'the first recorded signature is immutable';
  end if;

  plays := coalesce(g.powerup_state->'plays', '[]'::jsonb);
  select count(*) into mine from jsonb_array_elements(plays) play where play->>'playerWallet' = receipt.player_wallet;
  bounty := coalesce((g.pot_raise->>'bounty')::int, 0);
  cracked := jsonb_array_length(coalesce(g.dig_deeper->'used', '[]'::jsonb)) > 0;
  unplayable := g.status in ('gameover', 'cancelled')
    or receipt.match_id is distinct from g.match_id
    or receipt.round is distinct from g.current_round
    or mine >= 2
    or exists (
      select 1 from jsonb_array_elements(plays) play
      where play->>'playerWallet' = receipt.player_wallet
        and (play->>'round')::int = receipt.round
    )
    or (card.kind = 'reverse' and g.game_phase is distinct from 'answering')
    or (card.kind = 'double' and (g.game_phase is distinct from 'answering' or bounty <> 20))
    or (card.kind = 'crack' and (g.game_phase not in ('cross-exam', 'storyteller-telling', 'liar-discuss') or cracked));
  if unplayable then
    update public.powerup_receipts
      set deposit_state = 'return_pending', reconciled = false, accepted = false
      where id = p_receipt;
    return jsonb_build_object('return', true, 'reason', 'unplayable');
  end if;

  v_result := public.accept_play_round5(p_receipt, receipt.game_id, receipt.card_id, receipt.player_wallet, receipt.round, card.kind, coalesce(receipt.pending_sig, p_tx_sig));
  select phase_deadline_at into deadline from public.games where id = p_game_id;
  v_result := v_result || jsonb_build_object('phase_deadline_at', deadline);
  update public.powerup_receipts set result = v_result, deposit_state = 'applied', accepted = true where id = p_receipt;
  return v_result;
end;
$$;

create or replace function public.close_returned_deposit(p_receipt text, p_return_sig text)
returns public.powerup_receipts language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  if p_return_sig is null or p_return_sig = '' then raise exception 'confirmed return signature required'; end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found then raise exception 'receipt missing'; end if;
  if receipt.deposit_state = 'returned' and receipt.reconciled then return receipt; end if;
  if receipt.deposit_state is distinct from 'return_pending' and receipt.deposit_state is distinct from 'confirmed' then
    raise exception 'this deposit is not waiting to return';
  end if;
  update public.powerup_receipts
    set deposit_state = 'returned',
        reconciled = true,
        accepted = false,
        return_sig = p_return_sig
    where id = p_receipt
    returning * into receipt;
  return receipt;
end;
$$;

revoke all on function public.store_prepared_deposit(text, text, text, bigint) from public, anon, authenticated;
revoke all on function public.store_player_signature(text, text, text) from public, anon, authenticated;
revoke all on function public.close_returned_deposit(text, text) from public, anon, authenticated;
grant execute on function public.store_prepared_deposit(text, text, text, bigint) to service_role;
grant execute on function public.store_player_signature(text, text, text) to service_role;
grant execute on function public.close_returned_deposit(text, text) to service_role;
grant execute on function public.mark_deposit_state(text, text) to service_role;
grant execute on function public.accept_play(text, uuid, text, text, integer, text, text) to service_role;
