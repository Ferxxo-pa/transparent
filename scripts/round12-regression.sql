-- Round 12 missing-hand, invalid-roster, and persisted return attempts.

delete from public.powerup_receipts where id = 'r12-missing-hand';
delete from public.powerup_cards where id = 'r12-card';
delete from public.games where id = 'd1222222-2222-2222-2222-222222222222' or room_code = '972-972';
insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, powerup_state, pot_raise)
values ('d1222222-2222-2222-2222-222222222222', '972-972', 'hand', 'alice12', 'playing', 'e1222222-2222-2222-2222-222222222222', 0, 'answering',
  '{"roster":["alice12","maya12","rio12"],"hands":{"alice12":[]},"plays":[]}',
  '{"bounty":0,"raises":0,"escrow":{},"status":"open"}');
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address, nfc_serial, first_finder)
values ('r12-card', '1212', 'reverse', 'alice12', 'founder', false, 'minted', 'mint-r12', '04AAAAAAAAAAA2', 'alice12');

select public.register_play_intent('r12-missing-hand', 'd1222222-2222-2222-2222-222222222222', 'r12-card', 'alice12', 0);
select public.store_prepared_deposit('r12-missing-hand', 'prepared-bytes', '11111111111111111111111111111111', 100);
select public.record_play_signature('r12-missing-hand', 'slot0-hand');

do $$
declare
  decided jsonb;
begin
  decided := public.accept_play('r12-missing-hand', 'd1222222-2222-2222-2222-222222222222', 'r12-card', 'alice12', 0, 'reverse', 'slot0-hand');
  if decided->>'return' is distinct from 'true' then
    raise exception 'missing-hand deposit was applied instead of returned';
  end if;
  if (select deposit_state from public.powerup_receipts where id = 'r12-missing-hand') <> 'return_pending' then
    raise exception 'missing-hand deposit did not persist a return obligation';
  end if;
end $$;

update public.games
  set powerup_state = '{"roster":["alice12","maya12"],"hands":{"alice12":[{"id":"r12-card"}]},"plays":[]}'
  where id = 'd1222222-2222-2222-2222-222222222222';
update public.powerup_receipts
  set deposit_state = 'confirmed', reconciled = false, accepted = false
  where id = 'r12-missing-hand';

do $$
declare
  decided jsonb;
begin
  decided := public.accept_play('r12-missing-hand', 'd1222222-2222-2222-2222-222222222222', 'r12-card', 'alice12', 0, 'reverse', 'slot0-hand');
  if decided->>'return' is distinct from 'true' then
    raise exception 'invalid-roster deposit was applied instead of returned';
  end if;
end $$;

select public.store_return_attempt('r12-missing-hand'::text, 'return-attempt-1'::text, null::text, null::text, null::bigint);
do $$
begin
  begin
    perform public.store_return_attempt('r12-missing-hand'::text, 'return-attempt-2'::text, null::text, null::text, null::bigint);
    raise exception 'second return attempt was accepted';
  exception when others then
    if sqlerrm = 'second return attempt was accepted' then raise; end if;
  end;
  if (select return_attempt_sig from public.powerup_receipts where id = 'r12-missing-hand') <> 'return-attempt-1' then
    raise exception 'first return attempt was not persisted';
  end if;
end $$;

-- Fixture mint cannot be recovered on chain. Close it after the assertions.
update public.powerup_receipts
  set reconciled = true, deposit_state = 'returned', recovery_error = null
  where id = 'r12-missing-hand';
