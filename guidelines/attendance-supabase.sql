-- Attendance backend rollout for the current HRIS schema
-- Prepared on August 8, 2026 for the existing Supabase tables.

begin;

-- 1. Extend the existing attendance_logs table
alter table public.attendance_logs
add column if not exists break_in time without time zone,
add column if not exists break_out time without time zone,
add column if not exists late_minutes integer not null default 0,
add column if not exists undertime_minutes integer not null default 0,
add column if not exists required_hours numeric not null default 8,
add column if not exists remarks text,
add column if not exists is_manual boolean not null default false,
add column if not exists log_source text not null default 'system',
add column if not exists work_schedule_template_id uuid,
add column if not exists adjustment_request_id uuid;

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'attendance_logs_log_source_check'
      and conrelid = 'public.attendance_logs'::regclass
  ) then
    alter table public.attendance_logs
    add constraint attendance_logs_log_source_check
    check (log_source in ('system', 'manual', 'adjustment', 'biometric', 'import'));
  end if;
end $$;

create unique index if not exists attendance_logs_employee_date_uidx
on public.attendance_logs (employee_id, attendance_date);

create index if not exists attendance_logs_attendance_date_idx
on public.attendance_logs (attendance_date desc);

create index if not exists attendance_logs_department_idx
on public.attendance_logs (department);

create index if not exists attendance_logs_status_idx
on public.attendance_logs (status);

-- 2. Work schedule templates
create table if not exists public.work_schedule_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  schedule_type text not null default 'regular',
  start_time time without time zone not null,
  end_time time without time zone not null,
  break_start time without time zone,
  break_end time without time zone,
  grace_minutes integer not null default 0,
  required_hours numeric not null default 8,
  working_days jsonb not null default '["monday","tuesday","wednesday","thursday","friday"]'::jsonb,
  is_active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'work_schedule_templates_schedule_type_check'
      and conrelid = 'public.work_schedule_templates'::regclass
  ) then
    alter table public.work_schedule_templates
    add constraint work_schedule_templates_schedule_type_check
    check (schedule_type in ('regular', 'flexible', 'internship'));
  end if;
end $$;

create table if not exists public.employee_work_schedules (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  work_schedule_template_id uuid not null references public.work_schedule_templates(id) on delete restrict,
  effective_from date not null,
  effective_to date,
  assigned_by uuid references auth.users(id),
  notes text,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

create index if not exists employee_work_schedules_employee_idx
on public.employee_work_schedules (employee_id, effective_from desc);

-- 3. Manual adjustment requests
create table if not exists public.attendance_adjustment_requests (
  id uuid primary key default gen_random_uuid(),
  attendance_log_id uuid references public.attendance_logs(id) on delete set null,
  employee_id uuid not null references public.employees(id) on delete cascade,
  attendance_date date not null,
  requested_time_in time without time zone,
  requested_time_out time without time zone,
  requested_break_in time without time zone,
  requested_break_out time without time zone,
  reason text not null,
  attachment_path text,
  status text not null default 'pending',
  requested_by uuid not null references auth.users(id),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamp with time zone,
  review_notes text,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now()
);

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'attendance_adjustment_requests_status_check'
      and conrelid = 'public.attendance_adjustment_requests'::regclass
  ) then
    alter table public.attendance_adjustment_requests
    add constraint attendance_adjustment_requests_status_check
    check (status in ('pending', 'approved', 'rejected', 'cancelled'));
  end if;
end $$;

create index if not exists attendance_adjustment_requests_employee_idx
on public.attendance_adjustment_requests (employee_id, attendance_date desc);

create index if not exists attendance_adjustment_requests_status_idx
on public.attendance_adjustment_requests (status);

-- 4. Attendance audit log
create table if not exists public.attendance_audit_logs (
  id uuid primary key default gen_random_uuid(),
  attendance_log_id uuid references public.attendance_logs(id) on delete set null,
  adjustment_request_id uuid references public.attendance_adjustment_requests(id) on delete set null,
  employee_id uuid references public.employees(id) on delete set null,
  action text not null,
  changed_by uuid references auth.users(id),
  old_values jsonb not null default '{}'::jsonb,
  new_values jsonb not null default '{}'::jsonb,
  remarks text,
  created_at timestamp with time zone not null default now()
);

create index if not exists attendance_audit_logs_attendance_idx
on public.attendance_audit_logs (attendance_log_id, created_at desc);

-- 5. Foreign keys added after request tables exist
do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'attendance_logs_work_schedule_template_id_fkey'
      and conrelid = 'public.attendance_logs'::regclass
  ) then
    alter table public.attendance_logs
    add constraint attendance_logs_work_schedule_template_id_fkey
    foreign key (work_schedule_template_id) references public.work_schedule_templates(id);
  end if;

  if not exists (
    select 1
    from pg_constraint
    where conname = 'attendance_logs_adjustment_request_id_fkey'
      and conrelid = 'public.attendance_logs'::regclass
  ) then
    alter table public.attendance_logs
    add constraint attendance_logs_adjustment_request_id_fkey
    foreign key (adjustment_request_id) references public.attendance_adjustment_requests(id);
  end if;
end $$;

create index if not exists attendance_logs_schedule_idx
on public.attendance_logs (work_schedule_template_id);

-- 6. Helper functions for RLS
create or replace function public.current_app_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select role from public.profiles where id = auth.uid()),
    'employee'
  );
$$;

create or replace function public.current_employee_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id
  from public.employees
  where auth_user_id = auth.uid()
  limit 1;
$$;

