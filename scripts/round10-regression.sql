-- Round 10 deposit signature, cancel retry, and retap journey.

insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, powerup_state)
values ('d1011111-1111-1111-1111-111111111111', '951-951', 'retry', 'alice3', 'playing', 'e1011111-1111-1111-1111-111111111111', 0, 'answering', '{"roster":["alice3","maya","rio"],"hands":{"alice3":[{"id":"r10-card"}]},"plays":[]}');
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address, nfc_serial, first_finder)
values ('r10-card', '1010', 'reverse', 'alice3', 'founder', false, 'minted', 'mint-r10', '04FFFFFFFFFFFF', 'alice3');

select public.register_play_intent('r10-attempt-1', 'd1011111-1111-1111-1111-111111111111', 'r10-card', 'alice3', 0);
select public.cancel_unsigned_intent('r10-attempt-1', 'alice3');
select public.register_play_intent('r10-attempt-2', 'd1011111-1111-1111-1111-111111111111', 'r10-card', 'alice3', 0);
select public.record_play_signature('r10-attempt-2', 'shared-deposit-sig');

do $$
begin
  if (select deposit_state from public.powerup_receipts where id = 'r10-attempt-1') <> 'returned' then
    raise exception 'cancel did not close the first attempt';
  end if;
  if (select count(*) from public.powerup_receipts where id = 'r10-attempt-2' and deposit_state = 'broadcast') <> 1 then
    raise exception 'retry after cancel did not create a new attempt';
  end if;
  update public.powerup_receipts set reconciled = true, deposit_state = 'returned' where id = 'r10-attempt-2';
  perform public.register_play_intent('r10-attempt-3', 'd1011111-1111-1111-1111-111111111111', 'r10-card', 'alice3', 0);
  begin
    perform public.record_play_signature('r10-attempt-3', 'shared-deposit-sig');
    raise exception 'historical signature reused';
  exception when others then
    if sqlerrm = 'historical signature reused' then raise; end if;
  end;
end $$;

select public.begin_powerup_claim('04FFFFFFFFFFFF', 'maya3');
do $$
declare
  claim public.powerup_claims%rowtype;
begin
  claim := public.begin_powerup_claim('04FFFFFFFFFFFF', 'maya3');
  if claim.status <> 'claimed' then raise exception 'former owner retap did not return the journey'; end if;
  if (select first_finder from public.powerup_cards where id = 'r10-card') <> 'alice3' then
    raise exception 'first finder missing on retap';
  end if;
end $$;
