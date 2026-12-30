-- Audit round 2. Devnet only. Safe to re-run.

alter table public.games add column if not exists room_id uuid;
alter table public.games add column if not exists match_id uuid;
update public.games set room_id = id where room_id is null;
update public.games set match_id = gen_random_uuid() where match_id is null;
alter table public.tap_reservations add column if not exists uid_hex text;
alter table public.tap_reservations add column if not exists tap_counter integer;

alter table public.powerup_cards add column if not exists asset_id text;
update public.powerup_cards set asset_id = id where asset_id is null;
create unique index if not exists powerup_cards_asset_id_idx on public.powerup_cards (asset_id);

alter table public.votes add column if not exists match_id uuid;
alter table public.powerup_plays add column if not exists match_id uuid;
alter table public.powerup_receipts add column if not exists match_id uuid;
alter table public.powerup_receipts add column if not exists accepted boolean not null default false;
alter table public.powerup_receipts add column if not exists result jsonb;
alter table public.powerup_draws add column if not exists match_id uuid;
alter table public.powerup_draws add column if not exists transfer_status text not null default 'drawn';
alter table public.powerup_draws add column if not exists counts_applied boolean not null default false;

alter table public.votes drop constraint if exists votes_game_id_round_voter_wallet_key;
create unique index if not exists votes_match_round_voter_idx on public.votes (game_id, match_id, round, voter_wallet);

alter table public.powerup_draws drop constraint if exists powerup_draws_pkey;
create unique index if not exists powerup_draws_match_card_idx on public.powerup_draws (match_id, card_id);

create table if not exists public.card_join_requests (
  game_id uuid not null references public.games (id) on delete cascade,
  wallet text not null,
  name text not null default 'player',
  created_at timestamptz not null default now(),
  primary key (game_id, wallet)
);

create table if not exists public.name_consent (
  game_id uuid not null references public.games (id) on delete cascade,
  match_id uuid not null,
  wallet text not null,
  show_name boolean not null default false,
  primary key (match_id, wallet)
);

alter table public.card_join_requests enable row level security;
alter table public.name_consent enable row level security;
drop policy if exists card_join_requests_read on public.card_join_requests;
create policy card_join_requests_read on public.card_join_requests for select using (true);
drop policy if exists name_consent_read on public.name_consent;
create policy name_consent_read on public.name_consent for select using (true);

create or replace function public.offer_pot(p_game_id uuid, p_wallet text, p_amount integer)
returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  raise jsonb;
  credits jsonb;
  bounty integer;
  raises integer;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.status <> 'playing' or g.game_phase <> 'answering' then raise exception 'offers are closed'; end if;
  if coalesce(g.skip_mode, 'degen') = 'chill' then raise exception 'chill tables do not bid'; end if;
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

create or replace function public.collect_offer(p_game_id uuid, p_wallet text)
returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  raise jsonb;
  credits jsonb;
  bounty integer;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.game_phase <> 'answering' or p_wallet <> g.current_hot_seat_player then raise exception 'only the hot seat can collect'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  if coalesce(raise->>'status', 'open') <> 'open' then raise exception 'pot is closed'; end if;
  credits := coalesce(g.player_credits, '{}'::jsonb);
  bounty := coalesce((raise->>'bounty')::int, 0);
  credits := jsonb_set(credits, array[p_wallet], to_jsonb(coalesce((credits->>p_wallet)::int, 100) + bounty));
  raise := '{"bounty":0,"raises":0,"escrow":{},"status":"closed"}'::jsonb;
  update public.games
    set player_credits = credits, pot_raise = raise, game_phase = 'cross-exam'
    where id = p_game_id;
  return jsonb_build_object('player_credits', credits, 'pot_raise', raise, 'game_phase', 'cross-exam');
end;
$$;

