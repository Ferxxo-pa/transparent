-- Audit round 5. Devnet only.

revoke all on function public.claim_draw(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function public.recover_abandoned_matches() from public, anon, authenticated;
grant execute on function public.claim_draw(uuid, uuid, text, text, text, text) to service_role;
grant execute on function public.finalize_transfer(uuid, text, text, text) to service_role;
grant execute on function public.recover_abandoned_matches() to service_role;

drop function if exists public.finalize_transfer(uuid, text, text, text);
create or replace function public.finalize_transfer(
  p_match_id uuid,
  p_card_id text,
  p_recipient text,
  p_sig text,
  p_lease_owner text
) returns void language plpgsql security definer as $$
declare
  row public.powerup_draws%rowtype;
  card public.powerup_cards%rowtype;
begin
  if p_sig is null or p_sig = '' or p_sig like 'chain-%' then
    raise exception 'confirmed signature required';
  end if;
  select * into row from public.powerup_draws where match_id = p_match_id and card_id = p_card_id for update;
  if not found then raise exception 'draw missing'; end if;
  if row.counts_applied then return; end if;
  if row.lease_owner is distinct from p_lease_owner then raise exception 'lease owner required'; end if;
  if row.recipient is distinct from p_recipient then raise exception 'recipient does not match the draw'; end if;
  if row.transfer_sig is distinct from p_sig then raise exception 'signature is not the persisted confirmation'; end if;
  select * into card from public.powerup_cards where id = p_card_id for update;
  update public.powerup_cards
    set owner_wallet = p_recipient,
        games_played = coalesce(games_played, 0) + 1,
        tables_played = coalesce(tables_played, 0) + 1,
        uses = coalesce(uses, 0) + 1,
        chain_status = case when mint_address is null then chain_status else 'transferred' end
    where id = p_card_id;
  insert into public.powerup_history (card_id, asset_address, game_id, from_wallet, to_wallet, tx_sig, event)
  values (p_card_id, card.mint_address, row.game_id, card.owner_wallet, p_recipient, p_sig, 'transfer');
  update public.powerup_draws
    set transfer_status = 'transferred', counts_applied = true
    where match_id = p_match_id and card_id = p_card_id;
end;
$$;
revoke all on function public.finalize_transfer(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.finalize_transfer(uuid, text, text, text, text) to service_role;

create table if not exists public.pass_results (
  match_id uuid not null,
  round integer not null,
  result jsonb not null,
  primary key (match_id, round)
);

create or replace function public.pass_and_advance(
  p_game_id uuid,
  p_wallet text,
  p_match_id uuid,
  p_round integer,
  p_next_hot_seat text,
  p_total_rounds integer,
  p_question_index integer,
  p_question_text text,
  p_round_mode text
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
  if g.status in ('gameover', 'cancelled') then
    select pass_results.result into prior from public.pass_results where pass_results.match_id = p_match_id and pass_results.round = p_round;
    if prior is not null then return prior; end if;
    raise exception 'game is over';
  end if;
  select pass_results.result into prior from public.pass_results where pass_results.match_id = p_match_id and pass_results.round = p_round;
  if prior is not null then return prior; end if;
  paid := public.pass_question(p_game_id, p_wallet, p_match_id, p_round);
  if p_round + 1 >= p_total_rounds then
    update public.games
      set status = 'gameover',
          pot_raise = '{"bounty":0,"raises":0,"escrow":{},"status":"closed"}'::jsonb
      where id = p_game_id and match_id = p_match_id;
    saved := paid || jsonb_build_object('advanced', true, 'status', 'gameover', 'current_round', p_round, 'replay', false);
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
    saved := paid || jsonb_build_object(
      'advanced', true,
      'status', 'playing',
      'current_round', p_round + 1,
      'current_hot_seat_player', p_next_hot_seat,
      'current_question_index', p_question_index,
      'current_question_text', p_question_text,
      'game_phase', 'answering',
      'replay', false
    );
  end if;
  insert into public.pass_results (match_id, round, result) values (p_match_id, p_round, saved);
  return saved;
end;
$$;
drop function if exists public.pass_and_advance(uuid, text, uuid, integer, text, integer);
revoke all on function public.pass_and_advance(uuid, text, uuid, integer, text, integer, integer, text, text) from public, anon, authenticated;
grant execute on function public.pass_and_advance(uuid, text, uuid, integer, text, integer, integer, text, text) to anon, authenticated, service_role;

alter table public.question_submissions add column if not exists match_id uuid;
update public.question_submissions q
  set match_id = g.match_id
  from public.games g
  where q.game_id = g.id and q.match_id is null;
alter table public.question_votes add column if not exists match_id uuid;
update public.question_votes v
  set match_id = g.match_id
  from public.games g
  where v.game_id = g.id and v.match_id is null;

create or replace function public.reveal_and_score_storyteller(p_game_id uuid, p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_game public.games%rowtype;
  v_wallet text;
  v_choice text;
  v_round integer;
  v_hot text;
  v_multiplier integer;
  v_total integer;
  v_scores jsonb;
  v_deltas jsonb := '{}'::jsonb;
  v_scored integer[];
  v_vote record;
  v_correct text;
  v_fooled integer := 0;
  v_believed integer := 0;
  v_vote_count integer := 0;
  v_existing jsonb;
  v_delta integer;
  v_teller_delta integer;
begin
  perform public.mark_game_server();
  if p_token is null or length(p_token) < 16 then raise exception 'player session required'; end if;
  select wallet into v_wallet from public.player_sessions where game_id = p_game_id and token = p_token;
  if v_wallet is null then raise exception 'player session required'; end if;
  select * into v_game from public.games where id = p_game_id;
  if v_game.id is null then raise exception 'game not found'; end if;
  if v_wallet <> v_game.host_wallet and not exists (
    select 1 from public.players where game_id = p_game_id and wallet_address = v_wallet
  ) then raise exception 'not a player in this game'; end if;
  v_round := coalesce(v_game.current_round, 0);
  v_hot := v_game.current_hot_seat_player;
  v_scored := coalesce(v_game.scored_rounds, '{}');
  v_scores := coalesce(v_game.scores, '{}'::jsonb);
  select choice into v_choice from public.storyteller_secrets where game_id = p_game_id and round = v_round;
  if v_choice is null then raise exception 'storyteller choice missing'; end if;
  if v_round = any(v_scored) then
    update public.games set game_phase = 'storyteller-reveal', storyteller_choice = v_choice where id = p_game_id;
    return jsonb_build_object('choice', v_choice, 'scores', v_scores, 'deltas', coalesce(v_game.last_round_deltas, '{}'::jsonb), 'scored_rounds', to_jsonb(v_scored));
  end if;
  v_total := coalesce(v_game.num_questions, 0);
  if v_total <= 0 then select count(*) into v_total from public.players where game_id = p_game_id; end if;
  v_multiplier := case when v_total > 0 and v_round = v_total - 1 then 2 else 1 end;
  v_correct := case when v_choice = 'truth' then 'transparent' else 'fake' end;
  for v_vote in
    select voter_wallet, vote from public.votes
     where game_id = p_game_id and round = v_round and match_id = v_game.match_id
  loop
    v_vote_count := v_vote_count + 1;
    v_existing := coalesce(v_scores -> v_vote.voter_wallet, '{"transparent":0,"fake":0,"rounds":0,"points":0}'::jsonb);
    if v_vote.vote = v_correct then
      v_delta := v_multiplier;
      v_scores := jsonb_set(v_scores, array[v_vote.voter_wallet], jsonb_build_object(
        'transparent', coalesce((v_existing->>'transparent')::int, 0) + 1,
        'fake', coalesce((v_existing->>'fake')::int, 0),
        'rounds', coalesce((v_existing->>'rounds')::int, 0) + 1,
        'points', coalesce((v_existing->>'points')::int, 0) + v_delta,
        'fakeRounds', coalesce((v_existing->>'fakeRounds')::int, 0),
        'skipped', coalesce((v_existing->>'skipped')::boolean, false)
      ));
    else
      v_delta := 0;
      v_fooled := v_fooled + 1;
      v_scores := jsonb_set(v_scores, array[v_vote.voter_wallet], jsonb_build_object(
        'transparent', coalesce((v_existing->>'transparent')::int, 0),
        'fake', coalesce((v_existing->>'fake')::int, 0) + 1,
        'rounds', coalesce((v_existing->>'rounds')::int, 0) + 1,
        'points', coalesce((v_existing->>'points')::int, 0),
        'fakeRounds', coalesce((v_existing->>'fakeRounds')::int, 0),
        'skipped', coalesce((v_existing->>'skipped')::boolean, false)
      ));
    end if;
    if v_vote.vote = 'transparent' then v_believed := v_believed + 1; end if;
    v_deltas := jsonb_set(v_deltas, array[v_vote.voter_wallet], to_jsonb(v_delta));
  end loop;
  if v_hot is not null then
    v_existing := coalesce(v_scores -> v_hot, '{"transparent":0,"fake":0,"rounds":0,"points":0}'::jsonb);
    if v_choice = 'fake' then v_teller_delta := v_fooled * v_multiplier;
    elsif v_believed > v_vote_count / 2.0 then v_teller_delta := v_multiplier;
    else v_teller_delta := 0;
    end if;
    v_scores := jsonb_set(v_scores, array[v_hot], jsonb_build_object(
      'transparent', coalesce((v_existing->>'transparent')::int, 0) + case when v_choice = 'truth' and v_believed > v_vote_count / 2.0 then 1 else 0 end,
      'fake', coalesce((v_existing->>'fake')::int, 0) + case when v_choice = 'fake' and v_fooled > 0 then 1 else 0 end,
      'rounds', coalesce((v_existing->>'rounds')::int, 0) + 1,
      'points', coalesce((v_existing->>'points')::int, 0) + v_teller_delta,
      'fakeRounds', coalesce((v_existing->>'fakeRounds')::int, 0) + case when v_choice = 'fake' and v_fooled = 0 then 1 else 0 end,
      'skipped', coalesce((v_existing->>'skipped')::boolean, false)
    ));
    v_deltas := jsonb_set(v_deltas, array[v_hot], to_jsonb(coalesce((v_deltas ->> v_hot)::int, 0) + v_teller_delta));
  end if;
  v_scored := array_append(v_scored, v_round);
  update public.games
     set game_phase = 'storyteller-reveal', storyteller_choice = v_choice, scores = v_scores,
         last_round_deltas = v_deltas, scored_rounds = v_scored, phase_deadline_at = now() + interval '12 seconds'
   where id = p_game_id;
  return jsonb_build_object('choice', v_choice, 'scores', v_scores, 'deltas', v_deltas, 'scored_rounds', to_jsonb(v_scored));
end;
$$;

create or replace function public.accept_play(
  p_receipt text, p_game_id uuid, p_card_id text, p_wallet text, p_round integer, p_kind text, p_tx_sig text
) returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  prior public.powerup_receipts%rowtype;
  state jsonb;
  hands jsonb;
  plays jsonb;
  raise jsonb;
  credits jsonb;
  next_seat text;
  roster jsonb;
  dig jsonb;
  mine integer;
  prompts text[] := array['tell it backwards.', 'say it in one sentence.', 'what happened right before?', 'who else knows?'];
  caller_name text;
begin
  perform public.mark_game_server();
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  select * into prior from public.powerup_receipts where id = p_receipt;
  if found and prior.accepted then return prior.result; end if;
  if g.current_round is distinct from p_round then raise exception 'stale round'; end if;
  state := coalesce(g.powerup_state, '{}'::jsonb);
  hands := coalesce(state->'hands', '{}'::jsonb);
  plays := coalesce(state->'plays', '[]'::jsonb);
  roster := coalesce(state->'roster', '[]'::jsonb);
  if jsonb_array_length(roster) > 0 and jsonb_array_length(roster) < 3 then raise exception 'circulation needs 3 players'; end if;
  select count(*) into mine from jsonb_array_elements(plays) play where play->>'playerWallet' = p_wallet;
  if mine >= 2 then raise exception 'two cards a game'; end if;
  if exists (select 1 from jsonb_array_elements(plays) play where play->>'playerWallet' = p_wallet and (play->>'round')::int = p_round) then
    raise exception 'one card a round';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(coalesce(hands->p_wallet, '[]'::jsonb)) card where card->>'id' = p_card_id
  ) then raise exception 'this card is not in your hand'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  credits := coalesce(g.player_credits, '{}'::jsonb);
  dig := coalesce(g.dig_deeper, '{}'::jsonb);
  if p_kind = 'reverse' then
    if g.game_phase <> 'answering' then raise exception 'reverse is not playable now'; end if;
    if g.winning_question_author is not null and g.winning_question_author <> g.current_hot_seat_player then
      next_seat := g.winning_question_author;
    else
      select value into next_seat from jsonb_array_elements_text(roster) value where value <> g.current_hot_seat_player limit 1;
    end if;
    if next_seat is null then raise exception 'no one to reverse to'; end if;
  elsif p_kind = 'double' then
    if g.game_phase <> 'answering' or coalesce((raise->>'bounty')::int, 0) <> 20 then raise exception 'double it needs a 20 pot'; end if;
    raise := jsonb_set(raise, '{bounty}', '40');
    raise := jsonb_set(raise, '{gamePaid}', '20');
  elsif p_kind = 'crack' then
    if g.game_phase not in ('cross-exam', 'storyteller-telling', 'liar-discuss') then raise exception 'crack the glass during the grill'; end if;
    if jsonb_array_length(coalesce(dig->'used', '[]'::jsonb)) > 0 then raise exception 'the glass is already cracked'; end if;
    select display_name into caller_name from public.players where game_id = p_game_id and wallet_address = p_wallet;
    dig := jsonb_build_object(
      'lifetime', coalesce((dig->>'lifetime')::int, 0) + 1,
      'crackedAt', (extract(epoch from clock_timestamp()) * 1000)::bigint,
      'prompt', 'the card asks: ' || prompts[1 + floor(random() * array_length(prompts, 1))::int],
      'used', jsonb_build_array(p_wallet),
      'callout', jsonb_build_object('wallet', p_wallet, 'name', coalesce(caller_name, 'someone'))
    );
  else
    raise exception 'unknown card';
  end if;
  insert into public.powerup_receipts (id, game_id, match_id, card_id, player_wallet, round, tx_sig, accepted, result)
  values (p_receipt, p_game_id, g.match_id, p_card_id, p_wallet, p_round, p_tx_sig, true, '{}'::jsonb)
  on conflict (id) do update set accepted = true, match_id = excluded.match_id, tx_sig = coalesce(excluded.tx_sig, public.powerup_receipts.tx_sig);
  insert into public.powerup_plays (game_id, match_id, card_id, player_wallet, round, kind)
  values (p_game_id, g.match_id, p_card_id, p_wallet, p_round, p_kind);
  plays := plays || jsonb_build_array(jsonb_build_object('cardId', p_card_id, 'playerWallet', p_wallet, 'round', p_round, 'kind', p_kind));
  hands := jsonb_set(hands, array[p_wallet], coalesce((
    select jsonb_agg(card) from jsonb_array_elements(coalesce(hands->p_wallet, '[]'::jsonb)) card
    where card->>'id' <> p_card_id
  ), '[]'::jsonb));
  state := jsonb_set(state, '{hands}', hands);
  state := jsonb_set(state, '{plays}', plays);
  update public.games
    set powerup_state = state,
        pot_raise = raise,
        player_credits = credits,
        dig_deeper = dig,
        phase_deadline_at = case when p_kind = 'crack' then coalesce(phase_deadline_at, now()) + interval '20 seconds' else phase_deadline_at end,
        current_hot_seat_player = coalesce(next_seat, current_hot_seat_player)
    where id = p_game_id;
  update public.powerup_receipts set result = jsonb_build_object('powerup_state', state, 'card_id', p_card_id, 'hot_seat', next_seat, 'pot_raise', raise, 'dig_deeper', dig) where id = p_receipt;
  return jsonb_build_object('powerup_state', state, 'card_id', p_card_id, 'hot_seat', next_seat, 'pot_raise', raise, 'dig_deeper', dig);
end;
$$;
revoke all on function public.accept_play(text, uuid, text, text, integer, text, text) from public, anon, authenticated;
grant execute on function public.accept_play(text, uuid, text, text, integer, text, text) to service_role;

create table if not exists public.privy_wallets (
  user_id text not null,
  wallet text not null,
  primary key (user_id, wallet)
);

create or replace function public.approve_card_join(p_game_id uuid, p_host text, p_guest text)
returns void language plpgsql security definer as $$
declare
  req public.card_join_requests%rowtype;
begin
  if not exists (select 1 from public.games where id = p_game_id and host_wallet = p_host) then
    raise exception 'only the host can approve';
  end if;
  select * into req from public.card_join_requests where game_id = p_game_id and wallet = p_guest;
  if not found then raise exception 'no join request'; end if;
  insert into public.players (game_id, wallet_address, display_name, has_paid)
  values (p_game_id, p_guest, coalesce(req.name, 'player'), true)
  on conflict (game_id, wallet_address) do nothing;
  if not exists (select 1 from public.players where game_id = p_game_id and wallet_address = p_guest) then
    raise exception 'could not seat the player';
  end if;
  delete from public.card_join_requests where game_id = p_game_id and wallet = p_guest;
end;
$$;

create or replace function public.finish_tap_seat(p_reservation uuid, p_game_id uuid, p_wallet text, p_name text)
returns void language plpgsql security definer as $$
declare
  held public.tap_reservations%rowtype;
begin
  select * into held from public.tap_reservations where id = p_reservation for update;
  if not found or held.used_at is not null or held.expires_at < now() then
    raise exception 'tap reservation is not open';
  end if;
  if held.wallet is not null and held.wallet <> p_wallet then
    raise exception 'this tap belongs to another login';
  end if;
  insert into public.players (game_id, wallet_address, display_name, has_paid)
  values (p_game_id, p_wallet, coalesce(p_name, 'player'), true)
  on conflict (game_id, wallet_address) do nothing;
  if not exists (select 1 from public.players where game_id = p_game_id and wallet_address = p_wallet) then
    raise exception 'could not seat the player';
  end if;
  update public.tap_reservations set used_at = now(), wallet = p_wallet where id = p_reservation;
end;
$$;

create or replace function public.claim_powerup_card(p_uid text, p_wallet text)
returns public.powerup_cards language plpgsql security definer as $$
declare
  card public.powerup_cards%rowtype;
begin
  select * into card from public.powerup_cards where nfc_serial = p_uid for update;
  if not found then raise exception 'not a power-up card'; end if;
  if card.owner_wallet not in ('unclaimed', p_wallet) then raise exception 'this card is already claimed'; end if;
  if card.chain_status not in ('minted', 'transferred') or card.mint_address is null then
    raise exception 'card asset is not ready';
  end if;
  update public.powerup_cards set owner_wallet = p_wallet where id = card.id returning * into card;
  return card;
end;
$$;

create table if not exists public.scheduler_runs (
  job text primary key,
  last_success_at timestamptz,
  last_error text
);

create or replace function public.recover_abandoned_matches()
returns integer language plpgsql security definer as $$
declare
  n integer := 0;
  g record;
begin
  perform public.mark_game_server();
  for g in
    select id, match_id from public.games
    where status = 'playing' and host_seen_at is not null and host_seen_at < now() - interval '90 seconds'
  loop
    update public.games set status = 'gameover' where id = g.id and match_id = g.match_id and status = 'playing';
    n := n + 1;
  end loop;
  insert into public.scheduler_runs (job, last_success_at, last_error)
  values ('recover-abandoned-matches', now(), null)
  on conflict (job) do update set last_success_at = now(), last_error = null;
  return n;
end;
$$;
revoke all on function public.recover_abandoned_matches() from public, anon, authenticated;
grant execute on function public.recover_abandoned_matches() to service_role;
grant execute on function public.approve_card_join(uuid, text, text) to service_role;
grant execute on function public.finish_tap_seat(uuid, uuid, text, text) to service_role;
grant execute on function public.claim_powerup_card(text, text) to service_role;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    create extension if not exists pg_net;
    perform cron.schedule('recover-abandoned-matches', '* * * * *', 'select public.recover_abandoned_matches()');
    perform cron.schedule(
      'settle-abandoned-matches',
      '* * * * *',
      $cron$select net.http_post(
        url := current_setting('app.settings.supabase_url', true) || '/functions/v1/powerup-settle',
        headers := jsonb_build_object('Authorization', 'Bearer ' || current_setting('app.settings.service_role_key', true), 'Content-Type', 'application/json'),
        body := '{}'::jsonb
      )$cron$
    );
  else
    insert into public.scheduler_runs (job, last_success_at, last_error)
    values ('recover-abandoned-matches', null, 'pg_cron is not installed on this database')
    on conflict (job) do nothing;
  end if;
end $$;
