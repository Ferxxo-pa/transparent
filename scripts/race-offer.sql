-- Final offer versus collect/pass. Both take the games row lock.
insert into public.games (id, room_code, room_name, host_wallet, buy_in_lamports, status, game_phase, current_hot_seat_player, skip_mode, player_credits, pot_raise, match_id)
values (
  '11111111-1111-1111-1111-111111111111',
  '111-111',
  'race',
  'host',
  0,
  'playing',
  'answering',
  'hot',
  'degen',
  '{"hot":100,"maya":100,"devon":100}'::jsonb,
  '{"bounty":40,"raises":2,"escrow":{"maya":20,"devon":20},"status":"open"}'::jsonb,
  '22222222-2222-2222-2222-222222222222'
);

select public.offer_pot('11111111-1111-1111-1111-111111111111', 'maya', 20);
select public.collect_offer('11111111-1111-1111-1111-111111111111', 'hot');

do $$
begin
  begin
    perform public.offer_pot('11111111-1111-1111-1111-111111111111', 'devon', 20);
    raise exception 'closed pot accepted an offer';
  exception when others then
    if sqlerrm = 'closed pot accepted an offer' then raise; end if;
  end;
end $$;