create or replace function public.pass_question(p_game_id uuid, p_wallet text)
returns jsonb language plpgsql security definer as $$
declare
  g public.games%rowtype;
  raise jsonb;
  credits jsonb;
  cost integer;
  wallet text;
  amount integer;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if g.game_phase <> 'answering' or p_wallet <> g.current_hot_seat_player then raise exception 'only the hot seat can pass'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  credits := coalesce(g.player_credits, '{}'::jsonb);
  for wallet, amount in select key, value::int from jsonb_each_text(coalesce(raise->'escrow', '{}'::jsonb)) loop
    credits := jsonb_set(credits, array[wallet], to_jsonb(coalesce((credits->>wallet)::int, 100) + amount));
  end loop;
  cost := 0;
  if coalesce(g.skip_mode, 'degen') <> 'chill' then
    cost := case when coalesce((raise->>'bounty')::int, 0) > 0 then (raise->>'bounty')::int else 10 end;
    if coalesce((credits->>p_wallet)::int, 100) < cost then cost := 0; end if;
  end if;
  credits := jsonb_set(credits, array[p_wallet], to_jsonb(coalesce((credits->>p_wallet)::int, 100) - cost));
  raise := '{"bounty":0,"raises":0,"escrow":{},"status":"closed"}'::jsonb;
  update public.games set player_credits = credits, pot_raise = raise where id = p_game_id;
  return jsonb_build_object('player_credits', credits, 'pot_raise', raise, 'cost', cost);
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
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  select * into prior from public.powerup_receipts where id = p_receipt;
  if found and prior.accepted then return prior.result; end if;
  state := coalesce(g.powerup_state, '{}'::jsonb);
  hands := coalesce(state->'hands', '{}'::jsonb);
  plays := coalesce(state->'plays', '[]'::jsonb);
  insert into public.powerup_receipts (id, game_id, match_id, card_id, player_wallet, round, tx_sig, accepted, result)
  values (p_receipt, p_game_id, g.match_id, p_card_id, p_wallet, p_round, p_tx_sig, true, '{}'::jsonb)
  on conflict (id) do update set accepted = true, tx_sig = excluded.tx_sig;
  insert into public.powerup_plays (game_id, match_id, card_id, player_wallet, round, kind)
  values (p_game_id, g.match_id, p_card_id, p_wallet, p_round, p_kind);
  plays := plays || jsonb_build_array(jsonb_build_object('cardId', p_card_id, 'playerWallet', p_wallet, 'round', p_round, 'kind', p_kind));
  hands := jsonb_set(hands, array[p_wallet], coalesce((
    select jsonb_agg(card) from jsonb_array_elements(coalesce(hands->p_wallet, '[]'::jsonb)) card
    where card->>'id' <> p_card_id
  ), '[]'::jsonb));
  state := jsonb_set(state, '{hands}', hands);
  state := jsonb_set(state, '{plays}', plays);
  update public.games set powerup_state = state where id = p_game_id;
  update public.powerup_receipts set result = jsonb_build_object('powerup_state', state, 'card_id', p_card_id) where id = p_receipt;
  return jsonb_build_object('powerup_state', state, 'card_id', p_card_id);
end;
$$;

create or replace function public.provision_founder_powerups()
returns integer language plpgsql security definer as $$
declare
  box integer;
  kind text;
  n integer := 0;
begin
  for box in 1..25 loop
    foreach kind in array array['reverse', 'double', 'crack'] loop
      insert into public.powerup_cards (id, asset_id, serial, kind, owner_wallet, edition, nfc_serial, game_key, chain_status)
      values (
        'founder-' || box || '-' || kind,
        'founder-' || box || '-' || kind,
        lpad((box * 3 - 2 + case kind when 'reverse' then 0 when 'double' then 1 else 2 end)::text, 4, '0'),
        kind,
        'unclaimed',
        'founder',
        'BOX' || lpad(box::text, 2, '0') || '-' || kind,
        false,
        'pending'
      )
      on conflict (id) do nothing;
      n := n + 1;
    end loop;
  end loop;
  return n;
end;
$$;
