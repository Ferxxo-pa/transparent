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

-- Storyteller and Liar reveals, plus the other modes, under the anon role.
reset role;
insert into public.games (id, room_code, room_name, host_wallet, status, question_mode, current_round, game_phase, current_hot_seat_player, num_questions, match_id)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', '501-501', 'story', 'host', 'playing', 'storyteller', 0, 'storyteller-voting', 'host', 1, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', '502-502', 'liar', 'host', 'playing', 'liar', 0, 'liar-vote', 'host', 1, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb2'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', '503-503', 'exposer', 'host', 'playing', 'exposer', 0, 'answering', 'host', 1, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb3'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', '504-504', 'ffa', 'host', 'playing', 'free-for-all', 0, 'answering', 'host', 1, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb4');
insert into public.players (game_id, wallet_address, display_name)
select id, 'host', 'host' from public.games where room_code like '50%';
insert into public.player_sessions (game_id, wallet, token) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 'host', 'story-token-123456'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'host', 'liar-token-1234567');
insert into public.storyteller_secrets (game_id, round, choice, hot_seat_wallet)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 0, 'truth', 'host');
insert into public.liar_secrets (game_id, round, liar_wallet)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 0, 'host');

set role anon;
select set_config('request.jwt.claim.role', 'anon', false);
select public.reveal_and_score_storyteller('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 'story-token-123456');
select public.start_liar_round('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'liar-token-1234567', 0, 'prompt', now(), null, '{}'::text[]);
select public.reveal_and_score_liar('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'liar-token-1234567');
reset role;
insert into public.players (game_id, wallet_address, display_name) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', 'maya', 'maya'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 'maya', 'maya');
insert into public.question_submissions (game_id, match_id, round, submitter_wallet, question_text)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb3', 0, 'maya', 'what happened');
select public.cast_question_vote(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  0,
  'host',
  (select id from public.question_submissions where game_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3' limit 1)
);
select public.pass_and_advance('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 'host', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb4', 0, 'maya', 1, 1, 'next', 'classic');
reset role;
select set_config('request.jwt.claim.role', 'postgres', false);
update public.games set status = 'gameover' where room_code in ('501-501', '502-502', '503-503');

