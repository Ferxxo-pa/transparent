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
  -- Round 17 closed every game RPC to browser roles. The allowlist is empty.
  allowed text[] := array[]::text[];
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
