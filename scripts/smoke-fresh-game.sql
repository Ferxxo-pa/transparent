-- Fresh-install smoke: create, join, ready, start, answer. Runs as anon.
-- Permissions come from migrations. This file does not grant anything.

set role anon;
select set_config('request.jwt.claim.role', 'anon', false);

insert into public.games (id, room_code, room_name, host_wallet, status, question_mode, spice)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '222-222', 'smoke', 'host', 'waiting', 'classic', 'mild');
insert into public.players (game_id, wallet_address, display_name) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'host', 'host'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'maya', 'maya');
update public.players set is_ready = true where game_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- Game RPCs are service-role only. Lobby writes above stay on the anon role.
reset role;

select public.start_table('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'host', 3);
select public.initialize_next_round(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'),
  0,
  'host',
  true
);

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

-- Storyteller, Liar, Exposer, and FFA start from waiting as the anon role.
insert into public.games (id, room_code, room_name, host_wallet, status, question_mode, spice, num_questions)
values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', '501-501', 'story', 'hosthost', 'waiting', 'storyteller', 'mild', 1),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', '502-502', 'liar', 'hosthost', 'waiting', 'liar', 'mild', 1),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', '503-503', 'exposer', 'hosthost', 'waiting', 'exposer', 'mild', 2),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', '504-504', 'ffa', 'hosthost', 'waiting', 'free-for-all', 'mild', 3);
insert into public.players (game_id, wallet_address, display_name)
select id, 'hosthost', 'host' from public.games where room_code like '50%';
insert into public.players (game_id, wallet_address, display_name)
select id, 'mayamaya', 'maya' from public.games where room_code in ('503-503', '504-504');
insert into public.players (game_id, wallet_address, display_name)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 'rioriorio', 'rio');
update public.players set is_ready = true where game_id in (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4'
);

select public.start_table('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 'hosthost', 1);
select public.start_table('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'hosthost', 1);
select public.start_table('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', 'hosthost', 2);
select public.start_table('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 'hosthost', 3);

select public.initialize_next_round('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'), 0, 'hosthost', true);
select public.initialize_next_round('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2'), 0, 'hosthost', true);
select public.initialize_next_round('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'), 0, 'hosthost', true);
select public.initialize_next_round('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4'), 0, 'hosthost', true);

select public.issue_player_session('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 'hosthost', 'story-token-123456');
select public.issue_player_session('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'hosthost', 'liar-token-1234567');
select public.issue_player_session('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 'hosthost', 'ffa-token-12345678');

do $$
begin
  if (select game_phase from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1') <> 'storyteller-prep' then
    raise exception 'storyteller did not start from initialize';
  end if;
  if (select game_phase from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2') <> 'liar-discuss' then
    raise exception 'liar did not start from initialize';
  end if;
  if (select game_phase from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3') <> 'submitting-questions' then
    raise exception 'exposer did not start from initialize';
  end if;
  if (select current_round_mode from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4') is null then
    raise exception 'FFA did not deal a first mode';
  end if;
end $$;

select public.advance_phase_server(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'),
  'storyteller-prep',
  'storyteller-telling'
);
select public.advance_phase_server(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'),
  'storyteller-telling',
  'cross-exam'
);
select public.advance_phase_server(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1'),
  'cross-exam',
  'voting-honesty'
);

select public.advance_phase_server(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2'),
  'liar-discuss',
  'liar-vote'
);
select public.reveal_and_score_liar('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'liar-token-1234567');

insert into public.question_submissions (game_id, match_id, round, submitter_wallet, question_text)
select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', match_id, 0, 'mayamaya', 'what happened'
from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3';
select public.advance_phase_server(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'),
  'submitting-questions',
  'voting-question'
);
select public.cast_question_vote(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  0,
  'hosthost',
  (select id from public.question_submissions where game_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3' limit 1)
);
select public.advance_phase_server(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'),
  'voting-question',
  'answering'
);
select public.collect_offer(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  'hosthost',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'),
  0
);
select public.advance_phase_server(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'),
  'cross-exam',
  'voting-honesty'
);
select public.initialize_next_round(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'),
  0,
  'mayamaya',
  false
);
insert into public.question_submissions (game_id, match_id, round, submitter_wallet, question_text)
select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', match_id, 1, 'hosthost', 'what happened next'
from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3';
select public.advance_phase_server(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  (select match_id from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3'),
  'submitting-questions',
  'voting-question'
);
select public.cast_question_vote(
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3',
  1,
  'mayamaya',
  (select id from public.question_submissions where game_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3' and round = 1 limit 1)
);

do $$
declare
  mode text;
  mid uuid;
  phase text;
begin
  select match_id, current_round_mode, game_phase into mid, mode, phase
    from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4';
  if mode = 'classic' then
    perform public.pass_and_advance('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 'hosthost', mid, 0, 'mayamaya', 3, 1, 'next', coalesce((select ffa_bag[1] from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4'), 'classic'));
  elsif mode = 'liar' then
    perform public.advance_phase_server('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 'liar-discuss', 'liar-vote');
    perform public.reveal_and_score_liar('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 'ffa-token-12345678');
    perform public.initialize_next_round('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 0, 'mayamaya', false);
  elsif mode = 'exposer' then
    insert into public.question_submissions (game_id, match_id, round, submitter_wallet, question_text)
    values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 0, 'mayamaya', 'ffa exposer');
    perform public.advance_phase_server('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 'submitting-questions', 'voting-question');
    perform public.cast_question_vote(
      'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4',
      0,
      'hosthost',
      (select id from public.question_submissions where game_id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4' limit 1)
    );
    perform public.advance_phase_server('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 'voting-question', 'answering');
    perform public.collect_offer('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 'hosthost', mid, 0);
    perform public.advance_phase_server('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 'cross-exam', 'voting-honesty');
    perform public.initialize_next_round('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 0, 'mayamaya', false);
  elsif mode = 'storyteller' then
    perform public.advance_phase_server('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 'storyteller-prep', 'storyteller-telling');
    perform public.advance_phase_server('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 'storyteller-telling', 'cross-exam');
    perform public.advance_phase_server('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 'cross-exam', 'voting-honesty');
    perform public.initialize_next_round('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', mid, 0, 'mayamaya', false);
  else
    raise exception 'FFA started in an unknown mode';
  end if;
  if (select current_round from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4') < 1 then
    raise exception 'FFA did not leave round 0';
  end if;
end $$;

do $$
begin
  if (select status from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3') <> 'playing' then
    raise exception 'exposer game ended before the second round';
  end if;
  if (select current_round from public.games where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3') <> 1 then
    raise exception 'exposer did not reach round 1';
  end if;
end $$;

reset role;
select set_config('request.jwt.claim.role', 'postgres', false);
update public.games set status = 'gameover' where room_code in ('501-501', '502-502', '503-503', '504-504');
