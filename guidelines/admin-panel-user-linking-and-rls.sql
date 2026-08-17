begin;

-- =========================================================
-- ADMIN PANEL USER LINKING + RLS MIGRATION
-- Fits the current live schema:
-- - public.profiles
-- - public.employees
-- - public.audit_logs
-- - public.role_permissions
-- - public.system_settings
-- =========================================================

-- ---------------------------------------------------------
-- 1. Helper functions for role checks
-- ---------------------------------------------------------
create or replace function public.current_app_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select p.role
      from public.profiles p
      where p.id = auth.uid()
    ),
    'employee'
  );
$$;

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_app_role() = 'super_admin';
$$;

create or replace function public.is_admin_reader()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.current_app_role() in ('super_admin', 'hr_manager');
$$;

-- ---------------------------------------------------------
-- 2. Utility for writing audit rows
-- ---------------------------------------------------------
create or replace function public.write_audit_log(
  p_action text,
  p_module_key text,
  p_target_table text default null,
  p_target_id text default null,
  p_details jsonb default '{}'::jsonb,
  p_action_result text default 'success'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.audit_logs (
    actor_user_id,
    actor_role,
    action,
    module_key,
    target_table,
    target_id,
    details,
    action_result
  )
  values (
    auth.uid(),
    public.current_app_role(),
    p_action,
    p_module_key,
    p_target_table,
    p_target_id,
    coalesce(p_details, '{}'::jsonb),
    coalesce(p_action_result, 'success')
  );
end;
$$;

-- ---------------------------------------------------------
-- 3. Admin RPC: activate / deactivate account
-- ---------------------------------------------------------
create or replace function public.admin_set_account_active(
  p_user_id uuid,
  p_is_active boolean
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only super_admin can change account status.';
  end if;

  update public.profiles
  set
    is_active = p_is_active,
    updated_at = now()
  where id = p_user_id;

  if not found then
    raise exception 'Profile not found for user id %', p_user_id;
  end if;

  perform public.write_audit_log(
    case when p_is_active then 'activate_account' else 'deactivate_account' end,
    'admin_panel',
    'profiles',
    p_user_id::text,
    jsonb_build_object('is_active', p_is_active)
  );
end;
$$;

-- ---------------------------------------------------------
-- 4. Admin RPC: set user role
-- ---------------------------------------------------------
create or replace function public.admin_set_user_role(
  p_user_id uuid,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only super_admin can assign roles.';
  end if;

  if p_role not in ('super_admin', 'hr_manager', 'department_head', 'employee') then
    raise exception 'Invalid role: %', p_role;
  end if;

  update public.profiles
  set
    role = p_role,
    updated_at = now()
  where id = p_user_id;

  if not found then
    raise exception 'Profile not found for user id %', p_user_id;
  end if;

  perform public.write_audit_log(
    'set_user_role',
    'admin_panel',
    'profiles',
    p_user_id::text,
    jsonb_build_object('role', p_role)
  );
end;
$$;

-- ---------------------------------------------------------
-- 5. Admin RPC: update department / position
-- Keeps profiles and the linked employee row in sync
-- ---------------------------------------------------------
create or replace function public.admin_update_user_assignment(
  p_user_id uuid,
  p_department text,
  p_position text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_employee_id uuid;
begin
  if not public.is_super_admin() then
    raise exception 'Only super_admin can update user assignment.';
  end if;

  update public.profiles
  set
    department = p_department,
    position = p_position,
    updated_at = now()
  where id = p_user_id;

  if not found then
    raise exception 'Profile not found for user id %', p_user_id;
  end if;

  select e.id
  into v_employee_id
  from public.employees e
  where e.auth_user_id = p_user_id
  limit 1;

  if v_employee_id is not null then
    update public.employees
    set
      department = p_department,
      position = p_position,
      updated_at = now()
    where id = v_employee_id;
  end if;

  perform public.write_audit_log(
    'update_user_assignment',
    'admin_panel',
    'profiles',
    p_user_id::text,
    jsonb_build_object(
      'department', p_department,
      'position', p_position,
      'employee_id', v_employee_id
    )
  );
end;
$$;

-- ---------------------------------------------------------
-- 6. Admin RPC: link auth user to employee row
-- This is the function the Admin Panel Link Employee Record
-- dropdown is already trying to call.
-- ---------------------------------------------------------
create or replace function public.admin_link_auth_user_to_employee(
  p_user_id uuid,
  p_employee_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_employee public.employees%rowtype;
begin
  if not public.is_super_admin() then
    raise exception 'Only super_admin can link users to employee records.';
  end if;

  select *
  into v_profile
  from public.profiles
  where id = p_user_id;

  if not found then
    raise exception 'Profile not found for user id %', p_user_id;
  end if;

  select *
  into v_employee
  from public.employees
  where id = p_employee_id;

  if not found then
    raise exception 'Employee not found for employee id %', p_employee_id;
  end if;

  if v_employee.auth_user_id is not null and v_employee.auth_user_id <> p_user_id then
    raise exception 'Employee % is already linked to another account.', p_employee_id;
  end if;

  -- unlink any other employee currently attached to this user
  update public.employees
  set
    auth_user_id = null,
    updated_at = now()
  where auth_user_id = p_user_id
    and id <> p_employee_id;

  -- link selected employee to the profile
  update public.employees
  set
    auth_user_id = p_user_id,
    department = coalesce(v_profile.department, department),
    position = coalesce(v_profile.position, position),
    updated_at = now()
  where id = p_employee_id;

  -- if profile still has blanks, hydrate from employee data
  update public.profiles
  set
    full_name = coalesce(full_name, v_employee.full_name, trim(v_employee.first_name || ' ' || v_employee.last_name)),
    email = coalesce(email, v_employee.email),
    department = coalesce(department, v_employee.department),
    position = coalesce(position, v_employee.position),
    updated_at = now()
  where id = p_user_id;

  perform public.write_audit_log(
    'link_auth_user_to_employee',
    'admin_panel',
    'employees',
    p_employee_id::text,
    jsonb_build_object(
      'user_id', p_user_id,
      'employee_id', p_employee_id
    )
  );
end;
$$;

grant execute on function public.admin_set_account_active(uuid, boolean) to authenticated;
grant execute on function public.admin_set_user_role(uuid, text) to authenticated;
grant execute on function public.admin_update_user_assignment(uuid, text, text) to authenticated;
grant execute on function public.admin_link_auth_user_to_employee(uuid, uuid) to authenticated;

-- ---------------------------------------------------------
-- 7. Backfill employees.auth_user_id for existing records
-- Safe strategy: link by matching normalized email
-- Only fills currently-unlinked employees.
-- ---------------------------------------------------------
update public.employees e
set
  auth_user_id = p.id,
  updated_at = now()
from public.profiles p
where e.auth_user_id is null
  and e.email is not null
  and p.email is not null
  and lower(trim(e.email)) = lower(trim(p.email));

-- Optional sync after backfill so department / position are aligned
update public.employees e
set
  department = coalesce(p.department, e.department),
  position = coalesce(p.position, e.position),
  updated_at = now()
from public.profiles p
where e.auth_user_id = p.id;

insert into public.audit_logs (
  actor_user_id,
  actor_role,
  action,
  module_key,
  target_table,
  target_id,
  details,
  action_result
)
values (
  auth.uid(),
  public.current_app_role(),
  'backfill_employee_auth_links',
  'admin_panel',
  'employees',
  null,
  jsonb_build_object(
    'strategy', 'match_by_email',
    'executed_at', now()
  ),
  'success'
);

-- ---------------------------------------------------------
-- 8. RLS: allow admin to read profiles and employees
-- Keeps admin panel queries working for the current admin
-- ---------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.employees enable row level security;

drop policy if exists profiles_select_own_or_admin on public.profiles;
create policy profiles_select_own_or_admin
on public.profiles
for select
to authenticated
using (
  id = auth.uid()
  or public.is_admin_reader()
);

drop policy if exists profiles_update_own_or_super_admin on public.profiles;
create policy profiles_update_own_or_super_admin
on public.profiles
for update
to authenticated
using (
  id = auth.uid()
  or public.is_super_admin()
)
with check (
  id = auth.uid()
  or public.is_super_admin()
);

drop policy if exists employees_select_own_or_admin on public.employees;
create policy employees_select_own_or_admin
on public.employees
for select
to authenticated
using (
  auth_user_id = auth.uid()
  or public.is_admin_reader()
);

drop policy if exists employees_update_super_admin on public.employees;
create policy employees_update_super_admin
on public.employees
for update
to authenticated
using (
  public.is_super_admin()
)
with check (
  public.is_super_admin()
);

commit;
