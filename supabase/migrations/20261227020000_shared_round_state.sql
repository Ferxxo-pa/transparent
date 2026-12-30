-- Shared multiplayer round state for free-play.
-- Apply before a client build that reads these columns.
-- Safe to re-run.

alter table public.games drop constraint if exists games_status_check;
alter table public.games
  add constraint games_status_check
  check (status in ('waiting', 'playing', 'voting', 'gameover', 'cancelled'));

alter table public.games add column if not exists current_round_mode text;
alter table public.games add column if not exists storyteller_prompt text;
alter table public.games add column if not exists classic_sub_mode text;
alter table public.games add column if not exists current_question_text text;
alter table public.games add column if not exists phase_deadline_at timestamptz;
alter table public.games add column if not exists used_question_indices integer[] default '{}';
alter table public.games add column if not exists hot_seat_history jsonb not null default '{}'::jsonb;
alter table public.games add column if not exists scores jsonb not null default '{}'::jsonb;
alter table public.games add column if not exists stake_votes jsonb not null default '{}'::jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'games_current_round_mode_check') then
    alter table public.games
      add constraint games_current_round_mode_check
      check (current_round_mode is null or current_round_mode in ('classic', 'exposer', 'storyteller'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'games_classic_sub_mode_check') then
    alter table public.games
      add constraint games_classic_sub_mode_check
      check (classic_sub_mode is null or classic_sub_mode in ('all-or-nothing', 'chip-away'));
  end if;
end $$;

-- Secret storyteller choice. Hidden from the public games row until reveal.
create table if not exists public.storyteller_secrets (
  game_id         uuid not null references public.games(id) on delete cascade,
  round           integer not null,
  choice          text not null check (choice in ('truth', 'fake')),
  hot_seat_wallet text not null,
  created_at      timestamptz not null default now(),
  primary key (game_id, round)
);

alter table public.storyteller_secrets enable row level security;
revoke all on table public.storyteller_secrets from public, anon, authenticated;

create or replace function public.put_storyteller_secret(
  p_game_id uuid,
  p_round integer,
  p_choice text,
  p_wallet text
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hot text;
begin
  if p_choice not in ('truth', 'fake') then
    raise exception 'invalid storyteller choice';
  end if;
  select current_hot_seat_player into v_hot from public.games where id = p_game_id;
  if v_hot is null or v_hot <> p_wallet then
    raise exception 'only the hot-seat player may set the storyteller choice';
  end if;
  insert into public.storyteller_secrets (game_id, round, choice, hot_seat_wallet)
  values (p_game_id, p_round, p_choice, p_wallet)
  on conflict (game_id, round)
  do update set choice = excluded.choice, hot_seat_wallet = excluded.hot_seat_wallet;
end;
$$;

create or replace function public.get_storyteller_choice(
  p_game_id uuid,
  p_wallet text
) returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_phase text;
  v_round integer;
  v_hot text;
  v_choice text;
begin
  select game_phase, current_round, current_hot_seat_player
    into v_phase, v_round, v_hot
    from public.games
   where id = p_game_id;
  if v_round is null then
    return null;
  end if;
  select choice into v_choice
    from public.storyteller_secrets
   where game_id = p_game_id and round = v_round;
  if v_choice is null then
    return null;
  end if;
  if v_phase = 'storyteller-reveal' or p_wallet = v_hot then
    return v_choice;
  end if;
  return null;
end;
$$;

revoke all on function public.put_storyteller_secret(uuid, integer, text, text) from public;
revoke all on function public.get_storyteller_choice(uuid, text) from public;
grant execute on function public.put_storyteller_secret(uuid, integer, text, text) to anon, authenticated, service_role;
grant execute on function public.get_storyteller_choice(uuid, text) to anon, authenticated, service_role;

-- One question vote per player per round.
create table if not exists public.question_votes (
  id          uuid primary key default gen_random_uuid(),
  game_id     uuid not null references public.games(id) on delete cascade,
  round       integer not null,
  voter_wallet text not null,
  question_id uuid not null references public.question_submissions(id) on delete cascade,
  created_at  timestamptz not null default now(),
  unique (game_id, round, voter_wallet)
);

alter table public.question_votes enable row level security;
drop policy if exists "anon can read question votes" on public.question_votes;
create policy "anon can read question votes" on public.question_votes for select using (true);
revoke insert, update, delete on table public.question_votes from public, anon, authenticated;
grant select on table public.question_votes to anon, authenticated, service_role;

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
begin
  insert into public.question_votes (game_id, round, voter_wallet, question_id)
  values (p_game_id, p_round, p_voter, p_question_id);
  update public.question_submissions
     set votes = votes + 1
   where id = p_question_id
     and game_id = p_game_id
     and round = p_round;
  if not found then
    raise exception 'question not found for this round';
  end if;
exception
  when unique_violation then
    raise exception 'already voted on a question this round';
end;
$$;

revoke all on function public.cast_question_vote(uuid, integer, text, uuid) from public;
grant execute on function public.cast_question_vote(uuid, integer, text, uuid) to anon, authenticated, service_role;

-- Keep protected-column trigger in step when the escrow-hardening migration is present.
create or replace function public.protect_game_columns()
returns trigger
language plpgsql
security definer
as $$
begin
  if coalesce(auth.role(), 'postgres') not in ('anon', 'authenticated') then
    return new;
  end if;

  if new.status                  is distinct from old.status
     or new.game_phase              is distinct from old.game_phase
     or new.current_round           is distinct from old.current_round
     or new.current_question_index  is distinct from old.current_question_index
     or new.current_hot_seat_player is distinct from old.current_hot_seat_player
     or new.host_wallet             is distinct from old.host_wallet
     or new.buy_in_lamports         is distinct from old.buy_in_lamports
     or new.room_code               is distinct from old.room_code
     or new.game_pda                is distinct from old.game_pda
     or new.storyteller_choice      is distinct from old.storyteller_choice
     or new.current_round_mode      is distinct from old.current_round_mode
     or new.storyteller_prompt      is distinct from old.storyteller_prompt
     or new.current_question_text   is distinct from old.current_question_text
     or new.phase_deadline_at       is distinct from old.phase_deadline_at
     or new.hot_seat_history        is distinct from old.hot_seat_history
  then
    raise exception 'protected game columns can only be changed via the game server (advance-phase / settle-game)';
  end if;

  return new;
end;
$$;
