-- Round 5 regressions that do not need a browser.
do $$
declare
  credits jsonb;
  first jsonb;
  second jsonb;
begin
  insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, num_questions, player_credits, pot_raise)
  values ('dddddddd-dddd-dddd-dddd-dddddddddddd', '909-909', 'pass', 'host', 'playing', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 2, 'answering', 'host', 3, '{"host":100}', '{"bounty":0,"raises":0,"escrow":{},"status":"open"}');
  first := public.pass_and_advance('dddddddd-dddd-dddd-dddd-dddddddddddd', 'host', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 2, 'maya', 3, 4, 'next prompt', 'classic');
  second := public.pass_and_advance('dddddddd-dddd-dddd-dddd-dddddddddddd', 'host', 'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', 2, 'maya', 3, 4, 'next prompt', 'classic');
  select player_credits into credits from public.games where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd';
  if (credits->>'host')::int <> 90 then raise exception 'final pass charged %', credits->>'host'; end if;
  if (second->>'replay') is distinct from 'true' and second <> first then raise exception 'retry did not replay'; end if;
  if (select status from public.games where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd') <> 'gameover' then raise exception 'final pass did not end the game'; end if;
  if (select pot_raise->>'status' from public.games where id = 'dddddddd-dddd-dddd-dddd-dddddddddddd') <> 'closed' then raise exception 'final pot reopened'; end if;
end $$;

do $$
begin
  if has_function_privilege('anon', 'public.claim_draw(uuid,uuid,text,text,text,text)', 'execute') then
    raise exception 'anon can execute claim_draw';
  end if;
  if has_function_privilege('anon', 'public.finalize_transfer(uuid,text,text,text,text)', 'execute') then
    raise exception 'anon can execute finalize_transfer';
  end if;
  if has_function_privilege('anon', 'public.recover_abandoned_matches()', 'execute') then
    raise exception 'anon can execute recover_abandoned_matches';
  end if;
end $$;
