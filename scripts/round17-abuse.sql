-- Round 17: anon must not mint sessions or mutate a live game.
-- Each exploit is attempted as anon and must fail.

insert into public.games (id, room_code, room_name, host_wallet, status, match_id, current_round, game_phase, current_hot_seat_player, num_questions, player_credits, pot_raise)
values (
  'a1711111-1111-1111-1111-111111111111',
  '171-171',
  'abuse',
  'hosthosthost',
  'playing',
  'b1711111-1111-1111-1111-111111111111',
  0,
  'answering',
  'hosthosthost',
  3,
  '{"hosthosthost":100,"mayamaymaya":100,"riorioriorio":100}',
  '{"bounty":60,"raises":3,"escrow":{"mayamaymaya":60},"status":"open"}'
);
insert into public.players (game_id, wallet_address, display_name) values
  ('a1711111-1111-1111-1111-111111111111', 'hosthosthost', 'host'),
  ('a1711111-1111-1111-1111-111111111111', 'mayamaymaya', 'maya'),
  ('a1711111-1111-1111-1111-111111111111', 'riorioriorio', 'rio');
insert into public.player_sessions (game_id, wallet, token)
values ('a1711111-1111-1111-1111-111111111111', 'hosthosthost', 'host-session-token-17');

set role anon;

do $$
declare
  failed boolean;
begin
  failed := false;
  begin
    perform public.issue_player_session('a1711111-1111-1111-1111-111111111111', 'hosthosthost', 'attacker-session-token');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon minted a host session'; end if;

  failed := false;
  begin
    perform public.pass_and_advance('a1711111-1111-1111-1111-111111111111', 'hosthosthost', 'b1711111-1111-1111-1111-111111111111', 0, 'mayamaymaya', 1, 1, 'next', 'classic');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon forced a pass'; end if;

  failed := false;
  begin
    perform public.start_table('a1711111-1111-1111-1111-111111111111', 'hosthosthost', 3);
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon restarted a live table'; end if;

  failed := false;
  begin
    perform public.reset_match('a1711111-1111-1111-1111-111111111111');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon reset a live match'; end if;

  failed := false;
  begin
    perform public.initialize_next_round('a1711111-1111-1111-1111-111111111111', 'b1711111-1111-1111-1111-111111111111', 0, 'not-a-player', false);
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon advanced the round'; end if;

  failed := false;
  begin
    perform public.offer_pot('a1711111-1111-1111-1111-111111111111', 'mayamaymaya', 20, 'b1711111-1111-1111-1111-111111111111', 0);
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon drained a player offer'; end if;

  failed := false;
  begin
    perform public.collect_offer('a1711111-1111-1111-1111-111111111111', 'hosthosthost', 'b1711111-1111-1111-1111-111111111111', 0);
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon collected the pot'; end if;

  failed := false;
  begin
    perform public.cast_question_vote('a1711111-1111-1111-1111-111111111111', 0, 'mayamaymaya', 'c1711111-1111-1111-1111-111111111111');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon voted as another player'; end if;

  failed := false;
  begin
    perform public.put_storyteller_secret('a1711111-1111-1111-1111-111111111111', 0, 'truth', 'hosthosthost');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon wrote the storyteller secret'; end if;

  failed := false;
  begin
    perform public.request_card_join('a1711111-1111-1111-1111-111111111111', 'spoofedwallet', 'spoof');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon spoofed a card join'; end if;

  failed := false;
  begin
    perform public.reveal_and_score_liar('a1711111-1111-1111-1111-111111111111', 'host-session-token-17');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon revealed the liar'; end if;

  failed := false;
  begin
    perform public.reveal_and_score_storyteller('a1711111-1111-1111-1111-111111111111', 'host-session-token-17');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon revealed the storyteller'; end if;

  failed := false;
  begin
    perform public.start_liar_round('a1711111-1111-1111-1111-111111111111'::uuid, 'host-session-token-17'::text, 0, 'prompt'::text, now(), null, null, null, null, null, null, null);
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon started a liar round'; end if;

  failed := false;
  begin
    perform public.get_liar_role('a1711111-1111-1111-1111-111111111111', 'host-session-token-17');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon read the liar role'; end if;

  failed := false;
  begin
    perform public.cast_liar_vote('a1711111-1111-1111-1111-111111111111', 'host-session-token-17', 'mayamaymaya');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon cast a liar vote'; end if;

  failed := false;
  begin
    perform public.get_storyteller_choice('a1711111-1111-1111-1111-111111111111', 'hosthosthost', 'host-session-token-17');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon read the storyteller choice'; end if;

  if to_regprocedure('public.increment_question_votes(uuid)') is not null then
    raise exception 'increment_question_votes is still present';
  end if;
end $$;

do $$
declare
  failed boolean;
begin
  failed := false;
  begin
    delete from public.players where game_id = 'a1711111-1111-1111-1111-111111111111' and wallet_address = 'mayamaymaya';
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon deleted a seated player'; end if;

  failed := false;
  begin
    insert into public.votes (game_id, match_id, round, voter_wallet, vote)
    values ('a1711111-1111-1111-1111-111111111111', 'b1711111-1111-1111-1111-111111111111', 0, 'mayamaymaya', 'fake');
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon inserted a victim vote'; end if;

  failed := false;
  begin
    update public.games set current_question_text = 'HACKED' where id = 'a1711111-1111-1111-1111-111111111111';
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'anon updated the question text'; end if;
end $$;

reset role;

set role authenticated;
do $$
declare
  failed boolean;
begin
  failed := false;
  begin
    delete from public.players where game_id = 'a1711111-1111-1111-1111-111111111111' and wallet_address = 'riorioriorio';
  exception when insufficient_privilege then failed := true;
  end;
  if not failed then raise exception 'authenticated deleted a seated player'; end if;
end $$;
reset role;

do $$
begin
  if (select status from public.games where id = 'a1711111-1111-1111-1111-111111111111') <> 'playing' then
    raise exception 'abuse attempts changed the live game';
  end if;
  if (select player_credits->>'mayamaymaya' from public.games where id = 'a1711111-1111-1111-1111-111111111111') <> '100' then
    raise exception 'abuse attempts changed credits';
  end if;
  if exists (select 1 from public.player_sessions where token = 'attacker-session-token') then
    raise exception 'abuse attempts stored an attacker session';
  end if;
end $$;
