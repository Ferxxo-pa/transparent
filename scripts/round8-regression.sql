-- Round 8 real-PG regressions.

-- P0.1 each power-up accepts once and a retry does not apply a second effect.
do $$
declare
  v_first jsonb;
  v_second jsonb;
begin
  insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, pot_raise, powerup_state)
  values
    ('a1111111-1111-1111-1111-111111111111', '811-811', 'rev', 'alice', 'playing', 'b1111111-1111-1111-1111-111111111111', 0, 'answering', 'alice', '{"bounty":0,"raises":0,"escrow":{},"status":"open"}', '{"roster":["alice","maya","rio"],"hands":{"alice":[{"id":"r8-reverse"}]},"plays":[]}'),
    ('a2111111-1111-1111-1111-111111111111', '812-812', 'dbl', 'alice', 'playing', 'b2111111-1111-1111-1111-111111111111', 0, 'answering', 'alice', '{"bounty":20,"raises":0,"escrow":{},"status":"open"}', '{"roster":["alice","maya","rio"],"hands":{"alice":[{"id":"r8-double"}]},"plays":[]}'),
    ('a3111111-1111-1111-1111-111111111111', '813-813', 'crk', 'alice', 'playing', 'b3111111-1111-1111-1111-111111111111', 0, 'cross-exam', 'alice', '{"bounty":0,"raises":0,"escrow":{},"status":"open"}', '{"roster":["alice","maya","rio"],"hands":{"alice":[{"id":"r8-crack"}]},"plays":[]}');
  insert into public.players (game_id, wallet_address, display_name) values
    ('a1111111-1111-1111-1111-111111111111', 'alice', 'alice'),
    ('a2111111-1111-1111-1111-111111111111', 'alice', 'alice'),
    ('a3111111-1111-1111-1111-111111111111', 'alice', 'alice');
  insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address) values
    ('r8-reverse', '8101', 'reverse', 'alice', 'test', false, 'minted', 'mint-r8-reverse'),
    ('r8-double', '8102', 'double', 'alice', 'test', false, 'minted', 'mint-r8-double'),
    ('r8-crack', '8103', 'crack', 'alice', 'test', false, 'minted', 'mint-r8-crack');

  perform public.register_play_intent('r8-rev', 'a1111111-1111-1111-1111-111111111111', 'r8-reverse', 'alice', 0);
  perform public.record_play_signature('r8-rev', 'sig-rev');
  v_first := public.accept_play('r8-rev', 'a1111111-1111-1111-1111-111111111111', 'r8-reverse', 'alice', 0, 'double', 'sig-rev');
  v_second := public.accept_play('r8-rev', 'a1111111-1111-1111-1111-111111111111', 'r8-reverse', 'alice', 0, 'reverse', 'sig-rev');
  if (select count(*) from public.powerup_plays where card_id = 'r8-reverse') <> 1 then raise exception 'reverse play count'; end if;
  if (select count(*) from public.powerup_receipts where id = 'r8-rev' and accepted) <> 1 then raise exception 'reverse receipt'; end if;
  if (select current_hot_seat_player from public.games where id = 'a1111111-1111-1111-1111-111111111111') = 'alice' then raise exception 'reverse had no effect'; end if;

  perform public.register_play_intent('r8-dbl', 'a2111111-1111-1111-1111-111111111111', 'r8-double', 'alice', 0);
  perform public.record_play_signature('r8-dbl', 'sig-dbl');
  perform public.accept_play('r8-dbl', 'a2111111-1111-1111-1111-111111111111', 'r8-double', 'alice', 0, 'reverse', 'sig-dbl');
  perform public.accept_play('r8-dbl', 'a2111111-1111-1111-1111-111111111111', 'r8-double', 'alice', 0, 'double', 'sig-dbl');
  if (select pot_raise->>'bounty' from public.games where id = 'a2111111-1111-1111-1111-111111111111') <> '40' then raise exception 'double effect'; end if;
  if (select count(*) from public.powerup_plays where card_id = 'r8-double') <> 1 then raise exception 'double play count'; end if;

  perform public.register_play_intent('r8-crk', 'a3111111-1111-1111-1111-111111111111', 'r8-crack', 'alice', 0);
  perform public.record_play_signature('r8-crk', 'sig-crk');
  perform public.accept_play('r8-crk', 'a3111111-1111-1111-1111-111111111111', 'r8-crack', 'alice', 0, 'crack', 'sig-crk');
  perform public.accept_play('r8-crk', 'a3111111-1111-1111-1111-111111111111', 'r8-crack', 'alice', 0, 'crack', 'sig-crk');
  if (select count(*) from public.powerup_plays where card_id = 'r8-crack') <> 1 then raise exception 'crack play count'; end if;
  if (select count(*) from public.powerup_receipts where id = 'r8-crk' and accepted and deposit_state = 'applied') <> 1 then raise exception 'crack receipt'; end if;
end $$;

