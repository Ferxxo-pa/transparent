-- Audit round 12. Abandoned deposit recovery, stored-depositor returns,
-- missing-hand and invalid-roster return decisions, and persisted return attempts.

alter table public.powerup_receipts add column if not exists return_attempt_sig text;
alter table public.powerup_receipts add column if not exists return_attempt_at timestamptz;

create or replace function public.store_return_attempt(p_receipt text, p_sig text)
returns public.powerup_receipts language plpgsql security definer as $$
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
        return_sig = coalesce(return_sig, p_sig),
        deposit_state = 'return_pending'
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
  roster jsonb;
  hands jsonb;
  hand jsonb;
  in_hand boolean;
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
  roster := coalesce(g.powerup_state->'roster', '[]'::jsonb);
  hands := coalesce(g.powerup_state->'hands', '{}'::jsonb);
  hand := coalesce(hands->receipt.player_wallet, '[]'::jsonb);
  select exists (
    select 1 from jsonb_array_elements(hand) held where held->>'id' = receipt.card_id
  ) into in_hand;
  select count(*) into mine from jsonb_array_elements(plays) play where play->>'playerWallet' = receipt.player_wallet;
  bounty := coalesce((g.pot_raise->>'bounty')::int, 0);
  cracked := jsonb_array_length(coalesce(g.dig_deeper->'used', '[]'::jsonb)) > 0;
  unplayable := g.status in ('gameover', 'cancelled')
    or receipt.match_id is distinct from g.match_id
    or receipt.round is distinct from g.current_round
    or jsonb_array_length(roster) < 3
    or not exists (
      select 1 from jsonb_array_elements_text(roster) seat where seat = receipt.player_wallet
    )
    or not in_hand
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

revoke all on function public.store_return_attempt(text, text) from public, anon, authenticated;
grant execute on function public.store_return_attempt(text, text) to service_role;
grant execute on function public.accept_play(text, uuid, text, text, integer, text, text) to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      perform cron.unschedule('recover-abandoned-deposits');
    exception when others then
      null;
    end;
    perform cron.schedule(
      'recover-abandoned-deposits',
      '* * * * *',
      $cron$select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'supabase_url') || '/functions/v1/powerup-escrow',
        headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key'), 'Content-Type', 'application/json'),
        body := '{"action":"recover"}'::jsonb
      )$cron$
    );
  end if;
end $$;
