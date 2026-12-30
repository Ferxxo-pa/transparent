-- Round 7 regressions. Each block raises on failure.

-- P0.1 intent is immutable and kind comes from inventory.
insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player)
values ('11111111-1111-1111-1111-111111111111', '711-711', 'intent', 'alice', 'playing', '21111111-1111-1111-1111-111111111111', 0, 'answering', 'alice');
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, games_played, tables_played, uses, game_key, chain_status, mint_address)
values ('intent-reverse', '7001', 'reverse', 'alice', 'test', 0, 0, 0, false, 'minted', 'mint-intent-reverse');
select public.register_play_intent('receipt-intent', '11111111-1111-1111-1111-111111111111', 'intent-reverse', 'alice', 0);
do $$
begin
  begin
    perform public.register_play_intent('receipt-intent', '11111111-1111-1111-1111-111111111111', 'intent-reverse', 'alice', 1);
    raise exception 'intent accepted a different round';
  exception when others then
    if sqlerrm = 'intent accepted a different round' then raise; end if;
  end;
  if (select intent_kind from public.powerup_receipts where id = 'receipt-intent') <> 'reverse' then
    raise exception 'intent kind was not taken from inventory';
  end if;
end $$;

-- P0.3 completed claim is returned for the same owner.
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, games_played, tables_played, uses, game_key, chain_status, mint_address, nfc_serial)
values ('claim-card', '7002', 'double', 'alice', 'founder', 0, 0, 0, false, 'minted', 'mint-claim-card', '04AAAAAAAAAAAA');
insert into public.powerup_claims (card_id, wallet, uid_hex, status, tx_sig)
values ('claim-card', 'alice', '04AAAAAAAAAAAA', 'claimed', 'claim-sig');
do $$
declare
  claim public.powerup_claims%rowtype;
begin
  claim := public.begin_powerup_claim('04AAAAAAAAAAAA', 'alice');
  if claim.status <> 'claimed' or claim.wallet <> 'alice' then
    raise exception 'completed claim was not replayed';
  end if;
end $$;

-- P0.5 FFA pass initializes liar deadline, secret, and open pot.
insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, num_questions, question_mode, current_round_mode, ffa_bag, player_credits, pot_raise)
values ('31111111-1111-1111-1111-111111111111', '733-733', 'ffa', 'host', 'playing', '41111111-1111-1111-1111-111111111111', 0, 'answering', 'host', 3, 'free-for-all', 'classic', array['liar','exposer','storyteller'], '{"host":100,"maya":100,"rio":100}', '{"bounty":0,"raises":0,"escrow":{},"status":"open"}');
insert into public.players (game_id, wallet_address, display_name) values
  ('31111111-1111-1111-1111-111111111111', 'host', 'host'),
  ('31111111-1111-1111-1111-111111111111', 'maya', 'maya'),
  ('31111111-1111-1111-1111-111111111111', 'rio', 'rio');
do $$
declare
  saved jsonb;
begin
  saved := public.pass_and_advance('31111111-1111-1111-1111-111111111111', 'host', '41111111-1111-1111-1111-111111111111', 0, 'maya', 3, 1, 'next', 'liar');
  if (select game_phase from public.games where id = '31111111-1111-1111-1111-111111111111') <> 'liar-discuss' then
    raise exception 'FFA pass did not enter liar-discuss';
  end if;
  if (select phase_deadline_at from public.games where id = '31111111-1111-1111-1111-111111111111') is null then
    raise exception 'FFA liar pass left a null deadline';
  end if;
  if (select liar_wallet from public.liar_secrets where game_id = '31111111-1111-1111-1111-111111111111' and round = 1) is null then
    raise exception 'FFA liar pass left a null secret liar';
  end if;
  if (select ffa_bag from public.games where id = '31111111-1111-1111-1111-111111111111') <> array['exposer','storyteller'] then
    raise exception 'FFA bag was not consumed';
  end if;
  if saved->'pot_raise'->>'status' <> 'open' then
    raise exception 'nonterminal pass returned a closed pot';
  end if;
end $$;

-- P0.5 late question vote from an earlier round is rejected.
insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase)
values ('51111111-1111-1111-1111-111111111111', '755-755', 'vote', 'host', 'playing', '61111111-1111-1111-1111-111111111111', 1, 'voting-question');
insert into public.question_submissions (game_id, match_id, round, submitter_wallet, question_text)
values ('51111111-1111-1111-1111-111111111111', '61111111-1111-1111-1111-111111111111', 0, 'maya', 'old round');
do $$
begin
  begin
    perform public.cast_question_vote(
      '51111111-1111-1111-1111-111111111111',
      0,
      'host',
      (select id from public.question_submissions where game_id = '51111111-1111-1111-1111-111111111111' limit 1)
    );
    raise exception 'late vote was accepted';
  exception when others then
    if sqlerrm = 'late vote was accepted' then raise; end if;
  end;
end $$;

-- P0.6 concurrent room creation keeps one active room per card.
insert into public.tap_reservations (id, expires_at) values
  ('71111111-1111-1111-1111-111111111111', now() + interval '10 minutes'),
  ('71111111-1111-1111-1111-111111111112', now() + interval '10 minutes');
select public.create_card_room('71111111-1111-1111-1111-111111111111', '04BBBBBBBBBBBB', 'host', 'host', 'classic', 'mild', '801-801');
select public.create_card_room('71111111-1111-1111-1111-111111111112', '04BBBBBBBBBBBB', 'maya', 'maya', 'classic', 'mild', '802-802');
do $$
begin
  if (select count(*) from public.games where card_uid = '04BBBBBBBBBBBB' and status in ('waiting', 'playing', 'voting')) <> 1 then
    raise exception 'concurrent taps created two rooms';
  end if;
  if (select count(*) from public.players where wallet_address = 'maya' and game_id in (select id from public.games where card_uid = '04BBBBBBBBBBBB')) <> 1 then
    raise exception 'second tap was not seated in the winning room';
  end if;
end $$;

-- P0.8 history stores match_id.
insert into public.games (id, room_code, room_name, host_wallet, status, match_id)
values ('81111111-1111-1111-1111-111111111111', '788-788', 'hist', 'alice', 'gameover', '91111111-1111-1111-1111-111111111111');
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, games_played, tables_played, uses, game_key, chain_status, mint_address)
values ('hist-card', '7008', 'crack', 'alice', 'test', 0, 0, 0, false, 'minted', 'mint-hist');
select public.claim_draw('91111111-1111-1111-1111-111111111111', '81111111-1111-1111-1111-111111111111', 'hist-card', 'seed', 'maya', 'lease-1');
update public.powerup_draws set transfer_sig = 'hist-sig', transfer_confirmed_at = now() where card_id = 'hist-card';
select public.finalize_transfer('91111111-1111-1111-1111-111111111111', 'hist-card', 'maya', 'hist-sig', 'lease-1');
do $$
begin
  if (select match_id from public.powerup_history where card_id = 'hist-card' and event = 'transfer') is distinct from '91111111-1111-1111-1111-111111111111' then
    raise exception 'transfer history is missing match_id';
  end if;
end $$;