-- P0.3 later match and changed mint are rejected. Unsigned receipts can be cancelled. Signature is immutable.
do $$
begin
  insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, powerup_state)
  values ('a4111111-1111-1111-1111-111111111111', '814-814', 'imm', 'alice', 'playing', 'b4111111-1111-1111-1111-111111111111', 0, 'answering', 'alice', '{"roster":["alice","maya","rio"],"hands":{"alice":[{"id":"r8-imm"}]},"plays":[]}');
  insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address)
  values ('r8-imm', '8104', 'reverse', 'alice', 'test', false, 'minted', 'mint-r8-imm');
  perform public.register_play_intent('r8-imm', 'a4111111-1111-1111-1111-111111111111', 'r8-imm', 'alice', 0);
  perform public.record_play_signature('r8-imm', 'sig-imm');
  begin
    perform public.record_play_signature('r8-imm', 'sig-other');
    raise exception 'signature changed';
  exception when others then
    if sqlerrm = 'signature changed' then raise; end if;
  end;
  perform public.mark_game_server();
  update public.games set match_id = 'b5111111-1111-1111-1111-111111111111' where id = 'a4111111-1111-1111-1111-111111111111';
  if (public.accept_play('r8-imm', 'a4111111-1111-1111-1111-111111111111', 'r8-imm', 'alice', 0, 'reverse', 'sig-imm')->>'return') is distinct from 'true' then
    raise exception 'later match accepted';
  end if;
  if (select accepted from public.powerup_receipts where id = 'r8-imm') then
    raise exception 'later match accepted';
  end if;
  if (select deposit_state from public.powerup_receipts where id = 'r8-imm') <> 'return_pending' then
    raise exception 'later match did not persist a return obligation';
  end if;
  perform public.mark_game_server();
  update public.games set match_id = 'b4111111-1111-1111-1111-111111111111' where id = 'a4111111-1111-1111-1111-111111111111';
  update public.powerup_cards set mint_address = 'mint-changed' where id = 'r8-imm';
  begin
    perform public.accept_play('r8-imm', 'a4111111-1111-1111-1111-111111111111', 'r8-imm', 'alice', 0, 'reverse', 'sig-imm');
    raise exception 'changed mint accepted';
  exception when others then
    if sqlerrm = 'changed mint accepted' then raise; end if;
  end;
  insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, powerup_state)
  values ('a5111111-1111-1111-1111-111111111111', '815-815', 'uns', 'alice2', 'playing', 'b6111111-1111-1111-1111-111111111111', 0, 'answering', '{"roster":["alice2","maya","rio"],"hands":{"alice2":[{"id":"r8-uns"}]},"plays":[]}');
  insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address)
  values ('r8-uns', '8105', 'reverse', 'alice2', 'test', false, 'minted', 'mint-r8-uns');
  perform public.register_play_intent('r8-uns', 'a5111111-1111-1111-1111-111111111111', 'r8-uns', 'alice2', 0);
  if (select count(*) from public.powerup_receipts where id = 'r8-uns') <> 1 then raise exception 'unsigned receipt was not created'; end if;
  perform public.cancel_unsigned_intent('r8-uns', 'alice2');
  if (select deposit_state from public.powerup_receipts where id = 'r8-uns') <> 'returned' then raise exception 'unsigned cancel failed'; end if;
  begin
    perform public.record_play_signature('r8-uns', 'late-sig');
    raise exception 'returned receipt recorded a signature';
  exception when others then
    if sqlerrm = 'returned receipt recorded a signature' then raise; end if;
  end;
end $$;

-- P0.4 classic advances to a new question. Five modes initialize.
do $$
declare
  first_q text;
  second_q text;
  modes text[] := array['classic', 'exposer', 'storyteller', 'liar', 'free-for-all'];
  mode text;
  gid uuid;
  mid uuid;
  n integer := 0;
