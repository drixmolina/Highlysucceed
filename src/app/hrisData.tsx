import { createContext, useContext, useEffect, useMemo, useState } from "react";

import { supabase } from "@/utils/supabase/client";

type AppNotification = {
  id: string;
  title: string;
  message: string;
  time: string;
  read: boolean;
  type: "info" | "warning" | "success" | "error";
};

type EmployeeItem = {
  id: string;
  employeeNumber: string;
  name: string;
  department: string;
  position: string;
  status: string;
  joined: string;
  email: string;
  phone: string;
  avatar: string;
  employmentType: string;
  salary: number | null;
};

type AttendanceItem = {
  id: string;
  date: string;
  employeeId: string;
  employeeNumber: string;
  name: string;
  timeIn: string;
  timeOut: string;
  status: string;
  hours: number;
  overtimeHours: number;
  dept: string;
};

type LeaveItem = {
  id: string;
  leaveNumber: string;
  employeeId: string;
  employee: string;
  dept: string;
  type: string;
  from: string;
  to: string;
  days: number;
  status: string;
  filed: string;
  reason: string;
  attachment: string | null;
};

type LeaveBalanceItem = {
  id: string;
  employeeId: string;
  leaveType: string;
  totalDays: number;
  usedDays: number;
  remainingDays: number;
};

type OnboardingItem = {
  id: string;
  employeeId: string;
  emp: string;
  dept: string;
  joined: string;
  avatar: string;
  progress: number;
  tasks: { id: string; l: string; d: boolean }[];
};

type InventoryItem = {
  id: string;
  inventoryNumber: string;
  name: string;
  category: string;
  qty: number;
  unit: string;
  threshold: number;
  status: string;
  assignedTo: string;
  value: number;
  barcode: string;
};

type ProfileItem = {
  id: string;
  name: string;
  email: string;
  role: string;
  department: string;
  position: string;
  avatar: string;
  isActive: boolean;
};

type SchemaNote = {
  title: string;
  detail: string;
};

type HrisDataValue = {
  loading: boolean;
  employees: EmployeeItem[];
  attendance: AttendanceItem[];
  leaveRequests: LeaveItem[];
  leaveBalances: LeaveBalanceItem[];
  onboarding: OnboardingItem[];
  inventory: InventoryItem[];
  profiles: ProfileItem[];
  notifications: AppNotification[];
  schemaNotes: SchemaNote[];
  markAllNotificationsRead: () => void;
  refresh: () => Promise<void>;
};

const HrisDataContext = createContext<HrisDataValue | null>(null);

const staticSchemaNotes: SchemaNote[] = [
  { title: "Employees", detail: "The current employees schema does not include salary, reporting manager, or profile photo storage, so the UI still shows salary as unavailable and reports-to as not yet modeled." },
  { title: "Notifications", detail: "There is no notifications table yet. The header notifications are derived from live leave, attendance, and inventory records and are not persisted." },
  { title: "Reports", detail: "There are no report/materialized views yet. Dashboard and reports are computed in the frontend from the live operational tables." },
  { title: "Admin", detail: "The current schema does not include audit logs, system settings, 2FA status, or last-active tracking, so those admin sections show schema notes instead of fake data." },
  { title: "Unmodeled Modules", detail: "Suppliers, payroll, QR ID system, and resources are still not represented in the current schema, so those modules remain disconnected from Supabase data." },
];

function getInitials(name: string) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  return initials || "HS";
}