-- 7. RLS
alter table public.attendance_logs enable row level security;
alter table public.work_schedule_templates enable row level security;
alter table public.employee_work_schedules enable row level security;
alter table public.attendance_adjustment_requests enable row level security;
alter table public.attendance_audit_logs enable row level security;

drop policy if exists "attendance_logs_select_self_or_admin" on public.attendance_logs;
create policy "attendance_logs_select_self_or_admin"
on public.attendance_logs
for select
to authenticated
using (
  employee_id = public.current_employee_id()
  or public.current_app_role() in ('super_admin', 'hr_manager', 'department_head')
);

drop policy if exists "attendance_logs_modify_admin_only" on public.attendance_logs;
create policy "attendance_logs_modify_admin_only"
on public.attendance_logs
for all
to authenticated
using (public.current_app_role() in ('super_admin', 'hr_manager'))
with check (public.current_app_role() in ('super_admin', 'hr_manager'));

drop policy if exists "work_schedule_templates_read_authenticated" on public.work_schedule_templates;
create policy "work_schedule_templates_read_authenticated"
on public.work_schedule_templates
for select
to authenticated
using (true);

drop policy if exists "work_schedule_templates_modify_admin_only" on public.work_schedule_templates;
create policy "work_schedule_templates_modify_admin_only"
on public.work_schedule_templates
for all
to authenticated
using (public.current_app_role() in ('super_admin', 'hr_manager'))
with check (public.current_app_role() in ('super_admin', 'hr_manager'));

drop policy if exists "employee_work_schedules_select_self_or_admin" on public.employee_work_schedules;
create policy "employee_work_schedules_select_self_or_admin"
on public.employee_work_schedules
for select
to authenticated
using (
  employee_id = public.current_employee_id()
  or public.current_app_role() in ('super_admin', 'hr_manager', 'department_head')
);

drop policy if exists "employee_work_schedules_modify_admin_only" on public.employee_work_schedules;
create policy "employee_work_schedules_modify_admin_only"
on public.employee_work_schedules
for all
to authenticated
using (public.current_app_role() in ('super_admin', 'hr_manager'))
with check (public.current_app_role() in ('super_admin', 'hr_manager'));

drop policy if exists "attendance_adjustments_select_self_or_admin" on public.attendance_adjustment_requests;
create policy "attendance_adjustments_select_self_or_admin"
on public.attendance_adjustment_requests
for select
to authenticated
using (
  employee_id = public.current_employee_id()
  or public.current_app_role() in ('super_admin', 'hr_manager', 'department_head')
);

drop policy if exists "attendance_adjustments_insert_self" on public.attendance_adjustment_requests;
create policy "attendance_adjustments_insert_self"
on public.attendance_adjustment_requests
for insert
to authenticated
with check (
  employee_id = public.current_employee_id()
  and requested_by = auth.uid()
);

drop policy if exists "attendance_adjustments_update_admin_only" on public.attendance_adjustment_requests;
create policy "attendance_adjustments_update_admin_only"
on public.attendance_adjustment_requests
for update
to authenticated
using (public.current_app_role() in ('super_admin', 'hr_manager'))
with check (public.current_app_role() in ('super_admin', 'hr_manager'));

drop policy if exists "attendance_audit_logs_select_admin_only" on public.attendance_audit_logs;
create policy "attendance_audit_logs_select_admin_only"
on public.attendance_audit_logs
for select
to authenticated
using (public.current_app_role() in ('super_admin', 'hr_manager'));

drop policy if exists "attendance_audit_logs_insert_admin_only" on public.attendance_audit_logs;
create policy "attendance_audit_logs_insert_admin_only"
on public.attendance_audit_logs
for insert
to authenticated
with check (public.current_app_role() in ('super_admin', 'hr_manager'));

-- 8. Reporting views
create or replace view public.attendance_daily_summary as
select
  attendance_date,
  department,
  count(*) as total_records,
  count(*) filter (where status in ('present', 'on_time')) as total_present,
  count(*) filter (where status = 'late') as total_late,
  count(*) filter (where status = 'absent') as total_absent,
  count(*) filter (where status = 'on_leave') as total_on_leave,
  count(*) filter (where status = 'undertime') as total_undertime,
  sum(total_hours) as total_hours,
  sum(overtime_hours) as total_overtime_hours
from public.attendance_logs
group by attendance_date, department;

create or replace view public.attendance_employee_monthly_summary as
select
  employee_id,
  date_trunc('month', attendance_date)::date as month_start,
  count(*) as total_records,
  count(*) filter (where status in ('present', 'on_time')) as total_present,
  count(*) filter (where status = 'late') as total_late,
  count(*) filter (where status = 'absent') as total_absent,
  count(*) filter (where status = 'on_leave') as total_on_leave,
  count(*) filter (where status = 'undertime') as total_undertime,
  sum(total_hours) as total_hours,
  sum(overtime_hours) as total_overtime_hours
from public.attendance_logs
group by employee_id, date_trunc('month', attendance_date);

create or replace view public.attendance_department_monthly_summary as
select
  department,
  date_trunc('month', attendance_date)::date as month_start,
  count(*) as total_records,
  count(*) filter (where status in ('present', 'on_time')) as total_present,
  count(*) filter (where status = 'late') as total_late,
  count(*) filter (where status = 'absent') as total_absent,
  count(*) filter (where status = 'on_leave') as total_on_leave,
  count(*) filter (where status = 'undertime') as total_undertime,
  sum(total_hours) as total_hours,
  sum(overtime_hours) as total_overtime_hours
from public.attendance_logs
group by department, date_trunc('month', attendance_date);

commit;
