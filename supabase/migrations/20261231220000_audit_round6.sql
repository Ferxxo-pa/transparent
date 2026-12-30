-- Audit round 6. Devnet only.

revoke all on function public.approve_card_join(uuid, text, text) from public, anon, authenticated;
revoke all on function public.finish_tap_seat(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.claim_powerup_card(text, text) from public, anon, authenticated;
grant execute on function public.approve_card_join(uuid, text, text) to service_role;
grant execute on function public.finish_tap_seat(uuid, uuid, text, text) to service_role;
grant execute on function public.claim_powerup_card(text, text) to service_role;

alter table public.powerup_draws add column if not exists transfer_attempt_at timestamptz;
alter table public.powerup_cards add column if not exists sdm_bound boolean not null default false;

create table if not exists public.powerup_claims (
  id uuid primary key default gen_random_uuid(),
  card_id text not null references public.powerup_cards(id),
  wallet text not null,
  uid_hex text not null,
  status text not null default 'pending',
  tx_sig text,
  created_at timestamptz not null default now()
);

create or replace function public.begin_powerup_claim(p_uid text, p_wallet text)
returns public.powerup_claims language plpgsql security definer as $$
declare
  card public.powerup_cards%rowtype;
  claim public.powerup_claims%rowtype;
begin
  if p_uid !~ '^[0-9A-F]{14}$' then raise exception 'invalid card uid'; end if;
  select * into card from public.powerup_cards where nfc_serial = p_uid for update;
  if not found then raise exception 'not a power-up card'; end if;
  select * into claim from public.powerup_claims where card_id = card.id and status = 'pending' order by created_at desc limit 1;
  if found then
    if claim.wallet <> p_wallet then raise exception 'this claim belongs to another login'; end if;
    return claim;
  end if;
  if card.owner_wallet not in ('unclaimed', p_wallet) then raise exception 'this card is already claimed'; end if;
  insert into public.powerup_claims (card_id, wallet, uid_hex, status)
  values (card.id, p_wallet, p_uid, 'pending')
  returning * into claim;
  return claim;
end;
$$;

create or replace function public.finish_powerup_claim(p_claim uuid, p_sig text)
returns public.powerup_cards language plpgsql security definer as $$
declare
  claim public.powerup_claims%rowtype;
  card public.powerup_cards%rowtype;
begin
  select * into claim from public.powerup_claims where id = p_claim for update;
  if not found then raise exception 'claim missing'; end if;
  if claim.status = 'claimed' then
    select * into card from public.powerup_cards where id = claim.card_id;
    return card;
  end if;
  if p_sig is null or p_sig = '' then raise exception 'confirmed claim signature required'; end if;
  update public.powerup_cards set owner_wallet = claim.wallet where id = claim.card_id returning * into card;
  update public.powerup_claims set status = 'claimed', tx_sig = p_sig where id = claim.id;
  return card;
end;
$$;

create or replace function public.create_card_room(
  p_reservation uuid, p_uid text, p_wallet text, p_name text, p_mode text, p_spice text, p_room text
) returns public.games language plpgsql security definer as $$
declare
  held public.tap_reservations%rowtype;
  game public.games%rowtype;
begin
  select * into held from public.tap_reservations where id = p_reservation for update;
  if not found or held.used_at is not null or held.expires_at < now() then
    raise exception 'tap reservation is not open';
  end if;
  insert into public.games (room_code, room_name, host_wallet, buy_in_lamports, question_mode, status, host_plays, card_uid, spice)
  values (p_room, 'table', p_wallet, 0, coalesce(p_mode, 'classic'), 'waiting', true, p_uid, coalesce(p_spice, 'mild'))
  returning * into game;
  insert into public.players (game_id, wallet_address, display_name, has_paid)
  values (game.id, p_wallet, coalesce(p_name, 'player'), true);
  if not exists (select 1 from public.players where game_id = game.id and wallet_address = p_wallet) then
    raise exception 'could not seat the host';
  end if;
  update public.tap_reservations set used_at = now(), wallet = p_wallet where id = p_reservation;
  return game;
end;
$$;

create or replace function public.cast_question_vote(
  p_game_id uuid, p_round integer, p_voter text, p_question_id uuid
) returns void language plpgsql security definer set search_path = public as $$
declare
  mid uuid;
  submission public.question_submissions%rowtype;
begin
  select match_id into mid from public.games where id = p_game_id;
  select * into submission from public.question_submissions where id = p_question_id;
  if not found or submission.game_id <> p_game_id or submission.round <> p_round or submission.match_id is distinct from mid then
    raise exception 'question not found for this match';
  end if;
  insert into public.question_votes (game_id, match_id, round, voter_wallet, question_id)
  values (p_game_id, mid, p_round, p_voter, p_question_id);
  update public.question_submissions set votes = votes + 1 where id = p_question_id;
exception
  when unique_violation then
    raise exception 'already voted on a question this round';
end;
$$;

create or replace function public.pass_and_advance(
  p_game_id uuid, p_wallet text, p_match_id uuid, p_round integer, p_next_hot_seat text,
  p_total_rounds integer, p_question_index integer, p_question_text text, p_round_mode text
) returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  prior jsonb;
  paid jsonb;
  saved jsonb;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  select pass_results.result into prior from public.pass_results where pass_results.match_id = p_match_id and pass_results.round = p_round;
  if prior is not null then return prior || jsonb_build_object('replay', true); end if;
  if g.status in ('gameover', 'cancelled') then raise exception 'game is over'; end if;
  paid := public.pass_question(p_game_id, p_wallet, p_match_id, p_round);
  if p_round + 1 >= p_total_rounds then
    update public.games set status = 'gameover', pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"closed"}'::jsonb
      where id = p_game_id and match_id = p_match_id;
  else
    update public.games
      set current_round = p_round + 1,
          current_hot_seat_player = p_next_hot_seat,
          game_phase = case p_round_mode when 'liar' then 'liar-discuss' when 'storyteller' then 'storyteller-prep' when 'exposer' then 'submitting-questions' else 'answering' end,
          current_question_index = p_question_index,
          current_question_text = p_question_text,
          current_round_mode = coalesce(p_round_mode, current_round_mode),
          pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb
      where id = p_game_id and match_id = p_match_id;
  end if;
  select * into g from public.games where id = p_game_id;
  saved := paid || jsonb_build_object(
    'advanced', true, 'replay', false, 'status', g.status, 'current_round', g.current_round,
    'current_hot_seat_player', g.current_hot_seat_player, 'current_question_index', g.current_question_index,
    'current_question_text', g.current_question_text, 'game_phase', g.game_phase, 'current_round_mode', g.current_round_mode
  );
  insert into public.pass_results (match_id, round, result) values (p_match_id, p_round, saved);
  return saved;
