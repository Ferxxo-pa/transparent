-- Round 9 real-PG regressions.

-- Grants: anon can read games without extra smoke grants.
do $$
begin
  if not has_table_privilege('anon', 'public.games', 'select') then
    raise exception 'anon is missing select on games';
  end if;
  if not has_table_privilege('anon', 'public.players', 'insert') then
    raise exception 'anon is missing insert on players';
  end if;
  if not has_table_privilege('anon', 'public.powerup_cards', 'select') then
    raise exception 'anon is missing select on powerup_cards';
  end if;
  if not has_table_privilege('service_role', 'public.powerup_receipts', 'select') then
    raise exception 'service_role is missing select on powerup_receipts';
  end if;
  if not has_table_privilege('service_role', 'public.powerup_draws', 'update') then
    raise exception 'service_role is missing update on powerup_draws';
  end if;
end $$;

-- First finder is set when a claim finishes.
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address, nfc_serial)
values ('r9-find', '9101', 'double', 'unclaimed', 'founder', false, 'minted', 'mint-r9-find', '04EEEEEEEEEEEE');
select public.begin_powerup_claim('04EEEEEEEEEEEE', 'finder');
select public.finish_powerup_claim((select id from public.powerup_claims where card_id = 'r9-find' order by created_at desc limit 1), 'find-sig');
do $$
begin
  if (select first_finder from public.powerup_cards where id = 'r9-find') <> 'finder' then
    raise exception 'first finder was not recorded';
  end if;
end $$;

-- Liar votes are rejected after the game ends.
insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase)
values ('a9111111-1111-1111-1111-111111111111', '911-911', 'liar-end', 'hosthost', 'gameover', 'b9111111-1111-1111-1111-111111111111', 0, 'liar-vote');
insert into public.players (game_id, wallet_address, display_name) values
  ('a9111111-1111-1111-1111-111111111111', 'hosthost', 'host'),
  ('a9111111-1111-1111-1111-111111111111', 'mayamaya', 'maya');
insert into public.player_sessions (game_id, wallet, token)
values ('a9111111-1111-1111-1111-111111111111', 'hosthost', 'liar-end-token-16');
do $$
begin
  begin
    perform public.cast_liar_vote('a9111111-1111-1111-1111-111111111111', 'liar-end-token-16', 'mayamaya');
    raise exception 'terminal liar vote accepted';
  exception when others then
    if sqlerrm = 'terminal liar vote accepted' then raise; end if;
  end;
end $$;

-- Finalize cannot record ownership without confirmed state.
insert into public.games (id, room_code, room_name, host_wallet, status, match_id)
values ('a9211111-1111-1111-1111-111111111111', '912-912', 'fin', 'alice', 'gameover', 'b9211111-1111-1111-1111-111111111111');
insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address)
values ('r9-fin', '9102', 'reverse', 'alice', 'test', false, 'minted', 'mint-r9-fin');
select public.claim_draw('b9211111-1111-1111-1111-111111111111', 'a9211111-1111-1111-1111-111111111111', 'r9-fin', 'seed', 'maya', 'lease-r9');
update public.powerup_draws set transfer_sig = 'stored-sig' where card_id = 'r9-fin';
do $$
begin
  begin
    perform public.finalize_transfer('b9211111-1111-1111-1111-111111111111', 'r9-fin', 'maya', 'stored-sig', 'lease-r9');
    raise exception 'unconfirmed finalize succeeded';
  exception when others then
    if sqlerrm = 'unconfirmed finalize succeeded' then raise; end if;
  end;
  if (select owner_wallet from public.powerup_cards where id = 'r9-fin') <> 'alice' then
    raise exception 'unconfirmed finalize changed owner';
  end if;
end $$;
