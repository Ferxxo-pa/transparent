-- Week 1: card-key rooms, in-game coins, power-up cards.
-- Apply after 20261228_crack_the_glass.sql.
-- Does not touch production by itself. Mainnet stays off.

alter table public.games
  add column if not exists card_uid text,
  add column if not exists pot_raise jsonb,
  add column if not exists powerup_state jsonb,
  add column if not exists join_requests jsonb not null default '[]'::jsonb,
  add column if not exists skip_mode text not null default 'degen';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'games_skip_mode_check') then
    alter table public.games add constraint games_skip_mode_check check (skip_mode in ('chill', 'degen'));
  end if;
end $$;

create index if not exists games_card_uid_idx on public.games (card_uid) where card_uid is not null;

-- In-game coins live only on games.player_credits and reset every game.
-- credits_ledger stays the card-claim history and is not the play balance.
comment on column public.games.player_credits is 'In-game coins. Reset to 100 at the start of each game. No cash value.';

create table if not exists public.powerup_cards (
  id            text primary key,
  serial        text not null unique,
  kind          text not null check (kind in ('reverse', 'double', 'crack')),
  owner_wallet  text not null,
  edition       text not null default 'first',
  games_played  integer not null default 0,
  tables_played integer not null default 0,
  uses          integer not null default 0,
  mint_address  text,
  chain_status  text not null default 'pending',
  created_at    timestamptz not null default now()
);

create index if not exists powerup_cards_owner_idx on public.powerup_cards (owner_wallet);

create table if not exists public.powerup_plays (
  id             uuid primary key default gen_random_uuid(),
  game_id        uuid not null references public.games (id) on delete cascade,
  card_id        text not null references public.powerup_cards (id),
  player_wallet  text not null,
  round          integer not null,
  kind           text not null,
  circulated_to  text,
  created_at     timestamptz not null default now()
);

create table if not exists public.powerup_receipts (
  id            text primary key,
  game_id       uuid not null references public.games (id) on delete cascade,
  card_id       text not null,
  player_wallet text not null,
  round         integer not null,
  tx_sig        text,
  created_at    timestamptz not null default now(),
  unique (game_id, card_id, player_wallet, round)
);

create table if not exists public.powerup_history (
  id             uuid primary key default gen_random_uuid(),
  card_id        text not null,
  asset_address  text,
  game_id        uuid,
  from_wallet    text,
  to_wallet      text,
  tx_sig         text,
  event          text not null,
  created_at     timestamptz not null default now()
);

create table if not exists public.powerup_draws (
  game_id     uuid not null references public.games (id) on delete cascade,
  card_id     text not null,
  seed        text not null,
  recipient   text not null,
  created_at  timestamptz not null default now(),
  primary key (game_id, card_id)
);

alter table public.powerup_cards
  add column if not exists nfc_serial text unique,
  add column if not exists first_finder text,
  add column if not exists game_key boolean not null default false;

alter table public.powerup_receipts enable row level security;
alter table public.powerup_history enable row level security;
alter table public.powerup_draws enable row level security;

drop policy if exists powerup_receipts_read on public.powerup_receipts;
create policy powerup_receipts_read on public.powerup_receipts for select using (true);
drop policy if exists powerup_history_read on public.powerup_history;
create policy powerup_history_read on public.powerup_history for select using (true);
drop policy if exists powerup_draws_read on public.powerup_draws;
create policy powerup_draws_read on public.powerup_draws for select using (true);

alter table public.powerup_cards enable row level security;
alter table public.powerup_plays enable row level security;

drop policy if exists powerup_cards_read on public.powerup_cards;
create policy powerup_cards_read on public.powerup_cards for select using (true);

drop policy if exists powerup_plays_read on public.powerup_plays;
create policy powerup_plays_read on public.powerup_plays for select using (true);

-- Ownership and history are written only by server operations using the service role.
drop policy if exists powerup_cards_write on public.powerup_cards;
drop policy if exists powerup_cards_update on public.powerup_cards;
drop policy if exists powerup_plays_write on public.powerup_plays;
drop policy if exists powerup_plays_update on public.powerup_plays;
drop policy if exists powerup_receipts_write on public.powerup_receipts;
drop policy if exists powerup_history_write on public.powerup_history;
drop policy if exists powerup_draws_write on public.powerup_draws;

create table if not exists public.game_keys (
  uid_hex text primary key,
  owner_wallet text not null,
  first_finder text not null,
  mint_address text,
  created_at timestamptz not null default now()
);

create table if not exists public.tap_reservations (
  id uuid primary key,
  picc text,
  cmac text,
  dev boolean not null default false,
  expires_at timestamptz not null,
  used_at timestamptz
);

alter table public.games add column if not exists host_seen_at timestamptz;

create or replace function public.offer_pot(p_game_id uuid, p_wallet text, p_amount integer)
returns jsonb
language plpgsql
security definer
as $$
declare
  g public.games%rowtype;
  raise jsonb;
  credits jsonb;
  bounty integer;
  raises integer;
begin
  select * into g from public.games where id = p_game_id for update;
  if not found then raise exception 'game missing'; end if;
  if p_amount <> 20 then raise exception 'each offer is 20'; end if;
  raise := coalesce(g.pot_raise, '{"bounty":0,"raises":0,"escrow":{},"status":"open"}'::jsonb);
  credits := coalesce(g.player_credits, '{}'::jsonb);
  bounty := coalesce((raise->>'bounty')::int, 0);
  raises := coalesce((raise->>'raises')::int, 0);
  if raises >= 3 or bounty + 20 > 60 then raise exception 'pot is closed'; end if;
  if coalesce((credits->>p_wallet)::int, 100) < 20 then raise exception 'not enough tokens'; end if;
  credits := jsonb_set(credits, array[p_wallet], to_jsonb(coalesce((credits->>p_wallet)::int, 100) - 20));
  raise := jsonb_set(raise, '{bounty}', to_jsonb(bounty + 20));
  raise := jsonb_set(raise, '{raises}', to_jsonb(raises + 1));
  raise := jsonb_set(raise, array['escrow', p_wallet], to_jsonb(coalesce((raise->'escrow'->>p_wallet)::int, 0) + 20));
  update public.games set player_credits = credits, pot_raise = raise where id = p_game_id;
  return jsonb_build_object('player_credits', credits, 'pot_raise', raise);
end;
$$;