begin
  insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, question_mode, spice, current_question_text, current_question_index, used_question_indices, num_questions)
  values ('a6111111-1111-1111-1111-111111111111', '816-816', 'cls', 'host', 'playing', 'b7111111-1111-1111-1111-111111111111', 0, 'answering', 'host', 'classic', 'mild', 'old', 0, array[0], 3);
  insert into public.players (game_id, wallet_address, display_name) values
    ('a6111111-1111-1111-1111-111111111111', 'host', 'host'),
    ('a6111111-1111-1111-1111-111111111111', 'maya', 'maya');
  perform public.initialize_next_round('a6111111-1111-1111-1111-111111111111', 'b7111111-1111-1111-1111-111111111111', 0, 'maya', false);
  select current_question_text into first_q from public.games where id = 'a6111111-1111-1111-1111-111111111111';
  perform public.initialize_next_round('a6111111-1111-1111-1111-111111111111', 'b7111111-1111-1111-1111-111111111111', 1, 'host', false);
  select current_question_text into second_q from public.games where id = 'a6111111-1111-1111-1111-111111111111';
  if first_q is null or second_q is null or first_q = second_q or first_q = 'old' then raise exception 'classic question did not advance'; end if;

  foreach mode in array modes loop
    n := n + 1;
    gid := ('a7000000-0000-0000-0000-00000000000' || n)::uuid;
    mid := ('b7000000-0000-0000-0000-00000000000' || n)::uuid;
    insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, question_mode, spice, storyteller_prompt, ffa_bag, num_questions)
    values (gid, '82' || n || '-82' || n, mode, 'host', 'playing', mid, 0, 'answering', 'host', mode, 'mild', 'story leftover', case when mode = 'free-for-all' then array['classic'] else '{}' end, 3);
    insert into public.players (game_id, wallet_address, display_name) values (gid, 'host', 'host'), (gid, 'maya', 'maya'), (gid, 'rio', 'rio');
    perform public.initialize_next_round(gid, mid, 0, 'maya', false);
    if mode = 'classic' or mode = 'free-for-all' then
      if (select current_question_text from public.games where id = gid) in ('story leftover', '') then raise exception '% kept the wrong prompt', mode; end if;
      if (select current_round_mode from public.games where id = gid) <> 'classic' then raise exception '% did not enter classic', mode; end if;
    elsif mode = 'exposer' then
      if (select game_phase from public.games where id = gid) <> 'submitting-questions' then raise exception 'exposer phase'; end if;
    elsif mode = 'storyteller' then
      if (select game_phase from public.games where id = gid) <> 'storyteller-prep' then raise exception 'storyteller phase'; end if;
      if (select phase_deadline_at from public.games where id = gid) is null then raise exception 'storyteller deadline'; end if;
    elsif mode = 'liar' then
      if (select game_phase from public.games where id = gid) <> 'liar-discuss' then raise exception 'liar phase'; end if;
      if (select liar_wallet from public.liar_secrets where game_id = gid and round = 1) is null then raise exception 'liar secret'; end if;
    end if;
    perform public.mark_game_server();
    update public.games set game_phase = 'answering', current_hot_seat_player = 'maya', pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"open"}', player_credits = '{"maya":100}' where id = gid;
    perform public.pass_and_advance(gid, 'maya', mid, 1, 'rio', 4, 1, 'ignored', 'classic');
    if (select current_round from public.games where id = gid) <> 2 then raise exception '% pass did not advance', mode; end if;
  end loop;
end $$;

-- Terminal votes are rejected.
do $$
begin
  insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase)
  values ('a8111111-1111-1111-1111-111111111111', '818-818', 'term', 'host', 'gameover', 'b8111111-1111-1111-1111-111111111111', 0, 'voting-question');
  insert into public.question_submissions (game_id, match_id, round, submitter_wallet, question_text)
  values ('a8111111-1111-1111-1111-111111111111', 'b8111111-1111-1111-1111-111111111111', 0, 'maya', 'late');
  begin
    perform public.cast_question_vote('a8111111-1111-1111-1111-111111111111', 0, 'host', (select id from public.question_submissions where game_id = 'a8111111-1111-1111-1111-111111111111'));
    raise exception 'terminal vote accepted';
  exception when others then
    if sqlerrm = 'terminal vote accepted' then raise; end if;
  end;
  begin
    insert into public.votes (game_id, match_id, round, voter_wallet, vote)
    values ('a8111111-1111-1111-1111-111111111111', 'b8111111-1111-1111-1111-111111111111', 0, 'host', 'transparent');
    raise exception 'terminal honesty vote accepted';
  exception when others then
    if sqlerrm = 'terminal honesty vote accepted' then raise; end if;
  end;
end $$;

-- NFC reservation is one checked transaction.
insert into public.cards (id, serial, role, card_type, uid_hex, last_counter, status)
values ('c8000000-0000-0000-0000-000000000001', 'R8NFC', 'player', 'ntag424', '04CCCCCCCCCCCC', 1, 'unclaimed');
select public.reserve_card_tap('c8111111-1111-1111-1111-111111111111', '04CCCCCCCCCCCC', 2, 'picc', 'cmac', false);
do $$
begin
  if (select last_counter from public.cards where uid_hex = '04CCCCCCCCCCCC') <> 2 then raise exception 'counter did not advance'; end if;
  if not exists (select 1 from public.tap_reservations where id = 'c8111111-1111-1111-1111-111111111111') then raise exception 'reservation missing'; end if;
  begin
    perform public.reserve_card_tap('c8111111-1111-1111-1111-111111111112', '04CCCCCCCCCCCC', 2, 'picc', 'cmac', false);
    raise exception 'stale counter reserved';
  exception when others then
    if sqlerrm = 'stale counter reserved' then raise; end if;
  end;
end $$;

-- The fixture mint is not a real public key. Close the asserted return
-- obligation so later recovery runs are not blocked by this row.
update public.powerup_receipts
  set reconciled = true, deposit_state = 'returned', recovery_error = null
  where id = 'r8-imm';
