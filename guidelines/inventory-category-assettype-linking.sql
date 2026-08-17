-- Connect existing inventory_items rows to the lookup tables.
-- Safe to run after public.categories and public.asset_types have been created and seeded.

begin;

create index if not exists inventory_items_category_text_idx
on public.inventory_items (category);

create index if not exists inventory_items_asset_type_text_idx
on public.inventory_items (asset_type);

create index if not exists inventory_items_category_id_idx
on public.inventory_items (category_id);

create index if not exists inventory_items_asset_type_id_idx
on public.inventory_items (asset_type_id);

-- Backfill category_id from the current category text column.
update public.inventory_items inventory
set category_id = categories.id
from public.categories categories
where inventory.category_id is null
  and btrim(inventory.category) <> ''
  and lower(btrim(inventory.category)) = lower(btrim(categories.name));

-- Backfill asset_type_id from the current legacy asset_type text column.
-- Legacy values in inventory_items.asset_type:
--   consumable
--   non_consumable
--   digital_asset
-- Lookup names in public.asset_types:
--   Inventory Item
--   Physical Asset
--   Digital Asset
update public.inventory_items inventory
set asset_type_id = asset_types.id
from public.asset_types asset_types
where inventory.asset_type_id is null
  and (
    (inventory.asset_type = 'consumable' and lower(asset_types.name) = 'inventory item')
    or (inventory.asset_type = 'non_consumable' and lower(asset_types.name) = 'physical asset')
    or (inventory.asset_type = 'digital_asset' and lower(asset_types.name) = 'digital asset')
  );

-- Normalize the text columns from the linked lookup tables when IDs are present.
update public.inventory_items inventory
set category = categories.name
from public.categories categories
where inventory.category_id = categories.id
  and inventory.category is distinct from categories.name;

update public.inventory_items inventory
set asset_type = case
  when lower(asset_types.name) = 'inventory item' then 'consumable'
  when lower(asset_types.name) = 'physical asset' then 'non_consumable'
  when lower(asset_types.name) = 'digital asset' then 'digital_asset'
  else inventory.asset_type
end
from public.asset_types asset_types
where inventory.asset_type_id = asset_types.id;

-- Optional integrity check queries:
-- select id, inventory_number, name, category, category_id from public.inventory_items where category_id is null;
-- select id, inventory_number, name, asset_type, asset_type_id from public.inventory_items where asset_type_id is null;

commit;
