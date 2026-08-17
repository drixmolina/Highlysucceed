create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  is_active boolean not null default true,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

alter table public.inventory_items
add column if not exists category_id uuid references public.categories(id);

alter table public.inventory_items
add column if not exists purchase_date date;

alter table public.inventory_items
add column if not exists storage_location text;

alter table public.inventory_items
add column if not exists asset_status text;

alter table public.inventory_items
add column if not exists total_value numeric generated always as (qty * unit_value) stored;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'inventory_items_asset_status_check'
      and conrelid = 'public.inventory_items'::regclass
  ) then
    alter table public.inventory_items
    add constraint inventory_items_asset_status_check
    check (asset_status in ('Available', 'Assigned', 'Maintenance', 'Lost', 'Damaged', 'Retired'));
  end if;
end $$;

insert into public.categories (name)
select distinct category
from public.inventory_items
where category is not null
  and btrim(category) <> ''
on conflict (name) do nothing;

update public.inventory_items inventory
set category_id = categories.id
from public.categories categories
where inventory.category_id is null
  and inventory.category = categories.name;

create index if not exists inventory_items_category_id_idx
on public.inventory_items (category_id);

create index if not exists inventory_items_asset_status_idx
on public.inventory_items (asset_status);
