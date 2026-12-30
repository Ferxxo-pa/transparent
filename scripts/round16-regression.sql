-- Round 16: every public table has RLS, and browser roles cannot execute
-- SECURITY DEFINER functions unless the function is on the explicit allowlist.

do $$
declare
  missing text;
begin
  select string_agg(c.relname, ', ' order by c.relname) into missing
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity;
  if missing is not null then
    raise exception 'RLS is off on %', missing;
  end if;
end $$;

do $$
declare
  rec record;
  -- Browser-callable game RPCs. Each stays public because the web client calls it
  -- with the anon key, and the function binds the wallet, hot seat, or session token.
  allowed text[] := array[
    'cast_liar_vote',              -- session token
    'cast_question_vote',          -- seated voter
    'collect_offer',               -- hot-seat wallet
    'get_liar_role',               -- session token
    'get_storyteller_choice',      -- session token; 2-arg overload is dropped
    'increment_question_votes',    -- open question-vote phase only
    'initialize_next_round',       -- current match id
    'issue_player_session',        -- seated wallet
    'offer_pot',                   -- seated wallet
    'pass_and_advance',            -- hot-seat wallet via pass_question
    'put_storyteller_secret',      -- hot-seat wallet
    'request_card_join',           -- open game and wallet
    'reset_match',                 -- finished game only
    'reveal_and_score_liar',       -- session token
    'reveal_and_score_storyteller',-- session token
    'start_liar_round',            -- session token
    'start_table'                  -- seated hot seat
  ];
begin
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'get_storyteller_choice') <> 1 then
    raise exception 'get_storyteller_choice must have exactly one signature';
  end if;
  for rec in
    select p.oid, p.proname, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prosecdef
  loop
    if rec.proname = any(allowed) then
      if not has_function_privilege('anon', rec.oid, 'execute') then
        raise exception 'anon cannot execute browser RPC %', rec.proname;
      end if;
      continue;
    end if;
    if has_function_privilege('anon', rec.oid, 'execute')
       or has_function_privilege('authenticated', rec.oid, 'execute') then
      raise exception 'browser role can execute security definer %.%', rec.proname, rec.args;
    end if;
  end loop;
end $$;

do $$
begin
  if has_table_privilege('anon', 'public.game_keys', 'select')
     or has_table_privilege('anon', 'public.privy_wallets', 'select')
     or has_table_privilege('anon', 'public.powerup_claims', 'select')
     or has_table_privilege('anon', 'public.tap_reservations', 'select')
     or has_table_privilege('anon', 'public.classic_questions', 'select')
     or has_table_privilege('anon', 'public.mode_prompts', 'select')
     or has_table_privilege('anon', 'public.pass_results', 'select')
     or has_table_privilege('anon', 'public.scheduler_runs', 'select') then
    raise exception 'anon can still read a private table';
  end if;
end $$;
