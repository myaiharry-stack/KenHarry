create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete cascade,
  description text not null check (char_length(description) between 1 and 80),
  type text not null check (type in ('income', 'expense', 'Solar', 'Hotel', 'Makan', 'Toll')),
  amount numeric(14, 2) not null check (amount > 0),
  transaction_date date not null,
  created_at timestamptz not null default now()
);

alter table public.transactions
  add column if not exists km_awal numeric(14, 2),
  add column if not exists km_akhir numeric(14, 2),
  add column if not exists harga_per_liter_solar numeric(12, 2),
  add column if not exists solar_trip_required boolean;

update public.transactions
set solar_trip_required = false
where solar_trip_required is null;

alter table public.transactions
  alter column solar_trip_required set default true,
  alter column solar_trip_required set not null;

alter table public.transactions
  drop constraint if exists transactions_solar_trip_details_check;
alter table public.transactions
  add constraint transactions_solar_trip_details_check
  check (
    type <> 'Solar'
    or not solar_trip_required
    or (
      km_awal is not null
      and km_akhir is not null
      and km_akhir >= km_awal
      and harga_per_liter_solar is not null
      and harga_per_liter_solar > 0
    )
  ) not valid;

create index if not exists transactions_transaction_date_idx
  on public.transactions (transaction_date desc, created_at desc);

alter table public.transactions enable row level security;

grant select, insert, update, delete on public.transactions to authenticated;

drop policy if exists "Signed-in users can read the shared ledger" on public.transactions;
create policy "Signed-in users can read the shared ledger"
  on public.transactions for select to authenticated
  using (true);

drop policy if exists "Users can add their own transactions" on public.transactions;
create policy "Users can add their own transactions"
  on public.transactions for insert to authenticated
  with check (created_by = (select auth.uid()));

drop policy if exists "Creators can update their transactions" on public.transactions;
create policy "Creators can update their transactions"
  on public.transactions for update to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

drop policy if exists "Creators can delete their transactions" on public.transactions;
create policy "Creators can delete their transactions"
  on public.transactions for delete to authenticated
  using (created_by = (select auth.uid()));