function formatDisplayStatus(value: string | null | undefined) {
  if (!value) return "Unknown";
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatEmploymentType(value: string | null | undefined) {
  if (!value) return "N/A";
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatTime(value: string | null | undefined) {
  if (!value) return "--";
  return value.slice(0, 5);
}

function formatRelativeDate(dateValue: string | null | undefined) {
  if (!dateValue) return "Recently";
  return dateValue;
}

function toEmployeeItem(row: any): EmployeeItem {
  const name = row.full_name || [row.first_name, row.middle_name, row.last_name].filter(Boolean).join(" ").trim();
  return {
    id: row.id,
    employeeNumber: row.employee_number ?? row.id,
    name,
    department: row.department ?? "Unassigned",
    position: row.position ?? "Employee",
    status: formatDisplayStatus(row.status),
    joined: row.hired_at ?? "",
    email: row.email ?? "",
    phone: row.phone ?? "",
    avatar: getInitials(name),
    employmentType: formatEmploymentType(row.employment_type),
    salary: null,
  };
}

function deriveNotifications(leaveRequests: LeaveItem[], attendance: AttendanceItem[], inventory: InventoryItem[]) {
  const latestAttendanceDate = attendance[0]?.date;
  const pendingLeaves = leaveRequests.filter((item) => item.status === "Pending").slice(0, 3);
  const lowStock = inventory.filter((item) => item.status === "Low Stock" || item.status === "Out Of Stock").slice(0, 3);
  const attendanceAlerts = latestAttendanceDate
    ? attendance
      .filter((item) => item.date === latestAttendanceDate && (item.status === "Absent" || item.status === "On Leave"))
      .slice(0, 3)
    : [];

  return [
    ...lowStock.map((item) => ({
      id: `inventory-${item.id}`,
      title: item.status === "Out Of Stock" ? "Out of Stock Alert" : "Low Stock Alert",
      message: `${item.name} is ${item.status.toLowerCase()} (${item.qty} ${item.unit} remaining)`,
      time: formatRelativeDate(item.inventoryNumber),
      read: false,
      type: item.status === "Out Of Stock" ? "error" : "warning",
    })),
    ...pendingLeaves.map((item) => ({
      id: `leave-${item.id}`,
      title: "Leave Request",
      message: `${item.employee} filed a ${item.type} request`,
      time: item.filed,
      read: false,
      type: "info" as const,
    })),
    ...attendanceAlerts.map((item) => ({
      id: `attendance-${item.id}`,
      title: "Attendance Alert",
      message: `${item.name} is marked ${item.status.toLowerCase()} on ${item.date}`,
      time: item.date,
      read: false,
      type: item.status === "Absent" ? "error" as const : "warning" as const,
    })),
  ].slice(0, 8);
}

export function HrisDataProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [employees, setEmployees] = useState<EmployeeItem[]>([]);
  const [attendance, setAttendance] = useState<AttendanceItem[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveItem[]>([]);
  const [leaveBalances, setLeaveBalances] = useState<LeaveBalanceItem[]>([]);
  const [onboarding, setOnboarding] = useState<OnboardingItem[]>([]);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [profiles, setProfiles] = useState<ProfileItem[]>([]);
  const [readNotificationIds, setReadNotificationIds] = useState<string[]>([]);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let active = true;

    async function loadData() {
      setLoading(true);

      const [
        profilesResult,
        employeesResult,
        attendanceResult,
        leaveRequestsResult,
        leaveBalancesResult,
        onboardingResult,
        inventoryResult,
      ] = await Promise.all([
        supabase.from("profiles").select("id, full_name, email, role, department, position, avatar, is_active").order("created_at", { ascending: true }),
        supabase.from("employees").select("id, employee_number, first_name, last_name, middle_name, full_name, email, phone, department, position, employment_type, status, hired_at").order("created_at", { ascending: true }),
        supabase.from("attendance_logs").select("id, employee_id, attendance_date, time_in, time_out, total_hours, overtime_hours, status, department, employees!attendance_logs_employee_id_fkey(employee_number, full_name)").order("attendance_date", { ascending: false }),
        supabase.from("leave_requests").select("id, leave_number, employee_id, leave_type, date_from, date_to, days, status, filed_date, reason, attachment_path, employees!leave_requests_employee_id_fkey(full_name, department)").order("created_at", { ascending: false }),
        supabase.from("leave_balances").select("id, employee_id, leave_type, total_days, used_days, remaining_days"),
        supabase.from("onboarding_records").select("id, employee_id, progress, joined, employees!onboarding_records_employee_id_fkey(full_name, department), onboarding_tasks(id, label, is_done, sort_order)").order("created_at", { ascending: false }),
        supabase.from("inventory_items").select("id, inventory_number, name, category, category_id, asset_type, asset_type_id, qty, unit, threshold_qty, status, assigned_to_employee_id, unit_value, barcode, categories!inventory_items_category_id_fkey(name), asset_types!inventory_items_asset_type_id_fkey(name), employees!inventory_items_assigned_to_employee_id_fkey(full_name)").order("created_at", { ascending: false }),
      ]);

      if (!active) return;

      setProfiles(
        (profilesResult.data ?? []).map((row: any) => ({
          id: row.id,
          name: row.full_name || row.email || "User",
          email: row.email ?? "",
          role: row.role ?? "employee",
          department: row.department ?? "Unassigned",
          position: row.position ?? "Employee",
          avatar: row.avatar || getInitials(row.full_name || row.email || "User"),
          isActive: row.is_active ?? true,
        })),
      );

      const nextEmployees = (employeesResult.data ?? []).map(toEmployeeItem);
      setEmployees(nextEmployees);

      const nextAttendance = (attendanceResult.data ?? []).map((row: any) => ({
        id: row.id,
        date: row.attendance_date,
        employeeId: row.employee_id,
        employeeNumber: row.employees?.employee_number ?? row.employee_id,
        name: row.employees?.full_name ?? "Unknown Employee",
        timeIn: formatTime(row.time_in),
        timeOut: formatTime(row.time_out),
        status: formatDisplayStatus(row.status),
        hours: Number(row.total_hours ?? 0),
        overtimeHours: Number(row.overtime_hours ?? 0),
        dept: row.department ?? "Unassigned",
      }));
      setAttendance(nextAttendance);

      const nextLeaveRequests = (leaveRequestsResult.data ?? []).map((row: any) => ({
        id: row.id,
        leaveNumber: row.leave_number ?? row.id,
        employeeId: row.employee_id,
        employee: row.employees?.full_name ?? "Unknown Employee",
        dept: row.employees?.department ?? "Unassigned",
        type: row.leave_type,
        from: row.date_from,
        to: row.date_to,
        days: Number(row.days ?? 0),
        status: formatDisplayStatus(row.status),
        filed: row.filed_date,
        reason: row.reason ?? "",
        attachment: row.attachment_path ?? null,
      }));
      setLeaveRequests(nextLeaveRequests);

      setLeaveBalances(
        (leaveBalancesResult.data ?? []).map((row: any) => ({
          id: row.id,
          employeeId: row.employee_id,
          leaveType: row.leave_type,
          totalDays: Number(row.total_days ?? 0),
          usedDays: Number(row.used_days ?? 0),
          remainingDays: Number(row.remaining_days ?? 0),
        })),
      );

      setOnboarding(
        (onboardingResult.data ?? []).map((row: any) => {
          const name = row.employees?.full_name ?? "Unknown Employee";
          return {
            id: row.id,
            employeeId: row.employee_id,
            emp: name,
            dept: row.employees?.department ?? "Unassigned",
            joined: row.joined ?? "",
            avatar: getInitials(name),
            progress: Number(row.progress ?? 0),
            tasks: [...(row.onboarding_tasks ?? [])]
              .sort((a: any, b: any) => a.sort_order - b.sort_order)
              .map((task: any) => ({ id: task.id, l: task.label, d: task.is_done })),
          };
        }),
      );

      const nextInventory = (inventoryResult.data ?? []).map((row: any) => ({
        id: row.id,
        inventoryNumber: row.inventory_number ?? row.id,
        name: row.name,
        category: row.category,
        qty: Number(row.qty ?? 0),
        unit: row.unit,
        threshold: Number(row.threshold_qty ?? 0),
        status: formatDisplayStatus(row.status),
        assignedTo: row.employees?.full_name ?? "—",
        value: Number(row.unit_value ?? 0),
        barcode: row.barcode ?? "—",
      }));
      setInventory(nextInventory);

      setLoading(false);
    }

    void loadData();

    return () => {
      active = false;
    };
  }, [reloadKey]);

  const notifications = useMemo(() => {
    const live = deriveNotifications(leaveRequests, attendance, inventory);
    return live.map((item) => ({ ...item, read: readNotificationIds.includes(item.id) }));
  }, [attendance, inventory, leaveRequests, readNotificationIds]);

  const value = useMemo<HrisDataValue>(() => ({
    loading,
    employees,
    attendance,
    leaveRequests,
    leaveBalances,
    onboarding,
    inventory,
    profiles,
    notifications,
    schemaNotes: staticSchemaNotes,
    markAllNotificationsRead: () => setReadNotificationIds(notifications.map((item) => item.id)),
    refresh: async () => {
      setReloadKey((current) => current + 1);
    },
  }), [attendance, employees, inventory, leaveBalances, leaveRequests, loading, notifications, onboarding, profiles]);

  return <HrisDataContext.Provider value={value}>{children}</HrisDataContext.Provider>;
}

export function useHrisData() {
  const value = useContext(HrisDataContext);
  if (!value) {
    throw new Error("useHrisData must be used within HrisDataProvider");
  }
  return value;
}
