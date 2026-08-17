# Supabase Schema Notes For Live HRIS Screens

The current frontend now reads live data from these existing Supabase-backed areas:

- `profiles`
- `employees`
- `attendance_logs`
- `leave_requests`
- `leave_balances`
- `onboarding_records`
- `onboarding_tasks`
- `inventory_items`

The following items are still missing or incomplete in the current schema and should be added before those UI areas are considered production-ready:

- `employees` does not currently store salary, manager hierarchy, or a persistent profile image path.
- There is no `notifications` table, so header alerts are derived in the frontend from attendance, leave, and inventory states.
- There are no reporting views or materialized views, so dashboard and report totals are computed client-side.
- There is no `audit_logs` table for admin activity history.
- There is no `system_settings` table for organization-wide HRIS configuration.
- There is no finalized schema yet for `suppliers`, `payroll`, `qr id system`, or `resources`, so those modules should stay disabled or note-backed until their backend model is approved.

Recommended next schema updates:

- Add `manager_employee_id`, `salary_amount`, `salary_grade`, and `avatar_url` to `employees` if those fields remain required by the product.
- Create a persisted `notifications` table if read/unread state must survive refreshes and work across devices.
- Create reporting SQL views for headcount by department, attendance summaries, leave usage, onboarding progress, and inventory stock health.
- Add admin governance tables such as `audit_logs` and `system_settings`.