create table if not exists public.vehicle_trips (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid references public.transactions(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  tanggal date not null,
  km_awal numeric(14, 2) not null check (km_awal >= 0),
  km_akhir numeric(14, 2) not null check (km_akhir >= km_awal),
  jarak_tempuh numeric(14, 2) generated always as (km_akhir - km_awal) stored,
  amount_solar numeric(14, 2) not null check (amount_solar > 0),
  harga_per_liter numeric(12, 2) not null check (harga_per_liter > 0),
  total_liter numeric(14, 4) generated always as (amount_solar / nullif(harga_per_liter, 0)) stored,
  km_per_liter numeric(14, 4) generated always as (
    (km_akhir - km_awal) / nullif(amount_solar / nullif(harga_per_liter, 0), 0)
  ) stored,
  created_at timestamptz not null default now()
);

alter table public.vehicle_trips
  add column if not exists transaction_id uuid references public.transactions(id) on delete cascade;
alter table public.vehicle_trips
  drop constraint if exists vehicle_trips_check;
alter table public.vehicle_trips
  drop constraint if exists vehicle_trips_km_akhir_check;
alter table public.vehicle_trips
  add constraint vehicle_trips_km_akhir_check check (km_akhir >= km_awal) not valid;
create unique index if not exists vehicle_trips_transaction_id_idx
  on public.vehicle_trips (transaction_id);

create index if not exists vehicle_trips_tanggal_idx
  on public.vehicle_trips (tanggal desc, created_at desc);

alter table public.vehicle_trips enable row level security;
grant select, insert, update, delete on public.vehicle_trips to authenticated;

drop policy if exists "Signed-in users can read shared vehicle trips" on public.vehicle_trips;
create policy "Signed-in users can read shared vehicle trips"
  on public.vehicle_trips for select to authenticated
  using (true);

drop policy if exists "Users can add their own vehicle trips" on public.vehicle_trips;
create policy "Users can add their own vehicle trips"
  on public.vehicle_trips for insert to authenticated
  with check (created_by = (select auth.uid()));

drop policy if exists "Creators can update their vehicle trips" on public.vehicle_trips;
create policy "Creators can update their vehicle trips"
  on public.vehicle_trips for update to authenticated
  using (created_by = (select auth.uid()))
  with check (created_by = (select auth.uid()));

drop policy if exists "Creators can delete their vehicle trips" on public.vehicle_trips;
create policy "Creators can delete their vehicle trips"
  on public.vehicle_trips for delete to authenticated
  using (created_by = (select auth.uid()));

create or replace function public.sync_solar_transaction_to_vehicle_trip()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    delete from public.vehicle_trips where transaction_id = old.id;
    return old;
  end if;

  if new.type = 'Solar'
    and new.km_awal is not null
    and new.km_akhir is not null
    and new.harga_per_liter_solar is not null then
    insert into public.vehicle_trips (
      transaction_id,
      created_by,
      tanggal,
      km_awal,
      km_akhir,
      amount_solar,
      harga_per_liter
    ) values (
      new.id,
      new.created_by,
      new.transaction_date,
      new.km_awal,
      new.km_akhir,
      new.amount,
      new.harga_per_liter_solar
    )
    on conflict (transaction_id) do update set
      created_by = excluded.created_by,
      tanggal = excluded.tanggal,
      km_awal = excluded.km_awal,
      km_akhir = excluded.km_akhir,
      amount_solar = excluded.amount_solar,
      harga_per_liter = excluded.harga_per_liter;
  else
    delete from public.vehicle_trips where transaction_id = new.id;
  end if;

  return new;
end;
$$;

drop trigger if exists sync_solar_transaction_to_vehicle_trip on public.transactions;
create trigger sync_solar_transaction_to_vehicle_trip
  after insert or update or delete on public.transactions
  for each row execute function public.sync_solar_transaction_to_vehicle_trip();

create table if not exists public.vehicle_settings (
  id text primary key default 'default' check (id = 'default'),
  harga_per_liter numeric(12, 2) not null check (harga_per_liter > 0),
  dashboard_title text not null default 'My Dec 2026 Trips',
  dashboard_subtitle text not null default 'A clear picture of what comes in and what goes out.',
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now()
);

alter table public.vehicle_settings
  add column if not exists dashboard_title text not null default 'My Dec 2026 Trips',
  add column if not exists dashboard_subtitle text not null default 'A clear picture of what comes in and what goes out.';

alter table public.vehicle_settings enable row level security;
grant select, insert, update on public.vehicle_settings to authenticated;

drop policy if exists "Signed-in users can read vehicle settings" on public.vehicle_settings;
create policy "Signed-in users can read vehicle settings"
  on public.vehicle_settings for select to authenticated
  using (true);

drop policy if exists "Signed-in users can set shared fuel price" on public.vehicle_settings;
create policy "Signed-in users can set shared fuel price"
  on public.vehicle_settings for insert to authenticated
  with check (updated_by = (select auth.uid()));

drop policy if exists "Signed-in users can update shared fuel price" on public.vehicle_settings;
create policy "Signed-in users can update shared fuel price"
  on public.vehicle_settings for update to authenticated
  using (true)
  with check (updated_by = (select auth.uid()));

create or replace function public.reset_shared_transactions(p_confirmation text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  deleted_transactions integer;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_confirmation is distinct from 'RESET' then
    raise exception 'Reset confirmation did not match';
  end if;

  delete from public.vehicle_trips;
  delete from public.transactions;
  get diagnostics deleted_transactions = row_count;
  return deleted_transactions;
end;
$$;

revoke all on function public.reset_shared_transactions(text) from public;
grant execute on function public.reset_shared_transactions(text) to authenticated;