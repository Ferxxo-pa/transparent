-- NTAG 424 DNA tap-to-claim columns and atomic rolling-counter check.
-- Apply after 20261015_cards_and_credits.sql. Service role only.

alter table public.cards
  add column if not exists card_type    text not null default 'static',
  add column if not exists uid_hex      text,
  add column if not exists last_counter integer not null default 0,
  add column if not exists key_version  smallint not null default 1,
  add column if not exists edition      text,
  add column if not exists batch_id     text,
  add column if not exists status       text not null default 'unclaimed',
  add column if not exists last_tap_at  timestamptz;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'cards_card_type_check') then
    alter table public.cards
      add constraint cards_card_type_check check (card_type in ('static', 'ntag424'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cards_uid_hex_check') then
    alter table public.cards
      add constraint cards_uid_hex_check check (uid_hex is null or uid_hex ~ '^[0-9A-F]{14}$');
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cards_last_counter_check') then
    alter table public.cards
      add constraint cards_last_counter_check check (last_counter >= 0 and last_counter <= 16777215);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cards_status_check') then
    alter table public.cards
      add constraint cards_status_check check (status in ('unclaimed', 'claimed', 'blocked'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cards_ntag424_uid') then
    alter table public.cards
      add constraint cards_ntag424_uid check (card_type <> 'ntag424' or uid_hex is not null);
  end if;
end $$;

create unique index if not exists cards_uid_hex_uidx on public.cards (uid_hex) where uid_hex is not null;
create index if not exists cards_batch_idx on public.cards (batch_id);

update public.cards set status = 'claimed' where claimed_at is not null and status = 'unclaimed';

create or replace function public.apply_ntag424_tap(
  p_uid_hex  text,
  p_counter  integer,
  p_user_id  text
) returns table (result text, card_id text, serial text, role text, granted integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_card public.cards%rowtype;
  v_claimed_count integer;
  v_grant integer := 0;
begin
  select * into v_card
    from public.cards
   where uid_hex = upper(p_uid_hex)
     and card_type = 'ntag424'
   for update;

  if not found then
    result := 'unknown'; card_id := null; serial := null; role := null; granted := 0;
    return next; return;
  end if;

  if v_card.status = 'blocked' then
    result := 'blocked'; card_id := v_card.id; serial := v_card.serial; role := v_card.role; granted := 0;
    return next; return;
  end if;

  if p_counter <= v_card.last_counter then
    result := 'stale'; card_id := v_card.id; serial := v_card.serial; role := v_card.role; granted := 0;
    return next; return;
  end if;

  update public.cards
     set last_counter = p_counter,
         last_tap_at = now()
   where id = v_card.id;

  if v_card.claimed_at is null then
    if p_user_id is null then
      result := 'claimable'; card_id := v_card.id; serial := v_card.serial; role := v_card.role; granted := 0;
      return next; return;
    end if;

    select count(*) into v_claimed_count
      from public.cards
     where claimed_by = p_user_id;
    if v_claimed_count >= 5 then
      result := 'cap'; card_id := v_card.id; serial := v_card.serial; role := v_card.role; granted := 0;
      return next; return;
    end if;

    update public.cards
       set claimed_by = p_user_id,
           claimed_at = now(),
           status = 'claimed'
     where id = v_card.id
       and claimed_at is null;

    if v_card.role = 'player' then
      v_grant := 100;
      insert into public.credits_ledger (user_id, delta, reason, card_id, idempotency_key)
      values (p_user_id, v_grant, 'card_claim', v_card.id, 'card_claim:' || v_card.id)
      on conflict (idempotency_key) do nothing;
    end if;

    result := 'claimed'; card_id := v_card.id; serial := v_card.serial; role := v_card.role; granted := v_grant;
    return next; return;
  end if;

  if v_card.claimed_by = p_user_id then
    if v_card.role = 'player' then
      insert into public.credits_ledger (user_id, delta, reason, card_id, idempotency_key)
      values (p_user_id, 100, 'card_claim', v_card.id, 'card_claim:' || v_card.id)
      on conflict (idempotency_key) do nothing;
    end if;
    result := 'owner_tap'; card_id := v_card.id; serial := v_card.serial; role := v_card.role; granted := 0;
    return next; return;
  end if;

  result := 'other_owner_tap'; card_id := v_card.id; serial := v_card.serial; role := v_card.role; granted := 0;
  return next;
end;
$$;

revoke all on function public.apply_ntag424_tap(text, integer, text) from public, anon, authenticated;
grant execute on function public.apply_ntag424_tap(text, integer, text) to service_role;

revoke all on table public.cards from public, anon, authenticated;
