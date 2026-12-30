-- Real-PG lifecycle with a simulated chain ledger.
-- One card is claimed, played, deposited, circulated, recovered after an
-- interrupted confirmation, and played again by the new owner.

create temporary table if not exists sim_chain (
  mint text primary key,
  owner text not null,
  signature text,
  confirmed boolean not null default false
);

insert into public.powerup_cards (id, serial, kind, owner_wallet, edition, game_key, chain_status, mint_address, nfc_serial)
values ('life-card', '9009', 'reverse', 'unclaimed', 'founder', false, 'minted', 'mint-life', '04DDDDDDDDDDDD')
on conflict (id) do update set owner_wallet = 'unclaimed', mint_address = 'mint-life';
insert into sim_chain (mint, owner) values ('mint-life', 'custody')
on conflict (mint) do update set owner = 'custody', signature = null, confirmed = false;

-- Claim from custody.
select public.begin_powerup_claim('04DDDDDDDDDDDD', 'lifealice');
update sim_chain set owner = 'lifealice', signature = 'claim-sig', confirmed = true where mint = 'mint-life';
select public.finish_powerup_claim((select id from public.powerup_claims where card_id = 'life-card' and wallet = 'lifealice' order by created_at desc limit 1), 'claim-sig');

insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, powerup_state, pot_raise)
values ('d9111111-1111-1111-1111-111111111111', '919-919', 'life', 'lifealice', 'playing', 'e9111111-1111-1111-1111-111111111111', 0, 'answering', 'lifealice', '{"roster":["lifealice","lifemaya","liferio"],"hands":{"lifealice":[{"id":"life-card"}]},"plays":[]}', '{"bounty":0,"raises":0,"escrow":{},"status":"open"}');
insert into public.players (game_id, wallet_address, display_name) values
  ('d9111111-1111-1111-1111-111111111111', 'lifealice', 'lifealice'),
  ('d9111111-1111-1111-1111-111111111111', 'lifemaya', 'lifemaya'),
  ('d9111111-1111-1111-1111-111111111111', 'liferio', 'liferio');

do $$
declare
  claim public.powerup_claims%rowtype;
begin
  if (select owner_wallet from public.powerup_cards where id = 'life-card') <> 'lifealice' then raise exception 'claim owner'; end if;
  if (select owner from sim_chain where mint = 'mint-life') <> 'lifealice' then raise exception 'claim chain owner'; end if;

  perform public.register_play_intent('life-play', 'd9111111-1111-1111-1111-111111111111', 'life-card', 'lifealice', 0);
  perform public.record_play_signature('life-play', 'deposit-sig');
  update sim_chain set owner = 'escrow', signature = 'deposit-sig', confirmed = true where mint = 'mint-life';
  perform public.accept_play('life-play', 'd9111111-1111-1111-1111-111111111111', 'life-card', 'lifealice', 0, 'reverse', 'deposit-sig');
  if (select count(*) from public.powerup_plays where card_id = 'life-card' and match_id = 'e9111111-1111-1111-1111-111111111111') <> 1 then
    raise exception 'deposit was not applied';
  end if;

  perform public.claim_draw('e9111111-1111-1111-1111-111111111111', 'd9111111-1111-1111-1111-111111111111', 'life-card', 'seed', 'lifemaya', 'lease-life');
  update public.powerup_draws set transfer_sig = 'xfer-sig' where card_id = 'life-card';
  -- Interrupted confirmation: signature stored, chain not yet moved, finalize must fail closed.
  begin
    perform public.finalize_transfer('e9111111-1111-1111-1111-111111111111', 'life-card', 'lifemaya', 'other-sig', 'lease-life');
    raise exception 'unconfirmed transfer finalized';
  exception when others then
    if sqlerrm = 'unconfirmed transfer finalized' then raise; end if;
  end;
  if (select owner_wallet from public.powerup_cards where id = 'life-card') <> 'lifealice' then raise exception 'interrupted transfer changed owner'; end if;

  update sim_chain set owner = 'lifemaya', signature = 'xfer-sig', confirmed = true where mint = 'mint-life';
  perform public.finalize_transfer('e9111111-1111-1111-1111-111111111111', 'life-card', 'lifemaya', 'xfer-sig', 'lease-life');
  if (select owner_wallet from public.powerup_cards where id = 'life-card') <> 'lifemaya' then raise exception 'circulation owner'; end if;
  if (select owner from sim_chain where mint = 'mint-life') <> 'lifemaya' then raise exception 'circulation chain owner'; end if;
  if (select count(*) from public.powerup_history where card_id = 'life-card' and match_id = 'e9111111-1111-1111-1111-111111111111' and to_wallet = 'lifemaya') <> 1 then
    raise exception 'circulation history';
  end if;

  perform public.mark_game_server();
  update public.games set match_id = 'e9211111-1111-1111-1111-111111111111', current_round = 0, status = 'playing', game_phase = 'answering', current_hot_seat_player = 'lifemaya',
    powerup_state = '{"roster":["lifealice","lifemaya","liferio"],"hands":{"lifemaya":[{"id":"life-card"}]},"plays":[]}'
    where id = 'd9111111-1111-1111-1111-111111111111';
  perform public.register_play_intent('life-replay', 'd9111111-1111-1111-1111-111111111111', 'life-card', 'lifemaya', 0);
  perform public.record_play_signature('life-replay', 'replay-sig');
  update sim_chain set owner = 'escrow', signature = 'replay-sig', confirmed = true where mint = 'mint-life';
  perform public.accept_play('life-replay', 'd9111111-1111-1111-1111-111111111111', 'life-card', 'lifemaya', 0, 'reverse', 'replay-sig');
  if (select count(*) from public.powerup_plays where card_id = 'life-card' and player_wallet = 'lifemaya') <> 1 then
    raise exception 'new owner did not replay the card';
  end if;
  if (select owner from sim_chain where mint = 'mint-life') <> 'escrow' then raise exception 'replay deposit owner'; end if;
end $$;
