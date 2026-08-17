alter table public.inventory_items
add column if not exists asset_type text;

update public.inventory_items
set asset_type = case
  when lower(trim(category)) in ('supplies', 'office supplies', 'cleaning supplies', 'consumables', 'paper', 'ink', 'pens') then 'Consumable'
  when lower(trim(category)) in ('software', 'licenses', 'digital', 'subscription', 'it services', 'saas') then 'Digital Asset'
  else 'Non-Consumable'
end
where asset_type is null;

alter table public.inventory_items
alter column asset_type set default 'Non-Consumable';

update public.inventory_items
set asset_type = 'Non-Consumable'
where asset_type is null;

alter table public.inventory_items
alter column asset_type set not null;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'inventory_items_asset_type_check'
      and conrelid = 'public.inventory_items'::regclass
  ) then
    alter table public.inventory_items
    add constraint inventory_items_asset_type_check
    check (asset_type in ('Consumable', 'Non-Consumable', 'Digital Asset'));
  end if;
end $$;

create index if not exists inventory_items_asset_type_idx
on public.inventory_items (asset_type);
