-- Run in a new Supabase project dedicated to the Friends Included exercise.
create sequence if not exists public.fi_sales_row start with 2;
create sequence if not exists public.fi_expense_row start with 2;

create table if not exists public.fi_telegram (
  user_id text primary key check (user_id ~ '^[0-9]{1,20}$'),
  chat_id text not null check (chat_id ~ '^[0-9]{1,20}$'),
  employee text unique check (employee in ('richard','anastasia','jean-claude','kevin','svetlana')),
  seen_at timestamptz not null default now()
);

create table if not exists public.fi_records (
  ref text primary key check (ref ~ '^[A-Z0-9][A-Z0-9_-]{1,39}$'),
  kind text not null check (kind in ('sale','expense')),
  submitted_at timestamptz not null default now(),
  submitted_by text not null,
  source text not null check (source in ('web','telegram')),
  origin_chat text,
  telegram_update text unique,
  customer text,
  description text not null check (length(description) between 1 and 500),
  category text check (category in ('Materials','Travel','Other')),
  amount bigint not null check (amount between 1 and 999999999),
  proposed_project text not null check (proposed_project in ('A','B','overhead')),
  final_project text check (final_project in ('A','B','overhead')),
  proposed_split integer[],
  approved_split integer[],
  commission_pool bigint not null default 0,
  commissions bigint[] not null default '{0,0,0}',
  status text not null check (status in ('pending','approved','awaiting','allocated')),
  decided_at timestamptz,
  decided_by text check (decided_by = 'svetlana'),
  sheet_row integer not null,
  version integer not null default 1,
  sheets_state text not null default 'pending' check (sheets_state in ('pending','sent','failed')),
  sheets_claim uuid,
  sheets_until timestamptz,
  sheets_error text,
  notify_chat text,
  notify_state text not null default 'not_required' check (notify_state in ('not_required','no_recipient','pending','sent','failed')),
  notify_claim uuid,
  notify_until timestamptz,
  notify_error text,
  unique (kind, sheet_row),
  check ((source = 'telegram' and origin_chat is not null and telegram_update is not null)
     or (source = 'web' and origin_chat is null and telegram_update is null)),
  check ((kind = 'sale' and submitted_by in ('richard','anastasia','jean-claude')
      and customer is not null and proposed_project in ('A','B') and category is null
      and proposed_split is not null and status in ('pending','approved'))
    or (kind = 'expense' and submitted_by = 'kevin' and category is not null
      and customer is null and proposed_split is null and status in ('awaiting','allocated'))),
  check ((status in ('pending','awaiting') and final_project is null)
    or (status in ('approved','allocated') and final_project is not null)),
  check ((status = 'approved' and approved_split is not null and commission_pool >= 0)
    or (status <> 'approved' and approved_split is null and commission_pool = 0))
);

create or replace function public.fi_assign_row() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind = 'sale' then
    new.sheet_row := nextval('public.fi_sales_row');
  else
    new.sheet_row := nextval('public.fi_expense_row');
  end if;
  return new;
end;
$$;
drop trigger if exists fi_set_row on public.fi_records;
create trigger fi_set_row before insert on public.fi_records
for each row execute function public.fi_assign_row();

alter table public.fi_records enable row level security;
alter table public.fi_telegram enable row level security;
revoke all on public.fi_records, public.fi_telegram from public, anon, authenticated;
revoke all on sequence public.fi_sales_row, public.fi_expense_row from public, anon, authenticated;
grant select,insert,update on public.fi_records, public.fi_telegram to service_role;
grant usage,select on sequence public.fi_sales_row, public.fi_expense_row to service_role;
