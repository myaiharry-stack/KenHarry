create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete cascade,
  description text not null check (char_length(description) between 1 and 80),
  type text not null check (type in ('income', 'expense', 'Solar', 'Hotel', 'Makan', 'Toll')),
  amount numeric(14, 2) not null check (amount > 0),
  transaction_date date not null,
  created_at timestamptz not null default now()
);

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