end;
$$;

alter function public.accept_play(text, uuid, text, text, integer, text, text) rename to accept_play_round5;

create or replace function public.accept_play(
  p_receipt text, p_game_id uuid, p_card_id text, p_wallet text, p_round integer, p_kind text, p_tx_sig text
) returns jsonb language plpgsql security definer as $$
declare
  result jsonb;
  deadline timestamptz;
begin
  result := public.accept_play_round5(p_receipt, p_game_id, p_card_id, p_wallet, p_round, p_kind, p_tx_sig);
  select phase_deadline_at into deadline from public.games where id = p_game_id;
  return result || jsonb_build_object('phase_deadline_at', deadline);
end;
$$;
revoke all on function public.accept_play(text, uuid, text, text, integer, text, text) from public, anon, authenticated;
grant execute on function public.accept_play(text, uuid, text, text, integer, text, text) to service_role;
revoke all on function public.accept_play_round5(text, uuid, text, text, integer, text, text) from public, anon, authenticated;

do $$
begin
  alter publication supabase_realtime add table public.card_join_requests;
exception when duplicate_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.question_votes;
exception when duplicate_object then null;
end $$;

revoke all on function public.begin_powerup_claim(text, text) from public, anon, authenticated;
revoke all on function public.finish_powerup_claim(uuid, text) from public, anon, authenticated;
revoke all on function public.create_card_room(uuid, text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.begin_powerup_claim(text, text) to service_role;
grant execute on function public.finish_powerup_claim(uuid, text) to service_role;
grant execute on function public.create_card_room(uuid, text, text, text, text, text, text) to service_role;
grant execute on function public.pass_and_advance(uuid, text, uuid, integer, text, integer, integer, text, text) to anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    perform cron.unschedule('settle-abandoned-matches');
    perform cron.schedule(
      'settle-abandoned-matches',
      '* * * * *',
      $cron$select net.http_post(
        url := (select decrypted_secret from vault.decrypted_secrets where name = 'supabase_url') || '/functions/v1/powerup-settle',
        headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key'), 'Content-Type', 'application/json'),
        body := '{}'::jsonb
      )$cron$
    );
  end if;
end $$;
