-- Audit round 16. Close browser access to private tables and service-only RPCs.

alter table public.classic_questions enable row level security;
alter table public.game_keys enable row level security;
alter table public.mode_prompts enable row level security;
alter table public.pass_results enable row level security;
alter table public.powerup_claims enable row level security;
alter table public.privy_wallets enable row level security;
alter table public.scheduler_runs enable row level security;
alter table public.tap_reservations enable row level security;

-- No anon policies. Prompt libraries are read only inside initialize_next_round.
-- The other six tables are written by edge functions with the service role.
revoke all on table public.classic_questions from public, anon, authenticated;
revoke all on table public.game_keys from public, anon, authenticated;
revoke all on table public.mode_prompts from public, anon, authenticated;
revoke all on table public.pass_results from public, anon, authenticated;
revoke all on table public.powerup_claims from public, anon, authenticated;
revoke all on table public.privy_wallets from public, anon, authenticated;
revoke all on table public.scheduler_runs from public, anon, authenticated;
revoke all on table public.tap_reservations from public, anon, authenticated;

grant select, insert, update, delete on table public.classic_questions to service_role;
grant select, insert, update, delete on table public.game_keys to service_role;
grant select, insert, update, delete on table public.mode_prompts to service_role;
grant select, insert, update, delete on table public.pass_results to service_role;
grant select, insert, update, delete on table public.powerup_claims to service_role;
grant select, insert, update, delete on table public.privy_wallets to service_role;
grant select, insert, update, delete on table public.scheduler_runs to service_role;
grant select, insert, update, delete on table public.tap_reservations to service_role;

drop function if exists public.get_storyteller_choice(uuid, text);

