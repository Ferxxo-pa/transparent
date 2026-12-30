-- Round 14: service-role SECURITY DEFINER functions stay closed to browser roles.
do $$
declare
  fn text;
  names text[] := array[
    'public.store_return_attempt(text,text,text,text,bigint)',
    'public.replace_return_attempt(text,text,text,text,text,bigint)',
    'public.note_recovery_failure(text,text)',
    'public.claim_settlement(uuid,uuid,text)',
    'public.finish_circulation(uuid,uuid,text,jsonb,text)',
    'public.begin_powerup_claim(text,text,boolean)'
  ];
begin
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'store_return_attempt') <> 1 then
    raise exception 'store_return_attempt must have exactly one signature';
  end if;
  foreach fn in array names loop
    if has_function_privilege('anon', fn, 'execute') then
      raise exception 'anon can execute %', fn;
    end if;
    if has_function_privilege('authenticated', fn, 'execute') then
      raise exception 'authenticated can execute %', fn;
    end if;
    if not has_function_privilege('service_role', fn, 'execute') then
      raise exception 'service_role cannot execute %', fn;
    end if;
  end loop;
end $$;

-- Every SECURITY DEFINER function that is not a player-facing game RPC or trigger
-- must stay closed to anon and authenticated.
do $$
declare
  rec record;
  allowed text[] := array[
    'advance_phase_server',
    'begin_match',
    'cast_liar_vote',
    'cast_question_vote',
    'collect_offer',
    'get_liar_role',
    'get_storyteller_choice',
    'increment_question_votes',
    'initialize_next_round',
    'issue_player_session',
    'offer_pot',
    'pass_and_advance',
    'pass_question',
    'protect_game_columns',
    'protect_player_columns',
    'provision_founder_powerups',
    'put_storyteller_secret',
    'request_card_join',
    'reset_match',
    'reveal_and_score_liar',
    'reveal_and_score_storyteller',
    'start_liar_round',
    'start_table'
  ];
begin
  for rec in
    select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    if rec.proname = any(allowed) then
      continue;
    end if;
    if has_function_privilege('anon', rec.oid, 'execute')
       or has_function_privilege('authenticated', rec.oid, 'execute') then
      raise exception 'browser role can execute security definer %.%', rec.proname, rec.args;
    end if;
  end loop;
end $$;

-- A pending circulation write must not erase plays that landed after a stale read.
do $$
declare
  plays jsonb;
begin
  delete from public.powerup_receipts where id = 'r14-play';
  delete from public.powerup_cards where id = 'r14-card';
  delete from public.games where id = 'd1411111-1111-1111-1111-111111111111' or room_code = '941-941';
  insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, powerup_state, pot_raise)
  values (
    'd1411111-1111-1111-1111-111111111111',
    '941-941',
    'r14',
    'host14',
    'gameover',
    'e1411111-1111-1111-1111-111111111111',
    0,
    'answering',
    '{"roster":["a","b","c"],"plays":[{"cardId":"r14-card","playerWallet":"a","kind":"reverse"}],"hands":{}}',
    '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'
  );
  insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address, nfc_serial, first_finder)
  values ('r14-card', '9411', 'reverse', 'a', 'founder', false, 'minted', 'mint-r14', '04AAAAAAAAAA14', 'a');
  insert into public.powerup_receipts (id, game_id, match_id, card_id, player_wallet, round, accepted, deposit_state)
  values ('r14-play', 'd1411111-1111-1111-1111-111111111111', 'e1411111-1111-1111-1111-111111111111', 'r14-card', 'a', 0, true, 'applied');
  if not public.claim_settlement('d1411111-1111-1111-1111-111111111111', 'e1411111-1111-1111-1111-111111111111', 'owner-r14') then
    raise exception 'settlement lock failed';
  end if;
  if public.finish_circulation(
    'd1411111-1111-1111-1111-111111111111',
    'e1411111-1111-1111-1111-111111111111',
    'owner-r14',
    '{"roster":["a","b","c"],"plays":[],"hands":{}}'::jsonb,
    'gameover'
  ) then
    raise exception 'circulation finished without a confirmed draw';
  end if;
  select powerup_state->'plays' into plays from public.games where id = 'd1411111-1111-1111-1111-111111111111';
  if plays is null or jsonb_array_length(plays) <> 1 then
    raise exception 'pending circulation erased the landed play';
  end if;
end $$;
