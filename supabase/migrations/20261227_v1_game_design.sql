-- v1 game-design fields + authenticated storyteller choice reads.
-- Safe to re-run.

alter table public.games add column if not exists host_plays boolean not null default true;
alter table public.games add column if not exists ffa_bag text[] default '{}';
alter table public.games add column if not exists used_storyteller_prompts text[] default '{}';
alter table public.games add column if not exists dig_deeper jsonb not null default '{}'::jsonb;
alter table public.games add column if not exists winning_question_author text;
alter table public.games add column if not exists last_round_deltas jsonb not null default '{}'::jsonb;
alter table public.games add column if not exists player_credits jsonb not null default '{}'::jsonb;
alter table public.games add column if not exists rounds_mode text;

create table if not exists public.player_sessions (
  game_id    uuid not null references public.games(id) on delete cascade,
  wallet     text not null,
  token      text not null,
  created_at timestamptz not null default now(),
  primary key (game_id, wallet)
);

alter table public.player_sessions enable row level security;
revoke all on table public.player_sessions from public, anon, authenticated;

create or replace function public.issue_player_session(
  p_game_id uuid,
  p_wallet text,
  p_token text
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_wallet is null or length(p_wallet) < 8 or p_token is null or length(p_token) < 16 then
    raise exception 'invalid player session';
  end if;
  if not exists (
    select 1 from public.players
     where game_id = p_game_id and wallet_address = p_wallet
  ) and not exists (
    select 1 from public.games
     where id = p_game_id and host_wallet = p_wallet
  ) then
    raise exception 'player is not in this game';
  end if;
  insert into public.player_sessions (game_id, wallet, token)
  values (p_game_id, p_wallet, p_token)
  on conflict (game_id, wallet)
  do update set token = excluded.token, created_at = now();
end;
$$;

create or replace function public.get_storyteller_choice(
  p_game_id uuid,
  p_wallet text,
  p_token text default null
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
  v_session_wallet text;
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
  if v_phase = 'storyteller-reveal' then
    return v_choice;
  end if;
  if p_token is null or length(p_token) < 16 then
    return null;
  end if;
  select wallet into v_session_wallet
    from public.player_sessions
   where game_id = p_game_id and token = p_token;
  if v_session_wallet is null then
    return null;
  end if;
  if v_session_wallet = v_hot and (p_wallet is null or p_wallet = v_session_wallet) then
    return v_choice;
  end if;
  return null;
end;
$$;

revoke all on function public.issue_player_session(uuid, text, text) from public;
revoke all on function public.get_storyteller_choice(uuid, text) from public;
revoke all on function public.get_storyteller_choice(uuid, text, text) from public;
grant execute on function public.issue_player_session(uuid, text, text) to anon, authenticated, service_role;
grant execute on function public.get_storyteller_choice(uuid, text, text) to anon, authenticated, service_role;
