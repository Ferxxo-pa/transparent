-- Round 21: concurrent waiting-room creates cannot exceed the cap.

do $$
begin
  if has_function_privilege('anon', 'public.create_waiting_game(text, jsonb)', 'execute')
     or has_function_privilege('authenticated', 'public.create_waiting_game(text, jsonb)', 'execute')
     or has_function_privilege('anon', 'public.take_rate_limit(text, integer, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.take_rate_limit(text, integer, integer)', 'execute')
     or has_function_privilege('anon', 'public.cast_stake_vote_server(uuid, text, text, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.cast_stake_vote_server(uuid, text, text, integer)', 'execute') then
    raise exception 'browser role can execute a round 21 function';
  end if;
end $$;

delete from public.games where host_wallet = 'Round21HostWallet111111111111111';

-- Five overlapping creates for one host must leave at most three waiting rooms.
do $$
declare
  i integer;
begin
  for i in 1..5 loop
    begin
      perform public.create_waiting_game(
        'Round21HostWallet111111111111111',
        jsonb_build_object('room_code', 'r21-' || i::text, 'room_name', 'Race', 'question_mode', 'classic')
      );
    exception when others then
      null;
    end;
  end loop;
end $$;

do $$
declare
  waiting_count integer;
begin
  select count(*) into waiting_count
    from public.games
   where host_wallet = 'Round21HostWallet111111111111111' and status = 'waiting';
  if waiting_count > 3 then
    raise exception 'waiting room cap allowed % rooms', waiting_count;
  end if;
  if waiting_count <> 3 then
    raise exception 'waiting room cap stored % rooms', waiting_count;
  end if;
end $$;
