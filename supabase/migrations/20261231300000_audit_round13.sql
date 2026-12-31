-- Audit round 13. Recovery obligations, refund attempt bytes, read-only retaps,
-- and circulation that cannot finish while a draw is still open.

alter table public.powerup_receipts add column if not exists return_attempt_tx text;
alter table public.powerup_receipts add column if not exists return_blockhash text;
alter table public.powerup_receipts add column if not exists return_last_valid_height bigint;
alter table public.powerup_receipts add column if not exists recovery_error text;
alter table public.powerup_receipts add column if not exists recovery_failed_at timestamptz;

alter table public.games add column if not exists settle_lock text;
alter table public.games add column if not exists settle_lock_at timestamptz;

-- Round 12 created a two-argument overload. Leaving it in place makes
-- store_return_attempt(text, text) ambiguous once the five-argument form
-- exists with defaults.
drop function if exists public.store_return_attempt(text, text);

create or replace function public.store_return_attempt(
  p_receipt text,
  p_sig text,
  p_tx text default null,
  p_blockhash text default null,
  p_height bigint default null
) returns public.powerup_receipts language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  if p_sig is null or p_sig = '' then raise exception 'return attempt signature required'; end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found then raise exception 'receipt missing'; end if;
  if receipt.deposit_state is distinct from 'return_pending' and receipt.deposit_state is distinct from 'confirmed' then
    raise exception 'this deposit is not waiting to return';
  end if;
  if receipt.return_attempt_sig is not null and receipt.return_attempt_sig is distinct from p_sig then
    raise exception 'the first return attempt is immutable';
  end if;
  update public.powerup_receipts
    set return_attempt_sig = coalesce(return_attempt_sig, p_sig),
        return_attempt_at = coalesce(return_attempt_at, now()),
        return_attempt_tx = coalesce(return_attempt_tx, p_tx),
        return_blockhash = coalesce(return_blockhash, p_blockhash),
        return_last_valid_height = coalesce(return_last_valid_height, p_height),
        return_sig = coalesce(return_sig, p_sig),
        deposit_state = 'return_pending',
        recovery_error = null,
        recovery_failed_at = null
    where id = p_receipt
    returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.replace_return_attempt(
  p_receipt text,
  p_previous_sig text,
  p_sig text,
  p_tx text,
  p_blockhash text,
  p_height bigint
) returns public.powerup_receipts language plpgsql security definer as $$
declare
  receipt public.powerup_receipts%rowtype;
begin
  if p_sig is null or p_sig = '' or p_tx is null or p_tx = '' then
    raise exception 'replacement return attempt required';
  end if;
  select * into receipt from public.powerup_receipts where id = p_receipt for update;
  if not found then raise exception 'receipt missing'; end if;
  if receipt.deposit_state is distinct from 'return_pending' then
    raise exception 'this deposit is not waiting to return';
  end if;
  if receipt.return_attempt_sig is distinct from p_previous_sig then
    raise exception 'return attempt changed';
  end if;
  update public.powerup_receipts
    set return_attempt_sig = p_sig,
        return_attempt_at = now(),
        return_attempt_tx = p_tx,
        return_blockhash = p_blockhash,
        return_last_valid_height = p_height,
        return_sig = p_sig,
        recovery_error = null,
        recovery_failed_at = null
    where id = p_receipt
    returning * into receipt;
  return receipt;
end;
$$;

create or replace function public.note_recovery_failure(p_receipt text, p_error text)
returns void language plpgsql security definer as $$
begin
  update public.powerup_receipts
    set recovery_error = left(coalesce(p_error, 'recovery failed'), 500),
        recovery_failed_at = now()
    where id = p_receipt and reconciled = false;
end;
$$;

create or replace function public.claim_settlement(p_game_id uuid, p_match_id uuid, p_owner text)
returns boolean language plpgsql security definer as $$
declare
  g public.games%rowtype;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found or g.match_id is distinct from p_match_id then return false; end if;
  if g.settle_lock is not null and g.settle_lock is distinct from p_owner and g.settle_lock_at > now() - interval '2 minutes' then
    return false;
  end if;
  update public.games set settle_lock = p_owner, settle_lock_at = now() where id = p_game_id;
  return true;
end;
$$;

create or replace function public.finish_circulation(
  p_game_id uuid,
  p_match_id uuid,
  p_owner text,
  p_state jsonb,
  p_status text
) returns boolean language plpgsql security definer as $$
declare
  g public.games%rowtype;
  missing integer;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found or g.match_id is distinct from p_match_id then return false; end if;
  if g.settle_lock is distinct from p_owner then return false; end if;
  select count(*) into missing
  from public.powerup_receipts r
  where r.game_id = p_game_id
    and r.match_id = p_match_id
    and r.accepted = true
    and r.deposit_state = 'applied'
    and not exists (
      select 1 from public.powerup_draws d
      where d.match_id = p_match_id
        and d.card_id = r.card_id
        and d.transfer_status = 'transferred'
        and d.transfer_sig is not null
        and d.transfer_confirmed_at is not null
    );
  if missing > 0 then
    -- Keep the locked row's plays. The caller may have read powerup_state
    -- before the play landed, and writing that stale copy back would leave
    -- circulation pending forever.
    update public.games
      set powerup_state = coalesce(g.powerup_state, '{}'::jsonb) || jsonb_build_object('circulated', false, 'settlement', 'pending'),
          settle_lock = null,
          settle_lock_at = null
      where id = p_game_id;
    return false;
  end if;
  update public.games
    set powerup_state = p_state,
        status = coalesce(p_status, status),
        settle_lock = null,
        settle_lock_at = null
    where id = p_game_id;
  return true;
end;
$$;

create or replace function public.begin_powerup_claim(p_uid text, p_wallet text, p_chain_enabled boolean default true)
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
    claim.card_id := card.id;
    claim.wallet := p_wallet;
    claim.uid_hex := p_uid;
    claim.status := 'claimed';
    return claim;
  end if;
  if card.owner_wallet not in ('unclaimed', p_wallet) then
    select * into claim from public.powerup_claims
      where card_id = card.id and status = 'claimed'
      order by created_at desc limit 1;
    if found then return claim; end if;
    claim.card_id := card.id;
    claim.wallet := card.owner_wallet;
    claim.uid_hex := p_uid;
    claim.status := 'claimed';
    return claim;
  end if;
  if not coalesce(p_chain_enabled, true) then
    raise exception 'power-up chain is disabled';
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

revoke all on function public.store_return_attempt(text, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.store_return_attempt(text, text, text, text, bigint) to service_role;
revoke all on function public.replace_return_attempt(text, text, text, text, text, bigint) from public, anon, authenticated;
grant execute on function public.replace_return_attempt(text, text, text, text, text, bigint) to service_role;
revoke all on function public.note_recovery_failure(text, text) from public, anon, authenticated;
grant execute on function public.note_recovery_failure(text, text) to service_role;
revoke all on function public.claim_settlement(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.claim_settlement(uuid, uuid, text) to service_role;
revoke all on function public.finish_circulation(uuid, uuid, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.finish_circulation(uuid, uuid, text, jsonb, text) to service_role;
drop function if exists public.begin_powerup_claim(text, text);
revoke all on function public.begin_powerup_claim(text, text, boolean) from public, anon, authenticated;
grant execute on function public.begin_powerup_claim(text, text, boolean) to service_role;
