-- Fresh-install smoke: create, join, ready, start, answer. Runs as anon.
grant usage on schema public to anon, authenticated;
grant select, insert, update on public.games, public.players, public.votes to anon, authenticated;
grant execute on function public.begin_match(uuid) to anon, authenticated;
grant execute on function public.collect_offer(uuid, text, uuid, integer) to anon, authenticated;

set role anon;
select set_config('request.jwt.claim.role', 'anon', false);

insert into public.games (id, room_code, room_name, host_wallet, status)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '222-222', 'smoke', 'host', 'waiting');
insert into public.players (game_id, wallet_address, display_name) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'host', 'host'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'maya', 'maya');
update public.players set is_ready = true where game_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

select public.start_table('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'host', 3);

insert into public.votes (game_id, match_id, round, voter_wallet, vote)
select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', match_id, 0, 'maya', 'transparent'
from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

do $$
declare
  mid uuid;
begin
  select match_id into mid from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  perform public.collect_offer('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'host', mid, 0);
  if (select game_phase from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa') <> 'cross-exam' then
    raise exception 'collect did not advance the phase';
  end if;
end $$;

reset role;
