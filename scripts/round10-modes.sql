-- Two-round regression for rooms created the way the browser creates them.

do $$
declare
  modes text[] := array['classic', 'exposer', 'storyteller', 'liar', 'free-for-all'];
  aliases text[] := array['classic', 'hot-take', 'storyteller', 'liar', 'custom'];
  mode text;
  stored text;
  gid uuid;
  mid uuid;
  n integer := 0;
  expected text;
begin
  foreach mode in array modes loop
    n := n + 1;
    stored := aliases[n];
    gid := ('c1000000-0000-0000-0000-00000000000' || n)::uuid;
    insert into public.games (id, room_code, room_name, host_wallet, status, question_mode, spice, num_questions)
    values (gid, '93' || n || '-93' || n, mode, 'hosthost', 'waiting', mode, 'mild', 3);
    insert into public.players (game_id, wallet_address, display_name) values
      (gid, 'hosthost', 'host'),
      (gid, 'mayamaya', 'maya');
    mid := public.start_table(gid, 'hosthost', 3);
    perform public.initialize_next_round(gid, mid, 0, 'hosthost', true);
    if mode = 'exposer' and (select current_round_mode from public.games where id = gid) <> 'exposer' then
      raise exception 'browser exposer room did not start exposer';
    end if;
    if mode = 'free-for-all' and (select question_mode from public.games where id = gid) <> 'free-for-all' then
      raise exception 'browser free-for-all room lost its mode';
    end if;
    if mode = 'classic' and (select current_round_mode from public.games where id = gid) <> 'classic' then
      raise exception 'classic room did not start classic';
    end if;
    if mode = 'storyteller' and (select current_round_mode from public.games where id = gid) <> 'storyteller' then
      raise exception 'storyteller room did not start storyteller';
    end if;
    if mode = 'liar' and (select current_round_mode from public.games where id = gid) <> 'liar' then
      raise exception 'liar room did not start liar';
    end if;
    perform public.initialize_next_round(gid, mid, 0, 'mayamaya', false);
    if (select current_round from public.games where id = gid) <> 1 then
      raise exception '% did not reach round two', mode;
    end if;
    if mode = 'exposer' and (select current_round_mode from public.games where id = gid) <> 'exposer' then
      raise exception 'exposer became % in round two', (select current_round_mode from public.games where id = gid);
    end if;
    if mode = 'free-for-all' and (select question_mode from public.games where id = gid) <> 'free-for-all' then
      raise exception 'free-for-all became classic in round two';
    end if;
    if mode = 'storyteller' and (select current_round_mode from public.games where id = gid) <> 'storyteller' then
      raise exception 'storyteller became classic in round two';
    end if;
    if mode = 'liar' and (select current_round_mode from public.games where id = gid) <> 'liar' then
      raise exception 'liar became classic in round two';
    end if;

    -- Legacy alias rooms still initialize to the canonical mode.
    gid := ('c2000000-0000-0000-0000-00000000000' || n)::uuid;
    insert into public.games (id, room_code, room_name, host_wallet, status, question_mode, spice, num_questions)
    values (gid, '94' || n || '-94' || n, stored, 'hosthost', 'waiting', stored, 'mild', 3);
    insert into public.players (game_id, wallet_address, display_name) values
      (gid, 'hosthost', 'host'),
      (gid, 'mayamaya', 'maya');
    mid := public.start_table(gid, 'hosthost', 3);
    perform public.initialize_next_round(gid, mid, 0, 'hosthost', true);
    expected := public.canonical_question_mode(stored);
    if (select question_mode from public.games where id = gid) <> expected then
      raise exception 'alias % was not normalized', stored;
    end if;
    perform public.initialize_next_round(gid, mid, 0, 'mayamaya', false);
    if expected = 'exposer' and (select current_round_mode from public.games where id = gid) <> 'exposer' then
      raise exception 'legacy exposer alias became classic in round two';
    end if;
    if expected = 'free-for-all' and (select question_mode from public.games where id = gid) <> 'free-for-all' then
      raise exception 'legacy free-for-all alias became classic in round two';
    end if;
  end loop;
end $$;