revoke all on function public.provision_founder_powerups() from public, anon, authenticated;
grant execute on function public.provision_founder_powerups() to service_role;
revoke all on function public.protect_game_columns() from public, anon, authenticated;
revoke all on function public.protect_player_columns() from public, anon, authenticated;
revoke all on function public.advance_phase_server(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.advance_phase_server(uuid, uuid, text, text) to service_role;
revoke all on function public.begin_match(uuid) from public, anon, authenticated;
grant execute on function public.begin_match(uuid) to service_role;
revoke all on function public.pass_question(uuid, text, uuid, integer) from public, anon, authenticated;
grant execute on function public.pass_question(uuid, text, uuid, integer) to service_role;

create or replace function public.cast_question_vote(
  p_game_id uuid,
  p_round integer,
  p_voter text,
  p_question_id uuid
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g public.games%rowtype;
  submission public.question_submissions%rowtype;
begin
  select * into g from public.games where id = p_game_id;
  if not found then raise exception 'game missing'; end if;
  if g.status in ('gameover', 'cancelled') or g.status <> 'playing' then raise exception 'game is over'; end if;
  if g.current_round is distinct from p_round then raise exception 'vote is for another round'; end if;
  if g.game_phase is distinct from 'voting-question' then raise exception 'question voting is closed'; end if;
  if not exists (
    select 1 from public.players where game_id = p_game_id and wallet_address = p_voter
  ) and g.host_wallet is distinct from p_voter then
    raise exception 'voter is not seated at this table';
  end if;
  select * into submission from public.question_submissions where id = p_question_id;
  if not found or submission.game_id <> p_game_id or submission.round <> p_round or submission.match_id is distinct from g.match_id then
    raise exception 'question not found for this match';
  end if;
  insert into public.question_votes (game_id, match_id, round, voter_wallet, question_id)
  values (p_game_id, g.match_id, p_round, p_voter, p_question_id);
  update public.question_submissions set votes = votes + 1 where id = p_question_id;
exception
  when unique_violation then
    raise exception 'already voted on a question this round';
end;
$$;

create or replace function public.offer_pot(
  p_game_id uuid, p_wallet text, p_amount integer, p_match_id uuid, p_round integer
) returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  raise jsonb;
  credits jsonb;
  bounty integer;
  raises integer;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.match_id is distinct from p_match_id or g.current_round is distinct from p_round then raise exception 'stale match'; end if;
  if g.status <> 'playing' or g.game_phase <> 'answering' then raise exception 'offers are closed'; end if;
  if coalesce(g.skip_mode, 'degen') = 'chill' then raise exception 'chill tables do not bid'; end if;
  if not exists (select 1 from public.players where game_id = p_game_id and wallet_address = p_wallet) then
    raise exception 'only a seated player can offer';
  end if;
  if p_wallet = g.current_hot_seat_player then raise exception 'the hot seat cannot offer'; end if;
  if p_amount <> 20 then raise exception 'each offer is 20'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  if coalesce(raise->>'status', 'open') <> 'open' then raise exception 'pot is closed'; end if;
  credits := coalesce(g.player_credits, '{}'::jsonb);
  bounty := coalesce((raise->>'bounty')::int, 0);
  raises := coalesce((raise->>'raises')::int, 0);
  if raises >= 3 or bounty + 20 > 60 then raise exception 'pot is closed'; end if;
  if coalesce((credits->>p_wallet)::int, 100) < 20 then raise exception 'not enough tokens'; end if;
  credits := jsonb_set(credits, array[p_wallet], to_jsonb(coalesce((credits->>p_wallet)::int, 100) - 20));
  raise := jsonb_set(raise, '{bounty}', to_jsonb(bounty + 20));
  raise := jsonb_set(raise, '{raises}', to_jsonb(raises + 1));
  raise := jsonb_set(raise, '{status}', '"open"');
  raise := jsonb_set(raise, array['escrow', p_wallet], to_jsonb(coalesce((raise->'escrow'->>p_wallet)::int, 0) + 20));
  update public.games set player_credits = credits, pot_raise = raise where id = p_game_id;
  return jsonb_build_object('player_credits', credits, 'pot_raise', raise, 'match_id', g.match_id, 'round', g.current_round);
end;
$$;

create or replace function public.start_table(p_game_id uuid, p_hot_seat text, p_rounds integer)
returns uuid language plpgsql security definer as $$
declare
  mid uuid;
  host text;
begin
  perform public.mark_game_server();
  select host_wallet into host from public.games where id = p_game_id;
  if host is null then raise exception 'game missing'; end if;
  if p_hot_seat is distinct from host and not exists (
    select 1 from public.players where game_id = p_game_id and wallet_address = p_hot_seat
  ) then
    raise exception 'hot seat is not seated at this table';
  end if;
  mid := public.begin_match(p_game_id);
  update public.games
    set status = 'playing',
        current_round = 0,
        current_hot_seat_player = coalesce(current_hot_seat_player, p_hot_seat),
        num_questions = coalesce(num_questions, p_rounds),
        host_seen_at = now()
    where id = p_game_id;
  return mid;
end;
$$;

create or replace function public.reset_match(p_game_id uuid)
returns uuid language plpgsql security definer as $$
declare
  next_id uuid;
  current_status text;
begin
  perform public.mark_game_server();
  select status into current_status from public.games where id = p_game_id;
  if current_status is null then raise exception 'game missing'; end if;
  if current_status <> 'gameover' then raise exception 'only a finished game can rematch'; end if;
  next_id := public.begin_match(p_game_id);
  update public.games set status = 'waiting', game_phase = null, current_hot_seat_player = null, player_credits = '{}'::jsonb where id = p_game_id;
  update public.players set is_ready = false where game_id = p_game_id;
  return next_id;
end;
$$;

create or replace function public.request_card_join(p_game_id uuid, p_wallet text, p_name text)
returns void language plpgsql security definer as $$
begin
  if p_wallet is null or length(p_wallet) < 8 then raise exception 'wallet required'; end if;
  if not exists (select 1 from public.games where id = p_game_id and status in ('waiting', 'playing')) then
    raise exception 'game is not open';
  end if;
  insert into public.card_join_requests (game_id, wallet, name)
  values (p_game_id, p_wallet, coalesce(nullif(p_name, ''), 'player'))
  on conflict (game_id, wallet) do update set name = excluded.name;
end;
$$;

create or replace function public.increment_question_votes(question_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  submission public.question_submissions%rowtype;
  phase text;
begin
  select * into submission from public.question_submissions where id = question_id;
  if not found then raise exception 'question missing'; end if;
  select game_phase into phase from public.games where id = submission.game_id;
  if phase is distinct from 'voting-question' then raise exception 'question voting is closed'; end if;
  update public.question_submissions set votes = votes + 1 where id = question_id;
end;
$$;

revoke all on function public.cast_question_vote(uuid, integer, text, uuid) from public;
revoke all on function public.offer_pot(uuid, text, integer, uuid, integer) from public;
revoke all on function public.start_table(uuid, text, integer) from public;
revoke all on function public.reset_match(uuid) from public;
revoke all on function public.request_card_join(uuid, text, text) from public;
revoke all on function public.increment_question_votes(uuid) from public;
grant execute on function public.cast_question_vote(uuid, integer, text, uuid) to anon, authenticated, service_role;
grant execute on function public.offer_pot(uuid, text, integer, uuid, integer) to anon, authenticated, service_role;
grant execute on function public.start_table(uuid, text, integer) to anon, authenticated, service_role;
grant execute on function public.reset_match(uuid) to anon, authenticated, service_role;
grant execute on function public.request_card_join(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.increment_question_votes(uuid) to anon, authenticated, service_role;
