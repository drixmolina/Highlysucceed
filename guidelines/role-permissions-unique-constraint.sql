begin;

alter table public.role_permissions
drop constraint if exists role_permissions_role_module_key_key;

alter table public.role_permissions
add constraint role_permissions_role_module_key_key
unique (role, module_key);

commit;
