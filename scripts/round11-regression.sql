-- Round 11 signature uniqueness, locked returns, and closed attempt IDs.

insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, powerup_state, pot_raise)
values ('d1111111-1111-1111-1111-111111111111', '961-961', 'late', 'alice11', 'playing', 'e1111111-1111-1111-1111-111111111111', 0, 'answering',
  '{"roster":["alice11","maya11","rio11"],"hands":{"alice11":[{"id":"r11-card"}]},"plays":[]}',
  '{"bounty":0,"raises":0,"escrow":{},"status":"open"}');
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address, nfc_serial, first_finder)
values ('r11-card', '1111', 'reverse', 'alice11', 'founder', false, 'minted', 'mint-r11', '04AAAAAAAAAAA1', 'alice11');

select public.register_play_intent('r11-late', 'd1111111-1111-1111-1111-111111111111', 'r11-card', 'alice11', 0);
select public.store_prepared_deposit('r11-late', 'prepared-bytes', '11111111111111111111111111111111', 100);
select public.record_play_signature('r11-late', 'slot0-late');
do $$
begin
  perform public.mark_game_server();
  update public.games set status = 'gameover' where id = 'd1111111-1111-1111-1111-111111111111';
end $$;

do $$
declare
  decided jsonb;
begin
  decided := public.accept_play('r11-late', 'd1111111-1111-1111-1111-111111111111', 'r11-card', 'alice11', 0, 'reverse', 'slot0-late');
  if decided->>'return' is distinct from 'true' then
    raise exception 'late deposit was applied instead of returned';
  end if;
  if (select deposit_state from public.powerup_receipts where id = 'r11-late') <> 'return_pending' then
    raise exception 'late deposit did not persist a return obligation';
  end if;
  if (select accepted from public.powerup_receipts where id = 'r11-late') then
    raise exception 'late deposit was marked accepted';
  end if;
  perform public.close_returned_deposit('r11-late', 'return-late');
  if (select deposit_state from public.powerup_receipts where id = 'r11-late') <> 'returned' then
    raise exception 'verified return did not close the receipt';
  end if;
end $$;

insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, powerup_state)
values ('d1211111-1111-1111-1111-111111111111', '962-962', 'limit', 'alice12', 'playing', 'e1211111-1111-1111-1111-111111111111', 0, 'answering',
  '{"roster":["alice12","maya12","rio12"],"hands":{"alice12":[{"id":"r11-limit"}]},"plays":[{"cardId":"other","playerWallet":"alice12","round":0,"kind":"double"}]}');
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address)
values ('r11-limit', '1112', 'reverse', 'alice12', 'founder', false, 'minted', 'mint-r11-limit');
select public.register_play_intent('r11-limit-play', 'd1211111-1111-1111-1111-111111111111', 'r11-limit', 'alice12', 0);
select public.record_play_signature('r11-limit-play', 'slot0-limit');

do $$
declare
  decided jsonb;
begin
  decided := public.accept_play('r11-limit-play', 'd1211111-1111-1111-1111-111111111111', 'r11-limit', 'alice12', 0, 'reverse', 'slot0-limit');
  if decided->>'return' is distinct from 'true' then
    raise exception 'round limit deposit was applied';
  end if;
end $$;

insert into public.powerup_draws (game_id, match_id, card_id, seed, recipient, transfer_sig, transfer_status, counts_applied)
values
  ('d1111111-1111-1111-1111-111111111111', 'e1111111-1111-1111-1111-111111111111', 'r11-card', 'seed-a', 'maya11', 'payout-unique', 'transferred', true);

do $$
begin
  begin
    insert into public.powerup_draws (game_id, match_id, card_id, seed, recipient, transfer_sig, transfer_status)
    values ('d1211111-1111-1111-1111-111111111111', 'e1211111-1111-1111-1111-111111111111', 'r11-limit', 'seed-b', 'maya12', 'payout-unique', 'drawn');
    raise exception 'duplicate payout signature accepted';
  exception when unique_violation then
    null;
  end;
end $$;

select public.close_returned_deposit('r11-limit-play', 'return-limit');
select public.register_play_intent('r11-closed', 'd1211111-1111-1111-1111-111111111111', 'r11-limit', 'alice12', 0);
select public.cancel_unsigned_intent('r11-closed', 'alice12');
do $$
begin
  begin
    perform public.register_play_intent('r11-closed', 'd1211111-1111-1111-1111-111111111111', 'r11-limit', 'alice12', 0);
    raise exception 'closed receipt id was reused';
  exception when others then
    if sqlerrm = 'closed receipt id was reused' then raise; end if;
  end;
end $$;
