import { useState, useEffect, createContext, useContext, useCallback, useMemo } from "react";
import type { User as SupabaseAuthUser } from "@supabase/supabase-js";
import {
  LayoutDashboard, Users, Clock, Calendar, Package2, Truck,
  FileText, Settings, Bell, Search, Sun, Moon, Menu, X,
  ChevronDown, ChevronRight, LogOut, UserCircle, Shield,
  TrendingUp, AlertTriangle, CheckCircle, ClipboardList,
  BarChart3, Download, Plus, Edit2, Trash2, Eye, Filter,
  ChevronLeft, Building2, QrCode, BookOpen, UserPlus,
  ArrowUp, ArrowDown, RefreshCw, Star, Mail, Phone,
  Hash, Activity, Globe, Layers, MoreVertical, Check,
  ShoppingCart, DollarSign, Printer, Upload, FileCheck,
  BriefcaseIcon, AlertCircle, ChevronUp, ChevronsLeft,
  ChevronsRight, Lock, Unlock, Send, PieChart as PieIcon,
  LineChart, List, Grid, Copy, ExternalLink, Info
} from "lucide-react";
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  Legend, LineChart as ReLineChart, Line, RadialBarChart, RadialBar
} from "recharts";

import AdminPanelPage from "@/app/components/AdminPanelPage";
import { ACCESS_REFRESH_EVENT } from "@/app/authAccess";
import { HrisDataProvider, useHrisData } from "@/app/hrisData";
import { supabase } from "@/utils/supabase/client";

// ─── Types ────────────────────────────────────────────────────────────────────
type Role = "super_admin" | "hr_manager" | "department_head" | "employee";
type Module =
  | "dashboard" | "employees" | "attendance" | "leave" | "inventory"
  | "suppliers" | "reports" | "admin" | "onboarding" | "resources"
  | "qr" | "payroll";

interface User {
  id: string; name: string; email: string; role: Role;
  department: string; position: string; avatar: string;
}
interface ProfileAuthRow {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string;
  department: string | null;
  position: string | null;
  avatar: string | null;
  is_active: boolean;
}
interface RolePermissionAccessRow {
  module_key: string;
  can_view: boolean;
}
interface AuthCredentials {
  email: string;
  password: string;
}
interface RegisterPayload {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
}
interface AuthContextValue {
  user: User | null;
  allowedModules: Module[];
  authReady: boolean;
  refreshAccess: () => Promise<void>;
  login: (credentials: AuthCredentials) => Promise<string | null>;
  register: (payload: RegisterPayload) => Promise<{ error: string | null; needsEmailConfirmation: boolean }>;
  logout: () => Promise<void>;
}
interface Notification {
  id: string; title: string; message: string; time: string;
  read: boolean; type: "info" | "warning" | "success" | "error";
}

// ─── Contexts ─────────────────────────────────────────────────────────────────
const ThemeCtx = createContext<{ dark: boolean; toggle: () => void }>({ dark: false, toggle: () => { } });
const AuthCtx = createContext<AuthContextValue>({
  user: null,
  allowedModules: [],
  authReady: false,
  refreshAccess: async () => { },
  login: async () => "Authentication is still loading.",
  register: async () => ({ error: "Authentication is still loading.", needsEmailConfirmation: false }),
  logout: async () => { }
});
const useTheme = () => useContext(ThemeCtx);
const useAuth = () => useContext(AuthCtx);

// ─── Static Data ──────────────────────────────────────────────────────────────
const APP_ROLES: Role[] = ["super_admin", "hr_manager", "department_head", "employee"];

function isRole(value: unknown): value is Role {
  return typeof value === "string" && APP_ROLES.includes(value as Role);
}

function getInitials(name: string) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(part => part[0]?.toUpperCase() ?? "")
    .join("");

  return initials || "HS";
}

function formatHoursMinutes(totalHours: number) {
  const safeHours = Number.isFinite(totalHours) ? Math.max(totalHours, 0) : 0;
  const totalMinutes = Math.round(safeHours * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes.toString().padStart(2, "0")}m`;
}

function minutesFromTime(value: string | null | undefined) {
  if (!value) return null;
  const [hours, minutes, seconds] = value.split(":").map(Number);
  if ([hours, minutes].some((part) => Number.isNaN(part))) return null;
  return (hours * 60) + minutes + ((seconds ?? 0) / 60);
}

function decimalHoursBetween(start: string | null | undefined, end: string | null | undefined, breakOut?: string | null, breakIn?: string | null) {
  const startMinutes = minutesFromTime(start);
  const endMinutes = minutesFromTime(end);
  if (startMinutes === null || endMinutes === null || endMinutes <= startMinutes) return 0;
  const rawMinutes = endMinutes - startMinutes;
  const breakOutMinutes = minutesFromTime(breakOut);
  const breakInMinutes = minutesFromTime(breakIn);
  const breakMinutes = breakOutMinutes !== null && breakInMinutes !== null && breakInMinutes > breakOutMinutes
    ? breakInMinutes - breakOutMinutes
    : 0;
  return Math.max((rawMinutes - breakMinutes) / 60, 0);
}

function statusVariant(status: string) {
  if (status === "On Time" || status === "Present") return "success" as const;
  if (status === "Late" || status === "Undertime") return "warning" as const;
  if (status === "Absent") return "error" as const;
  if (status === "On Leave" || status === "Overtime") return "info" as const;
  return "muted" as const;
}

function todayIsoDate() {
  const now = new Date();
  const year = now.getFullYear();
  const month = `${now.getMonth() + 1}`.padStart(2, "0");
  const day = `${now.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function currentTimeValue() {
  const now = new Date();
  const hours = `${now.getHours()}`.padStart(2, "0");
  const minutes = `${now.getMinutes()}`.padStart(2, "0");
  const seconds = `${now.getSeconds()}`.padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

function moduleToPermissionKey(module: Module) {
  if (module === "admin") return "admin_panel";
  return module;
}

function permissionKeyToModules(moduleKey: string): Module[] {
  if (moduleKey === "admin_panel") return ["admin"];
  if (moduleKey === "employees" || moduleKey === "attendance" || moduleKey === "leave" || moduleKey === "inventory" || moduleKey === "suppliers" || moduleKey === "reports" || moduleKey === "onboarding" || moduleKey === "resources" || moduleKey === "qr" || moduleKey === "payroll") {
    return [moduleKey];
  }
  return [];
}

function buildAllowedModules(role: Role, permissions: RolePermissionAccessRow[]) {
  const allowed = new Set<Module>(["dashboard"]);
  permissions
    .filter((permission) => permission.can_view)
    .flatMap((permission) => permissionKeyToModules(permission.module_key))
    .forEach((module) => allowed.add(module));

  if (role === "super_admin") {
    NAV.forEach((item) => allowed.add(item.mod));
  }

  return Array.from(allowed);
}

function mapAuthUser(authUser: SupabaseAuthUser, profile: ProfileAuthRow | null): User {
  const metadata = authUser.user_metadata ?? {};
  const fallbackName = authUser.email?.split("@")[0]?.replace(/[._-]+/g, " ") ?? "HRIS User";
  const firstName = typeof metadata.first_name === "string" ? metadata.first_name.trim() : "";
  const lastName = typeof metadata.last_name === "string" ? metadata.last_name.trim() : "";
  const derivedFullName = [firstName, lastName].filter(Boolean).join(" ").trim();
  const name = profile?.full_name?.trim()
    || derivedFullName
    || (typeof metadata.full_name === "string" && metadata.full_name.trim()
      ? metadata.full_name.trim()
      : typeof metadata.name === "string" && metadata.name.trim()
        ? metadata.name.trim()
        : fallbackName);
  const role = isRole(profile?.role) ? profile.role : isRole(metadata.role) ? metadata.role : "employee";
  const department = profile?.department?.trim()
    || (typeof metadata.department === "string" && metadata.department.trim()
      ? metadata.department.trim()
      : "Unassigned");
  const position = profile?.position?.trim()
    || (typeof metadata.position === "string" && metadata.position.trim()
      ? metadata.position.trim()
      : "Employee");

  return {
    id: authUser.id,
    name,
    email: profile?.email ?? authUser.email ?? "",
    role,
    department,
    position,
    avatar: profile?.avatar?.trim() || getInitials(name),
  };
}

const EMPLOYEES = [
  { id: "E001", name: "Richard Santos", dept: "Executive", position: "CEO", status: "Active", joined: "2018-03-15", email: "r.santos@highlysucceed.com", phone: "+63 912 345 6789", avatar: "RS", salary: 180000, type: "Regular" },
  { id: "E002", name: "Maria Reyes", dept: "Human Resources", position: "HR Manager", status: "Active", joined: "2019-06-01", email: "m.reyes@highlysucceed.com", phone: "+63 917 234 5678", avatar: "MR", salary: 95000, type: "Regular" },
  { id: "E003", name: "Jose Cruz", dept: "Operations", position: "Dept. Head", status: "Active", joined: "2020-01-10", email: "j.cruz@highlysucceed.com", phone: "+63 918 345 6789", avatar: "JC", salary: 85000, type: "Regular" },
  { id: "E004", name: "Ana Garcia", dept: "Marketing", position: "Marketing Specialist", status: "Active", joined: "2021-04-20", email: "a.garcia@highlysucceed.com", phone: "+63 919 456 7890", avatar: "AG", salary: 65000, type: "Regular" },
  { id: "E005", name: "Pedro Lim", dept: "Finance", position: "Finance Officer", status: "Active", joined: "2021-07-15", email: "p.lim@highlysucceed.com", phone: "+63 920 567 8901", avatar: "PL", salary: 72000, type: "Regular" },
  { id: "E006", name: "Rosa Mendoza", dept: "IT", position: "Sr. Developer", status: "Active", joined: "2022-02-01", email: "r.mendoza@highlysucceed.com", phone: "+63 921 678 9012", avatar: "RM", salary: 90000, type: "Regular" },
  { id: "E007", name: "Carlos Tan", dept: "Sales", position: "Sales Manager", status: "On Leave", joined: "2020-09-10", email: "c.tan@highlysucceed.com", phone: "+63 922 789 0123", avatar: "CT", salary: 80000, type: "Regular" },
  { id: "E008", name: "Lena Santos", dept: "Customer Service", position: "CS Lead", status: "Active", joined: "2023-01-05", email: "l.santos@highlysucceed.com", phone: "+63 923 890 1234", avatar: "LS", salary: 58000, type: "Regular" },
  { id: "E009", name: "Marco Villanueva", dept: "IT", position: "Junior Developer", status: "Active", joined: "2023-08-01", email: "m.villanueva@highlysucceed.com", phone: "+63 924 901 2345", avatar: "MV", salary: 50000, type: "Probationary" },
  { id: "E010", name: "Diana Flores", dept: "Marketing", position: "Content Writer", status: "Active", joined: "2024-01-10", email: "d.flores@highlysucceed.com", phone: "+63 925 012 3456", avatar: "DF", salary: 45000, type: "Probationary" },
  { id: "E011", name: "Jerome Bautista", dept: "Sales", position: "Sales Rep", status: "Resigned", joined: "2022-06-15", email: "j.bautista@highlysucceed.com", phone: "+63 926 123 4567", avatar: "JB", salary: 55000, type: "Regular" },
  { id: "E012", name: "Carla Navarro", dept: "Finance", position: "Accountant", status: "Active", joined: "2023-03-20", email: "c.navarro@highlysucceed.com", phone: "+63 927 234 5678", avatar: "CN", salary: 68000, type: "Regular" },
];

/* const ATTENDANCE_LOG = [
  { date: "2025-06-17", empId: "E001", name: "Richard Santos", timeIn: "08:01", timeOut: "17:05", status: "On Time", hours: "9h 04m", ot: "0h", dept: "Executive" },
  { date: "2025-06-17", empId: "E002", name: "Maria Reyes", timeIn: "07:58", timeOut: "17:00", status: "On Time", hours: "9h 02m", ot: "0h", dept: "HR" },
  { date: "2025-06-17", empId: "E003", name: "Jose Cruz", timeIn: "08:22", timeOut: "17:00", status: "Late", hours: "8h 38m", ot: "0h", dept: "Operations" },
  { date: "2025-06-17", empId: "E004", name: "Ana Garcia", timeIn: "08:00", timeOut: "19:00", status: "On Time", hours: "11h 00m", ot: "2h", dept: "Marketing" },
  { date: "2025-06-17", empId: "E005", name: "Pedro Lim", timeIn: "—", timeOut: "—", status: "Absent", hours: "0h", ot: "0h", dept: "Finance" },
  { date: "2025-06-17", empId: "E006", name: "Rosa Mendoza", timeIn: "08:05", timeOut: "17:00", status: "On Time", hours: "8h 55m", ot: "0h", dept: "IT" },
  { date: "2025-06-17", empId: "E007", name: "Carlos Tan", timeIn: "—", timeOut: "—", status: "On Leave", hours: "0h", ot: "0h", dept: "Sales" },
  { date: "2025-06-17", empId: "E008", name: "Lena Santos", timeIn: "08:10", timeOut: "17:00", status: "On Time", hours: "8h 50m", ot: "0h", dept: "CS" },
  { date: "2025-06-16", empId: "E001", name: "Richard Santos", timeIn: "08:00", timeOut: "17:00", status: "On Time", hours: "9h 00m", ot: "0h", dept: "Executive" },
  { date: "2025-06-16", empId: "E002", name: "Maria Reyes", timeIn: "08:05", timeOut: "17:30", status: "On Time", hours: "9h 25m", ot: "0h", dept: "HR" },
]; */

const LEAVE_REQUESTS = [
  { id: "LV001", employee: "Ana Garcia", dept: "Marketing", type: "Sick Leave", from: "2025-06-20", to: "2025-06-21", days: 2, status: "Pending", filed: "2025-06-16", reason: "Medical check-up and rest", attachment: "medical_cert.pdf" },
  { id: "LV002", employee: "Carlos Tan", dept: "Sales", type: "Vacation Leave", from: "2025-06-17", to: "2025-06-24", days: 6, status: "Approved", filed: "2025-06-10", reason: "Family vacation", attachment: null },
  { id: "LV003", employee: "Lena Santos", dept: "Customer Service", type: "Emergency Leave", from: "2025-06-18", to: "2025-06-18", days: 1, status: "Pending", filed: "2025-06-17", reason: "Family emergency", attachment: null },
  { id: "LV004", employee: "Pedro Lim", dept: "Finance", type: "Sick Leave", from: "2025-06-17", to: "2025-06-17", days: 1, status: "Approved", filed: "2025-06-16", reason: "Fever and flu", attachment: "medical_cert2.pdf" },
  { id: "LV005", employee: "Rosa Mendoza", dept: "IT", type: "Vacation Leave", from: "2025-06-25", to: "2025-06-27", days: 3, status: "Rejected", filed: "2025-06-14", reason: "Personal travel", attachment: null },
  { id: "LV006", employee: "Marco Villanueva", dept: "IT", type: "Sick Leave", from: "2025-06-19", to: "2025-06-19", days: 1, status: "Pending", filed: "2025-06-18", reason: "Cold and cough", attachment: "cert.jpg" },
];

const INVENTORY = [
  { id: "INV001", name: "Dell Laptop 15\"", category: "Electronics", qty: 24, unit: "pcs", threshold: 5, status: "In Stock", assignedTo: "Rosa Mendoza", value: 75000, barcode: "DEL-LT-001" },
  { id: "INV002", name: "Ergonomic Office Chair", category: "Furniture", qty: 3, unit: "pcs", threshold: 5, status: "Low Stock", assignedTo: "—", value: 8500, barcode: "FUR-CH-002" },
  { id: "INV003", name: "A4 Bond Paper (500s)", category: "Supplies", qty: 2, unit: "ream", threshold: 10, status: "Low Stock", assignedTo: "—", value: 280, barcode: "SUP-PP-003" },
  { id: "INV004", name: "HP LaserJet Pro Printer", category: "Electronics", qty: 8, unit: "pcs", threshold: 2, status: "In Stock", assignedTo: "—", value: 22000, barcode: "HP-LJ-004" },
  { id: "INV005", name: "Electric Standing Desk", category: "Furniture", qty: 12, unit: "pcs", threshold: 3, status: "In Stock", assignedTo: "—", value: 18500, barcode: "FUR-SD-005" },
  { id: "INV006", name: "Whiteboard Marker Set", category: "Supplies", qty: 0, unit: "box", threshold: 5, status: "Out of Stock", assignedTo: "—", value: 450, barcode: "SUP-WM-006" },
  { id: "INV007", name: "iPhone 15 Pro", category: "Electronics", qty: 6, unit: "pcs", threshold: 2, status: "In Stock", assignedTo: "Jose Cruz", value: 68000, barcode: "APL-IP-007" },
  { id: "INV008", name: "Epson Projector EB-X51", category: "Electronics", qty: 4, unit: "pcs", threshold: 1, status: "In Stock", assignedTo: "—", value: 35000, barcode: "EPS-PJ-008" },
  { id: "INV009", name: "Toner Cartridge HP 85A", category: "Supplies", qty: 7, unit: "pcs", threshold: 3, status: "In Stock", assignedTo: "—", value: 3200, barcode: "SUP-TC-009" },
  { id: "INV010", name: "External Hard Drive 2TB", category: "Electronics", qty: 15, unit: "pcs", threshold: 4, status: "In Stock", assignedTo: "—", value: 5500, barcode: "EXT-HD-010" },
];

const SUPPLIERS = [
  { id: "SP001", name: "TechZone Solutions Inc.", contact: "Mark Villanueva", phone: "+63 2 8123 4567", email: "orders@techzone.ph", category: "Electronics", status: "Active", lastOrder: "2025-06-10", totalOrders: 24, totalValue: 1850000 },
  { id: "SP002", name: "Office Plus Corp.", contact: "Claire Buenaventura", phone: "+63 2 8234 5678", email: "sales@officeplus.ph", category: "Supplies", status: "Active", lastOrder: "2025-06-05", totalOrders: 38, totalValue: 420000 },
  { id: "SP003", name: "FurniCraft Philippines", contact: "Ramon Dela Cruz", phone: "+63 2 8345 6789", email: "info@furnicraft.ph", category: "Furniture", status: "Active", lastOrder: "2025-05-20", totalOrders: 15, totalValue: 780000 },
  { id: "SP004", name: "DataLink Systems", contact: "Jenny Tan", phone: "+63 2 8456 7890", email: "support@datalink.ph", category: "IT Services", status: "Inactive", lastOrder: "2025-03-15", totalOrders: 8, totalValue: 250000 },
];

const PURCHASE_ORDERS = [
  { id: "PO-2025-001", supplier: "TechZone Solutions Inc.", items: "Dell Laptop x5, Mouse x10", amount: 380000, status: "Delivered", date: "2025-06-01", dueDate: "2025-06-15", approvedBy: "Richard Santos" },
  { id: "PO-2025-002", supplier: "Office Plus Corp.", items: "Bond Paper x50 reams, Markers x20", amount: 18500, status: "Pending", date: "2025-06-10", dueDate: "2025-06-20", approvedBy: "Maria Reyes" },
  { id: "PO-2025-003", supplier: "FurniCraft Philippines", items: "Standing Desk x3", amount: 55500, status: "Approved", date: "2025-06-12", dueDate: "2025-06-25", approvedBy: "Richard Santos" },
  { id: "PO-2025-004", supplier: "TechZone Solutions Inc.", items: "iPhone 15 Pro x2, Projector x1", amount: 171000, status: "In Transit", date: "2025-06-14", dueDate: "2025-06-22", approvedBy: "Richard Santos" },
];

const AUDIT_LOGS = [
  { id: 1, user: "Richard Santos", action: "Login", module: "Auth", time: "2025-06-17 08:01:23", ip: "192.168.1.100", result: "Success" },
  { id: 2, user: "Maria Reyes", action: "Added Employee: Marco Villanueva", module: "Employees", time: "2025-06-17 09:15:44", ip: "192.168.1.101", result: "Success" },
  { id: 3, user: "Jose Cruz", action: "Approved Leave LV002", module: "Leave", time: "2025-06-17 09:32:11", ip: "192.168.1.102", result: "Success" },
  { id: 4, user: "Ana Garcia", action: "Filed Leave Request LV001", module: "Leave", time: "2025-06-17 10:05:55", ip: "192.168.1.103", result: "Success" },
  { id: 5, user: "Unknown", action: "Failed Login Attempt", module: "Auth", time: "2025-06-17 11:22:33", ip: "203.0.113.45", result: "Failed" },
  { id: 6, user: "Maria Reyes", action: "Updated Inventory INV003", module: "Inventory", time: "2025-06-17 13:44:02", ip: "192.168.1.101", result: "Success" },
  { id: 7, user: "Richard Santos", action: "Approved PO-2025-003", module: "Suppliers", time: "2025-06-17 14:10:00", ip: "192.168.1.100", result: "Success" },
  { id: 8, user: "Rosa Mendoza", action: "Exported Attendance Report", module: "Reports", time: "2025-06-17 15:30:45", ip: "192.168.1.106", result: "Success" },
];

const NOTIFICATIONS_DATA: Notification[] = [
  { id: "N1", title: "Low Stock Alert", message: "Ergonomic Office Chair is running low (3 remaining)", time: "5 min ago", read: false, type: "warning" },
  { id: "N2", title: "Leave Request", message: "Ana Garcia filed a Sick Leave request for Jun 20–21", time: "1 hr ago", read: false, type: "info" },
  { id: "N3", title: "New Employee", message: "Marco Villanueva onboarding checklist completed", time: "2 hrs ago", read: true, type: "success" },
  { id: "N4", title: "Attendance Alert", message: "Pedro Lim is absent today without prior notification", time: "3 hrs ago", read: true, type: "error" },
  { id: "N5", title: "Leave Approved", message: "Carlos Tan vacation leave LV002 has been approved", time: "Yesterday", read: true, type: "success" },
  { id: "N6", title: "PO Delivered", message: "Purchase Order PO-2025-001 from TechZone has been delivered", time: "Yesterday", read: true, type: "success" },
];

// Chart data
const ATT_CHART = [
  { month: "Jan", present: 185, absent: 12, late: 8 },
  { month: "Feb", present: 178, absent: 15, late: 10 },
  { month: "Mar", present: 192, absent: 8, late: 6 },
  { month: "Apr", present: 188, absent: 10, late: 9 },
  { month: "May", present: 195, absent: 5, late: 7 },
  { month: "Jun", present: 180, absent: 9, late: 11 },
];
const LEAVE_CHART = [
  { name: "Vacation", value: 35, color: "#1F3C88" },
  { name: "Sick", value: 28, color: "#FDB913" },
  { name: "Emergency", value: 12, color: "#E53E3E" },
  { name: "Others", value: 10, color: "#38A169" },
];
const HEADCOUNT = [
  { dept: "Exec", n: 2 }, { dept: "HR", n: 8 }, { dept: "Ops", n: 25 },
  { dept: "IT", n: 18 }, { dept: "Sales", n: 22 }, { dept: "Finance", n: 12 },
  { dept: "Mktg", n: 15 }, { dept: "CS", n: 20 },
];
const REVENUE_TREND = [
  { month: "Jan", payroll: 8200000 }, { month: "Feb", payroll: 8350000 },
  { month: "Mar", payroll: 8100000 }, { month: "Apr", payroll: 8450000 },
  { month: "May", payroll: 8600000 }, { month: "Jun", payroll: 8400000 },
];

const NAV = [
  { icon: LayoutDashboard, label: "Dashboard", mod: "dashboard" as Module, roles: ["super_admin", "hr_manager", "department_head", "employee"] as Role[], badge: null },
  { icon: Users, label: "Employees", mod: "employees" as Module, roles: ["super_admin", "hr_manager", "department_head"] as Role[], badge: null },
  { icon: QrCode, label: "QR ID System", mod: "qr" as Module, roles: ["super_admin", "hr_manager"] as Role[], badge: null },
  { icon: Clock, label: "Attendance", mod: "attendance" as Module, roles: ["super_admin", "hr_manager", "department_head", "employee"] as Role[], badge: null },
  { icon: Calendar, label: "Leave Management", mod: "leave" as Module, roles: ["super_admin", "hr_manager", "department_head", "employee"] as Role[], badge: "3" },
  { icon: ClipboardList, label: "Onboarding", mod: "onboarding" as Module, roles: ["super_admin", "hr_manager"] as Role[], badge: null },
  { icon: Package2, label: "Inventory", mod: "inventory" as Module, roles: ["super_admin", "hr_manager", "department_head"] as Role[], badge: null },
  { icon: Truck, label: "Suppliers", mod: "suppliers" as Module, roles: ["super_admin", "hr_manager"] as Role[], badge: null },
  { icon: DollarSign, label: "Payroll", mod: "payroll" as Module, roles: ["super_admin", "hr_manager"] as Role[], badge: null },
  { icon: BookOpen, label: "Resources", mod: "resources" as Module, roles: ["super_admin", "hr_manager", "department_head", "employee"] as Role[], badge: null },
  { icon: BarChart3, label: "Reports", mod: "reports" as Module, roles: ["super_admin", "hr_manager"] as Role[], badge: null },
  { icon: Shield, label: "Admin Panel", mod: "admin" as Module, roles: ["super_admin"] as Role[], badge: null },
];

const MOD_TITLE: Record<Module, string> = {
  dashboard: "Dashboard", employees: "Employee Management", qr: "QR ID System",
  attendance: "Attendance & Timekeeping", leave: "Leave Management",
  onboarding: "Onboarding", inventory: "Inventory Management",
  suppliers: "Supplier Management", payroll: "Payroll Management",
  resources: "Company Resources", reports: "Reports & Analytics", admin: "Admin Panel",
};

// ─── Utility Components ───────────────────────────────────────────────────────
const fmt = (n: number) => "₱" + n.toLocaleString();

function Avt({ ini, size = "md" }: { ini: string; size?: "xs" | "sm" | "md" | "lg" }) {
  const sz = { xs: "w-6 h-6 text-[9px]", sm: "w-8 h-8 text-xs", md: "w-10 h-10 text-sm", lg: "w-14 h-14 text-lg" };
  const bg = ["bg-blue-600", "bg-violet-600", "bg-emerald-600", "bg-orange-500", "bg-rose-500", "bg-cyan-600", "bg-amber-600", "bg-teal-600"];
  return (
    <div className={`${sz[size]} ${bg[ini.charCodeAt(0) % bg.length]} rounded-full flex items-center justify-center text-white font-bold font-['Outfit'] flex-shrink-0`}>
      {ini.slice(0, 2)}
    </div>
  );
}

function Bdg({ children, v = "default" }: { children: React.ReactNode; v?: "default" | "success" | "warning" | "error" | "info" | "muted" | "purple" }) {
  const cls = {
    default: "bg-blue-100 text-blue-700 dark:bg-blue-900/25 dark:text-blue-300",
    success: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/25 dark:text-emerald-400",
    warning: "bg-amber-100 text-amber-700 dark:bg-amber-900/25 dark:text-amber-400",
    error: "bg-red-100 text-red-700 dark:bg-red-900/25 dark:text-red-400",
    info: "bg-sky-100 text-sky-700 dark:bg-sky-900/25 dark:text-sky-400",
    muted: "bg-muted text-muted-foreground",
    purple: "bg-purple-100 text-purple-700 dark:bg-purple-900/25 dark:text-purple-400",
  };
  return <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold font-['JetBrains_Mono'] tracking-wide ${cls[v]}`}>{children}</span>;
}

function Crd({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`bg-card rounded-xl border border-border shadow-sm ${className}`}>{children}</div>;
}

function StatCrd({ icon: Icon, label, value, sub, color, trend }: { icon: any; label: string; value: string; sub?: string; color: string; trend?: { val: string; up: boolean } }) {
  return (
    <Crd className="p-5 hover:shadow-md transition-all">
      <div className="flex items-start justify-between mb-3">
        <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${color}`}>
          <Icon size={18} className="text-white" />
        </div>
        {trend && (
          <span className={`flex items-center gap-0.5 text-xs font-semibold ${trend.up ? "text-emerald-600" : "text-red-500"}`}>
            {trend.up ? <ArrowUp size={11} /> : <ArrowDown size={11} />}{trend.val}
          </span>
        )}
      </div>
      <p className="text-2xl font-black font-['Outfit'] text-foreground leading-tight">{value}</p>
      <p className="text-xs font-medium text-muted-foreground mt-0.5">{label}</p>
      {sub && <p className="text-[10px] text-muted-foreground/70 mt-0.5">{sub}</p>}
    </Crd>
  );
}

function Pager({ page, total, perPage, onPage }: { page: number; total: number; perPage: number; onPage: (p: number) => void }) {
  const pages = Math.ceil(total / perPage);
  if (pages <= 1) return null;
  return (
    <div className="flex items-center justify-between px-4 py-3 border-t border-border bg-muted/20">
      <p className="text-xs text-muted-foreground">Showing {(page - 1) * perPage + 1}–{Math.min(page * perPage, total)} of {total}</p>
      <div className="flex items-center gap-1">
        <button onClick={() => onPage(1)} disabled={page === 1} className="w-7 h-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30 transition-colors"><ChevronsLeft size={13} /></button>
        <button onClick={() => onPage(page - 1)} disabled={page === 1} className="w-7 h-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30 transition-colors"><ChevronLeft size={13} /></button>
        {Array.from({ length: Math.min(5, pages) }, (_, i) => {
          const p = Math.max(1, Math.min(pages - 4, page - 2)) + i;
          return p <= pages && (
            <button key={p} onClick={() => onPage(p)} className={`w-7 h-7 flex items-center justify-center rounded text-xs font-medium transition-colors ${p === page ? "bg-[#1F3C88] text-white" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}>{p}</button>
          );
        })}
        <button onClick={() => onPage(page + 1)} disabled={page === pages} className="w-7 h-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30 transition-colors"><ChevronRight size={13} /></button>
        <button onClick={() => onPage(pages)} disabled={page === pages} className="w-7 h-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-30 transition-colors"><ChevronsRight size={13} /></button>
      </div>
    </div>
  );
}

function Modal({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, []);
  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-card rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="bg-gradient-to-r from-[#1F3C88] to-[#162d6b] p-5 flex items-center justify-between flex-shrink-0">
          <div><h3 className="text-white font-bold text-base font-['Outfit']">{title}</h3>{subtitle && <p className="text-white/60 text-xs mt-0.5">{subtitle}</p>}</div>
          <button onClick={onClose} className="text-white/50 hover:text-white transition-colors p-1 rounded"><X size={18} /></button>
        </div>
        <div className="overflow-y-auto flex-1">{children}</div>
      </div>
    </div>
  );
}

// ─── Logo ─────────────────────────────────────────────────────────────────────
function Logo({ collapsed }: { collapsed: boolean }) {
  return (
    <div className={`flex items-center gap-2.5 ${collapsed ? "justify-center" : ""}`}>
      <div className="w-9 h-9 rounded-xl bg-[#FDB913] flex items-center justify-center flex-shrink-0 shadow-lg">
        <span className="text-[#1F3C88] font-black text-base font-['Outfit'] leading-none select-none">HS</span>
      </div>
      {!collapsed && (
        <div className="min-w-0">
          <p className="text-white font-bold text-sm font-['Outfit'] leading-tight truncate">Highly Succeed</p>
          <p className="text-[#FDB913]/60 text-[9px] font-medium uppercase tracking-wider">Enterprise System</p>
        </div>
      )}
    </div>
  );
}

// ─── Sidebar ──────────────────────────────────────────────────────────────────
function Sidebar({ active, onGo, collapsed, onToggle }: { active: Module; onGo: (m: Module) => void; collapsed: boolean; onToggle: () => void }) {
  const { user, logout, allowedModules } = useAuth();
  if (!user) return null;
  const items = NAV.filter(i => allowedModules.includes(i.mod));
  return (
    <aside className={`flex flex-col bg-sidebar border-r border-sidebar-border transition-all duration-300 ease-in-out ${collapsed ? "w-[60px]" : "w-[230px]"} min-h-screen flex-shrink-0 select-none`}>
      <div className="flex items-center justify-between px-3 py-4 border-b border-sidebar-border">
        <Logo collapsed={collapsed} />
        <button onClick={onToggle} className={`text-white/40 hover:text-white transition-colors p-1 rounded ${collapsed ? "ml-0" : "ml-auto"} flex-shrink-0`}>
          {collapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
        </button>
      </div>
      <nav className="flex-1 py-3 overflow-y-auto overflow-x-hidden">
        <div className="px-2 space-y-0.5">
          {items.map(item => {
            const on = active === item.mod;
            return (
              <button key={item.mod} onClick={() => onGo(item.mod)} title={collapsed ? item.label : ""} className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-all duration-150 relative overflow-hidden group
                ${on ? "bg-sidebar-accent text-sidebar-accent-foreground" : "text-white/65 hover:text-white hover:bg-white/[0.06]"}`}>
                <item.icon size={17} className={`flex-shrink-0 transition-colors ${on ? "text-[#FDB913]" : "group-hover:text-white/90"}`} />
                {!collapsed && <span className="truncate font-['Inter'] text-[13px]">{item.label}</span>}
                {!collapsed && item.badge && (
                  <span className="ml-auto bg-[#FDB913] text-[#1F3C88] text-[9px] font-black rounded-full min-w-[16px] h-4 flex items-center justify-center px-1">{item.badge}</span>
                )}
                {on && <div className="absolute right-0 top-1/2 -translate-y-1/2 w-0.5 h-4 bg-[#FDB913] rounded-l" />}
              </button>
            );
          })}
        </div>
      </nav>
      <div className="p-3 border-t border-sidebar-border">
        <div className={`flex items-center gap-2.5 ${collapsed ? "justify-center" : ""}`}>
          <Avt ini={user.avatar} size="sm" />
          {!collapsed && (
            <>
              <div className="flex-1 min-w-0">
                <p className="text-white text-xs font-semibold truncate font-['Inter']">{user.name}</p>
                <p className="text-white/40 text-[10px] truncate capitalize">{user.role.replace(/_/g, " ")}</p>
              </div>
              <button onClick={logout} className="text-white/30 hover:text-red-400 transition-colors p-1" title="Logout"><LogOut size={14} /></button>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

// ─── Header ───────────────────────────────────────────────────────────────────
function Header({ title, onMenu, notifs, showN, onToggleN, onReadAll }: {
  title: string; onMenu: () => void; notifs: Notification[];
  showN: boolean; onToggleN: () => void; onReadAll: () => void;
}) {
  const { dark, toggle } = useTheme();
  const { user, logout } = useAuth();
  const [search, setSearch] = useState("");
  const unread = notifs.filter(n => !n.read).length;
  const nIcon = (t: Notification["type"]) =>
    t === "warning" ? <AlertTriangle size={13} className="text-amber-500" /> :
      t === "success" ? <CheckCircle size={13} className="text-emerald-500" /> :
        t === "error" ? <AlertCircle size={13} className="text-red-500" /> :
          <Info size={13} className="text-sky-500" />;
  return (
    <header className="bg-card border-b border-border px-4 py-2.5 flex items-center gap-3 sticky top-0 z-40 shadow-sm flex-shrink-0">
      <button onClick={onMenu} className="text-muted-foreground hover:text-foreground md:hidden p-1"><Menu size={20} /></button>
      <div className="hidden sm:block font-['Outfit'] font-semibold text-sm text-foreground min-w-0 truncate">{title}</div>
      <div className="flex-1 max-w-xs mx-auto sm:mx-0">
        <div className="relative">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search anything..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground placeholder:text-muted-foreground" />
        </div>
      </div>
      <div className="flex items-center gap-1.5 ml-auto">
        <button onClick={toggle} className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-all">
          {dark ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <div className="relative">
          <button onClick={onToggleN} className="w-8 h-8 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-all relative">
            <Bell size={15} />
            {unread > 0 && <span className="absolute -top-0.5 -right-0.5 w-4 h-4 bg-red-500 text-white text-[8px] rounded-full flex items-center justify-center font-bold">{unread}</span>}
          </button>
          {showN && (
            <div className="absolute right-0 top-10 w-80 bg-card border border-border rounded-xl shadow-2xl z-50 overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2.5 border-b border-border bg-muted/30">
                <span className="font-semibold text-xs font-['Outfit']">Notifications {unread > 0 && <span className="ml-1 text-accent">({unread} new)</span>}</span>
                <button onClick={onReadAll} className="text-[10px] text-accent hover:underline font-medium">Mark all read</button>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-border/50">
                {notifs.map(n => (
                  <div key={n.id} className={`flex gap-2.5 px-4 py-2.5 hover:bg-muted/40 transition-colors ${!n.read ? "bg-accent/5" : ""}`}>
                    <div className="mt-0.5 flex-shrink-0">{nIcon(n.type)}</div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold">{n.title}</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">{n.message}</p>
                      <p className="text-[10px] text-muted-foreground/70 mt-1">{n.time}</p>
                    </div>
                    {!n.read && <div className="w-1.5 h-1.5 bg-accent rounded-full flex-shrink-0 mt-1.5" />}
                  </div>
                ))}
              </div>
              <div className="px-4 py-2 border-t border-border bg-muted/20 text-center">
                <button className="text-[10px] text-muted-foreground hover:text-foreground transition-colors">View all notifications</button>
              </div>
            </div>
          )}
        </div>
        {user && (
          <div className="flex items-center gap-2 pl-2 border-l border-border">
            <Avt ini={user.avatar} size="sm" />
            <div className="hidden md:block">
              <p className="text-xs font-semibold">{user.name}</p>
              <p className="text-[10px] text-muted-foreground capitalize">{user.role.replace(/_/g, " ")}</p>
            </div>
            <button onClick={logout} title="Logout" className="text-muted-foreground hover:text-destructive transition-colors ml-1 p-1"><LogOut size={13} /></button>
          </div>
        )}
      </div>
    </header>
  );
}

// ─── Login ────────────────────────────────────────────────────────────────────
function LegacyLogin() {
  const { login } = useAuth();
  const { dark, toggle } = useTheme();
  const [email, setEmail] = useState("admin@highlysucceed.com");
  const [pw, setPw] = useState("Admin@123");
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [mode, setMode] = useState<"login" | "forgot" | "sent">("login");
  const [forgotEmail, setForgotEmail] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault(); setLoading(true); setErr("");
    setTimeout(() => {
      const f = DEMO_USERS[email.toLowerCase()];
      if (f && f.password === pw) void login({ email, password: pw });
      else setErr("Invalid email or password.");
      setLoading(false);
    }, 700);
  };

  const demos = [
    { role: "Super Admin", email: "admin@highlysucceed.com", pw: "Admin@123", c: "bg-purple-100 text-purple-700 dark:bg-purple-900/20 dark:text-purple-400" },
    { role: "HR Manager", email: "hr@highlysucceed.com", pw: "Hr@12345", c: "bg-blue-100 text-blue-700 dark:bg-blue-900/20 dark:text-blue-400" },
    { role: "Dept. Head", email: "head@highlysucceed.com", pw: "Head@123", c: "bg-amber-100 text-amber-700 dark:bg-amber-900/20 dark:text-amber-400" },
    { role: "Employee", email: "emp@highlysucceed.com", pw: "Emp@1234", c: "bg-green-100 text-green-700 dark:bg-green-900/20 dark:text-green-400" },
  ];

  return (
    <div className="min-h-screen flex bg-background">
      {/* Left panel */}
      <div className="hidden lg:flex flex-col w-5/12 xl:w-1/2 bg-[#1F3C88] relative overflow-hidden">
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-32 -right-32 w-96 h-96 bg-[#FDB913]/10 rounded-full" />
          <div className="absolute -bottom-20 -left-20 w-72 h-72 bg-white/5 rounded-full" />
          <div className="absolute top-1/2 -translate-y-1/2 right-0 w-40 h-80 bg-[#FDB913]/5 rounded-l-full" />
          {/* Decorative grid lines */}
          <div className="absolute inset-0 opacity-5" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,.3) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.3) 1px,transparent 1px)", backgroundSize: "40px 40px" }} />
        </div>
        <div className="relative z-10 flex flex-col h-full p-10 lg:p-12 justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#FDB913] flex items-center justify-center shadow-xl">
              <span className="text-[#1F3C88] font-black text-xl font-['Outfit']">HS</span>
            </div>
            <div><p className="text-white font-bold text-lg font-['Outfit']">Highly Succeed Inc.</p><p className="text-white/40 text-[11px] uppercase tracking-widest">Internal Enterprise System</p></div>
          </div>
          <div className="space-y-6">
            <div>
              <h1 className="text-4xl xl:text-5xl font-black text-white font-['Outfit'] leading-tight">
                People &amp; <br /><span className="text-[#FDB913]">Resources</span>,<br />Unified.
              </h1>
              <p className="text-white/55 text-sm leading-relaxed mt-4 max-w-sm">
                A complete enterprise platform for HR, attendance, leave, inventory, payroll, and company reporting — all secured behind role-based access.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5 max-w-sm">
              {[
                { icon: Users, l: "122 Employees" }, { icon: Package2, l: "340+ Assets" },
                { icon: Calendar, l: "Leave Tracking" }, { icon: BarChart3, l: "HR Analytics" },
                { icon: Shield, l: "RBAC Security" }, { icon: DollarSign, l: "Payroll Module" },
              ].map(f => (
                <div key={f.l} className="flex items-center gap-2 bg-white/8 rounded-xl px-3 py-2.5 border border-white/10">
                  <f.icon size={14} className="text-[#FDB913] flex-shrink-0" />
                  <span className="text-white/85 text-xs font-medium">{f.l}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-[#FDB913] flex items-center justify-center"><span className="text-[#1F3C88] font-black text-xs">HS</span></div>
            <p className="text-white/30 text-xs">© 2025 Highly Succeed Inc. All rights reserved.</p>
          </div>
        </div>
      </div>

      {/* Right panel */}
      <div className="flex-1 flex items-center justify-center p-6 relative">
        <button onClick={toggle} className="absolute top-4 right-4 w-8 h-8 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors">
          {dark ? <Sun size={14} /> : <Moon size={14} />}
        </button>
        <div className="w-full max-w-sm">
          <div className="flex items-center gap-3 mb-7 lg:hidden">
            <div className="w-9 h-9 rounded-xl bg-[#1F3C88] flex items-center justify-center"><span className="text-[#FDB913] font-black text-base font-['Outfit']">HS</span></div>
            <p className="font-bold text-foreground font-['Outfit']">Highly Succeed Inc.</p>
          </div>

          {mode === "sent" ? (
            <div className="text-center space-y-4">
              <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-900/20 rounded-2xl flex items-center justify-center mx-auto"><CheckCircle size={28} className="text-emerald-600" /></div>
              <div><h2 className="text-xl font-bold font-['Outfit']">Email sent!</h2><p className="text-sm text-muted-foreground mt-1">Check your inbox for the reset link.</p></div>
              <button onClick={() => setMode("login")} className="text-sm text-[#1F3C88] dark:text-[#FDB913] hover:underline">Back to login</button>
            </div>
          ) : mode === "forgot" ? (
            <>
              <button onClick={() => setMode("login")} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground mb-5 transition-colors"><ChevronLeft size={14} /> Back to login</button>
              <h2 className="text-2xl font-bold font-['Outfit'] mb-1">Reset Password</h2>
              <p className="text-sm text-muted-foreground mb-5">Enter your company email to receive a reset link.</p>
              <form onSubmit={e => { e.preventDefault(); setMode("sent"); }} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium mb-1.5">Email Address</label>
                  <input type="email" required value={forgotEmail} onChange={e => setForgotEmail(e.target.value)} placeholder="you@highlysucceed.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                </div>
                <button type="submit" className="w-full bg-[#1F3C88] hover:bg-[#162d6b] text-white font-semibold py-2.5 rounded-lg transition-colors text-sm flex items-center justify-center gap-2"><Send size={14} /> Send Reset Link</button>
              </form>
            </>
          ) : (
            <>
              <h2 className="text-2xl font-bold font-['Outfit'] mb-0.5">Welcome back</h2>
              <p className="text-muted-foreground text-sm mb-6">Sign in to your account to continue.</p>
              <form onSubmit={submit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium mb-1.5">Email Address</label>
                  <input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@highlysucceed.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">Password</label>
                  <div className="relative">
                    <input type={showPw ? "text" : "password"} required value={pw} onChange={e => setPw(e.target.value)} placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground pr-10" />
                    <button type="button" onClick={() => setShowPw(!showPw)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"><Eye size={14} /></button>
                  </div>
                </div>
                {err && <div className="flex gap-2 items-start bg-red-50 dark:bg-red-900/15 border border-red-200 dark:border-red-800 rounded-lg p-2.5"><AlertCircle size={13} className="text-red-500 flex-shrink-0 mt-px" /><p className="text-xs text-red-600 dark:text-red-400">{err}</p></div>}
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" className="rounded border-border" /><span className="text-xs text-muted-foreground">Remember me</span></label>
                  <button type="button" onClick={() => setMode("forgot")} className="text-xs text-[#1F3C88] dark:text-[#FDB913] hover:underline font-medium">Forgot password?</button>
                </div>
                <button type="submit" disabled={loading} className="w-full bg-[#1F3C88] hover:bg-[#162d6b] disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg transition-colors text-sm flex items-center justify-center gap-2">
                  {loading && <RefreshCw size={14} className="animate-spin" />}{loading ? "Signing in…" : "Sign In"}
                </button>
              </form>
              <div className="mt-5 p-4 bg-muted/60 rounded-xl border border-border/60">
                <p className="text-[10px] font-semibold text-muted-foreground mb-2.5 flex items-center gap-1.5"><Star size={10} className="text-[#FDB913]" /> DEMO CREDENTIALS — click to autofill</p>
                <div className="space-y-1.5">
                  {demos.map(d => (
                    <button key={d.role} type="button" onClick={() => { setEmail(d.email); setPw(d.pw); }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg hover:bg-card transition-colors text-left group">
                      <span className={`text-[10px] font-semibold px-2 py-0.5 rounded whitespace-nowrap ${d.c}`}>{d.role}</span>
                      <span className="text-[10px] text-muted-foreground group-hover:text-foreground font-['JetBrains_Mono'] transition-colors truncate">{d.email}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Dashboard ────────────────────────────────────────────────────────────────
function Dashboard() {
  const { user } = useAuth();
  const { attendance } = useHrisData();
  const latestAttendanceDate = attendance[0]?.date ?? "";
  const todaysAttendance = latestAttendanceDate ? attendance.filter((record) => record.date === latestAttendanceDate) : [];
  const presentTodayCount = todaysAttendance.filter((record) => !["Absent", "On Leave"].includes(record.status)).length;
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-black font-['Outfit']">Good morning, {user?.name.split(" ")[0]}! 👋</h2>
          <p className="text-xs text-muted-foreground mt-0.5">Tuesday, June 17, 2025 · Here's what's happening at Highly Succeed Inc. today.</p>
        </div>
        <button className="flex items-center gap-2 bg-[#FDB913] hover:bg-[#e5a710] text-[#1F3C88] font-semibold px-4 py-2 rounded-lg text-xs transition-colors shadow-sm">
          <Download size={13} /> Export Report
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCrd icon={Users} label="Total Employees" value="122" sub="Across 8 departments" color="bg-[#1F3C88]" trend={{ val: "+4 this mo.", up: true }} />
        <StatCrd icon={CheckCircle} label="Present Today" value="108" sub="88.5% attendance rate" color="bg-emerald-500" trend={{ val: "+2.1%", up: true }} />
        <StatCrd icon={Calendar} label="Pending Leaves" value="3" sub="Requires approval" color="bg-amber-500" />
        <StatCrd icon={AlertTriangle} label="Low Stock Items" value="3" sub="Needs replenishment" color="bg-red-500" trend={{ val: "1 resolved", up: false }} />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Crd className="xl:col-span-2 p-5">
          <div className="flex items-center justify-between mb-4">
            <div><h3 className="font-bold font-['Outfit'] text-sm">Monthly Attendance Overview</h3><p className="text-xs text-muted-foreground">Jan–Jun 2025</p></div>
            <Bdg v="info">Jan–Jun 2025</Bdg>
          </div>
          <ResponsiveContainer width="100%" height={210}>
            <AreaChart data={ATT_CHART} margin={{ top: 5, right: 5, bottom: 0, left: -20 }}>
              <defs>
                <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#1F3C88" stopOpacity={.25} /><stop offset="95%" stopColor="#1F3C88" stopOpacity={0} /></linearGradient>
                <linearGradient id="g2" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#E53E3E" stopOpacity={.2} /><stop offset="95%" stopColor="#E53E3E" stopOpacity={0} /></linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,.06)" vertical={false} />
              <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid rgba(0,0,0,.08)", fontSize: 11, padding: "6px 10px" }} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
              <Area type="monotone" dataKey="present" name="Present" stroke="#1F3C88" fill="url(#g1)" strokeWidth={2.5} dot={false} />
              <Area type="monotone" dataKey="absent" name="Absent" stroke="#E53E3E" fill="url(#g2)" strokeWidth={2} dot={false} />
              <Area type="monotone" dataKey="late" name="Late" stroke="#FDB913" fill="none" strokeWidth={1.5} strokeDasharray="4 2" dot={false} />
            </AreaChart>
          </ResponsiveContainer>
        </Crd>

        <Crd className="p-5">
          <h3 className="font-bold font-['Outfit'] text-sm mb-1">Leave Breakdown</h3>
          <p className="text-xs text-muted-foreground mb-3">Q2 2025</p>
          <ResponsiveContainer width="100%" height={150}>
            <PieChart>
              <Pie data={LEAVE_CHART} cx="50%" cy="50%" innerRadius={40} outerRadius={65} paddingAngle={3} dataKey="value" strokeWidth={0}>
                {LEAVE_CHART.map((e, i) => <Cell key={i} fill={e.color} />)}
              </Pie>
              <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid rgba(0,0,0,.08)", fontSize: 11 }} />
            </PieChart>
          </ResponsiveContainer>
          <div className="space-y-2 mt-2">
            {LEAVE_CHART.map(l => (
              <div key={l.name} className="flex items-center justify-between">
                <div className="flex items-center gap-2"><div className="w-2 h-2 rounded-sm" style={{ background: l.color }} /><span className="text-xs text-muted-foreground">{l.name}</span></div>
                <span className="text-xs font-bold font-['JetBrains_Mono']">{l.value}</span>
              </div>
            ))}
          </div>
        </Crd>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Crd className="xl:col-span-2 p-5">
          <h3 className="font-bold font-['Outfit'] text-sm mb-4">Headcount by Department</h3>
          <ResponsiveContainer width="100%" height={170}>
            <BarChart data={HEADCOUNT} barSize={18} margin={{ top: 0, right: 5, bottom: 0, left: -20 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,.06)" vertical={false} />
              <XAxis dataKey="dept" tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid rgba(0,0,0,.08)", fontSize: 11 }} />
              <Bar dataKey="n" name="Employees" radius={[4, 4, 0, 0]}>
                {HEADCOUNT.map((_, i) => <Cell key={i} fill={i % 2 === 0 ? "#1F3C88" : "#FDB913"} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </Crd>

        <Crd className="p-5">
          <h3 className="font-bold font-['Outfit'] text-sm mb-3">Alerts &amp; Notices</h3>
          <div className="space-y-2">
            {[
              { msg: "Low Stock: Office Chair (3 left)", c: "border-amber-400 bg-amber-50 dark:bg-amber-900/10", ic: <AlertTriangle size={12} className="text-amber-500 flex-shrink-0" /> },
              { msg: "Out of Stock: Whiteboard Markers", c: "border-red-400 bg-red-50 dark:bg-red-900/10", ic: <AlertCircle size={12} className="text-red-500 flex-shrink-0" /> },
              { msg: "3 pending leave approvals", c: "border-sky-400 bg-sky-50 dark:bg-sky-900/10", ic: <Calendar size={12} className="text-sky-500 flex-shrink-0" /> },
              { msg: "Pedro Lim absent — no prior notice", c: "border-orange-400 bg-orange-50 dark:bg-orange-900/10", ic: <Clock size={12} className="text-orange-500 flex-shrink-0" /> },
              { msg: "PO-2025-001 delivered successfully", c: "border-emerald-400 bg-emerald-50 dark:bg-emerald-900/10", ic: <CheckCircle size={12} className="text-emerald-500 flex-shrink-0" /> },
            ].map((a, i) => (
              <div key={i} className={`flex items-start gap-2 p-2.5 rounded-lg border-l-2 ${a.c}`}>{a.ic}<p className="text-xs leading-snug">{a.msg}</p></div>
            ))}
          </div>
        </Crd>
      </div>

      <Crd className="p-5">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-bold font-['Outfit'] text-sm">Today's Attendance — Jun 17, 2025</h3>
          <Bdg v="muted">8 of 9 tracked</Bdg>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr className="border-b border-border">{["Employee", "Dept", "Time In", "Time Out", "Hours", "Status"].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider pb-2 pr-4 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>
              {todaysAttendance.slice(0, 6).map(r => (
                <tr key={r.id} className="border-b border-border/50 hover:bg-muted/30 transition-colors">
                  <td className="py-2.5 pr-4"><div className="flex items-center gap-2"><Avt ini={r.name.split(" ").map(n => n[0]).join("")} size="xs" /><span className="text-xs font-medium whitespace-nowrap">{r.name}</span></div></td>
                  <td className="py-2.5 pr-4 text-xs text-muted-foreground">{r.dept}</td>
                  <td className="py-2.5 pr-4 font-['JetBrains_Mono'] text-xs">{r.timeIn}</td>
                  <td className="py-2.5 pr-4 font-['JetBrains_Mono'] text-xs">{r.timeOut}</td>
                  <td className="py-2.5 pr-4 font-['JetBrains_Mono'] text-xs font-bold">{formatHoursMinutes(r.hours)}</td>
                  <td className="py-2.5"><Bdg v={r.status === "On Time" || r.status === "Present" ? "success" : r.status === "Late" ? "warning" : r.status === "Absent" ? "error" : "muted"}>{r.status}</Bdg></td>
                </tr>
              ))}
              {todaysAttendance.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-xs text-muted-foreground">No live attendance records available yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Crd>
    </div>
  );
}

// ─── Employees ────────────────────────────────────────────────────────────────
function Employees() {
  type EmployeeRecord = {
    id: string;
    employee_number: string;
    first_name: string;
    last_name: string;
    full_name: string | null;
    email: string | null;
    phone: string | null;
    department: string | null;
    position: string | null;
    employment_type: string | null;
    status: string;
    hired_at: string | null;
  };
  type EmployeeView = {
    id: string;
    name: string;
    dept: string;
    position: string;
    status: string;
    joined: string;
    email: string;
    phone: string;
    avatar: string;
    salary: number | null;
    type: string;
  };
  const [search, setSearch] = useState("");
  const [dept, setDept] = useState("All");
  const [status, setStatus] = useState("All");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [page, setPage] = useState(1);
  const [emps, setEmps] = useState<EmployeeView[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [sel, setSel] = useState<EmployeeView | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const PER = 6;

  useEffect(() => {
    let active = true;

    const loadEmployees = async () => {
      setLoading(true);
      setLoadErr("");

      const { data, error } = await supabase
        .from("employees")
        .select("id, employee_number, first_name, last_name, full_name, email, phone, department, position, employment_type, status, hired_at")
        .order("created_at", { ascending: false });

      if (!active) return;

      if (error) {
        setLoadErr(error.message ?? "Failed to load employees from Supabase.");
        setEmps([]);
        setLoading(false);
        return;
      }

      const next = ((data ?? []) as EmployeeRecord[]).map((employee) => {
        const name = employee.full_name?.trim() || [employee.first_name, employee.last_name].filter(Boolean).join(" ").trim() || "Unnamed Employee";
        const normalizedStatus = employee.status.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
        const employmentType = employee.employment_type
          ? employee.employment_type.replace(/_/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
          : "N/A";

        return {
          id: employee.employee_number,
          name,
          dept: employee.department || "Unassigned",
          position: employee.position || "Unassigned",
          status: normalizedStatus,
          joined: employee.hired_at || "Not set",
          email: employee.email || "No email",
          phone: employee.phone || "No phone",
          avatar: getInitials(name),
          salary: null,
          type: employmentType,
        };
      });

      setEmps(next);
      setLoading(false);
    };

    void loadEmployees();

    return () => {
      active = false;
    };
  }, []);

  const depts = ["All", ...Array.from(new Set(emps.map(e => e.dept)))];
  const statuses = ["All", ...Array.from(new Set(emps.map(e => e.status)))];

  const filtered = useMemo(() => emps.filter(e =>
    (dept === "All" || e.dept === dept) &&
    (status === "All" || e.status === status) &&
    (!search || e.name.toLowerCase().includes(search.toLowerCase()) || e.dept.toLowerCase().includes(search.toLowerCase()) || e.id.toLowerCase().includes(search.toLowerCase()))
  ), [emps, search, dept, status]);

  const paged = filtered.slice((page - 1) * PER, page * PER);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h2 className="text-xl font-black font-['Outfit']">Employee Management</h2><p className="text-xs text-muted-foreground">{emps.length} total · {emps.filter(e => e.status === "Active").length} active</p></div>
        <button onClick={() => setShowAdd(true)} className="flex items-center gap-2 bg-[#1F3C88] hover:bg-[#162d6b] text-white px-4 py-2 rounded-lg text-xs font-semibold transition-colors shadow-sm"><Plus size={13} /> Add Employee</button>
      </div>

      {loadErr && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">{loadErr}</div>}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-44">
          <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder="Search name, ID, department…"
            className="w-full pl-8 pr-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
        </div>
        <select value={dept} onChange={e => { setDept(e.target.value); setPage(1); }} className="px-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground">
          {depts.map(d => <option key={d}>{d}</option>)}
        </select>
        <select value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} className="px-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground">
          {statuses.map(s => <option key={s}>{s}</option>)}
        </select>
        <div className="flex items-center bg-muted rounded-lg p-0.5 gap-0.5">
          <button onClick={() => setView("grid")} className={`w-7 h-7 flex items-center justify-center rounded ${view === "grid" ? "bg-card shadow text-foreground" : "text-muted-foreground hover:text-foreground"} transition-all`}><Grid size={13} /></button>
          <button onClick={() => setView("list")} className={`w-7 h-7 flex items-center justify-center rounded ${view === "list" ? "bg-card shadow text-foreground" : "text-muted-foreground hover:text-foreground"} transition-all`}><List size={13} /></button>
        </div>
      </div>

      {view === "grid" ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {loading && Array.from({ length: 3 }, (_, i) => (
              <Crd key={`employee-skeleton-${i}`} className="p-4 animate-pulse">
                <div className="h-24 rounded-xl bg-muted/60" />
              </Crd>
            ))}
            {paged.map(emp => (
              <Crd key={emp.id} className="p-4 hover:shadow-md transition-all cursor-pointer group" onClick={() => setSel(emp)}>
                <div className="flex items-start gap-3">
                  <Avt ini={emp.avatar} size="md" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-1.5">
                      <div className="min-w-0">
                        <p className="font-bold text-sm truncate font-['Outfit']">{emp.name}</p>
                        <p className="text-[11px] text-muted-foreground truncate">{emp.position}</p>
                      </div>
                      <Bdg v={emp.status === "Active" ? "success" : emp.status === "On Leave" ? "warning" : "muted"}>{emp.status}</Bdg>
                    </div>
                    <div className="mt-2 space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Building2 size={10} /><span>{emp.dept}</span></div>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Hash size={10} /><span className="font-['JetBrains_Mono']">{emp.id}</span></div>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground"><Mail size={10} /><span className="truncate">{emp.email}</span></div>
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between mt-3 pt-3 border-t border-border">
                  <span className="text-[10px] text-muted-foreground">Since {emp.joined}</span>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20 transition-colors" onClick={e => { e.stopPropagation(); }}><Edit2 size={11} /></button>
                    <button className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors" onClick={e => { e.stopPropagation(); }}><Trash2 size={11} /></button>
                  </div>
                </div>
              </Crd>
            ))}
          </div>
          {!loading && paged.length === 0 && <Crd className="p-8 text-center text-xs text-muted-foreground">No employees found in the current Supabase data.</Crd>}
          <Pager page={page} total={filtered.length} perPage={PER} onPage={setPage} />
        </>
      ) : (
        <Crd className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-muted/40"><tr>{["ID", "Employee", "Department", "Position", "Type", "Status", "Salary", "Actions"].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {!loading && paged.length === 0 && <tr><td colSpan={8} className="px-4 py-8 text-center text-xs text-muted-foreground">No employees found in the current Supabase data.</td></tr>}
                {paged.map(e => (
                  <tr key={e.id} className="border-t border-border hover:bg-muted/30 transition-colors cursor-pointer" onClick={() => setSel(e)}>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-[11px] text-muted-foreground">{e.id}</td>
                    <td className="px-4 py-3"><div className="flex items-center gap-2.5"><Avt ini={e.avatar} size="xs" /><span className="text-xs font-medium whitespace-nowrap">{e.name}</span></div></td>
                    <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">{e.dept}</td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">{e.position}</td>
                    <td className="px-4 py-3"><Bdg v="muted">{e.type}</Bdg></td>
                    <td className="px-4 py-3"><Bdg v={e.status === "Active" ? "success" : e.status === "On Leave" ? "warning" : "muted"}>{e.status}</Bdg></td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs font-bold">{e.salary === null ? "N/A" : fmt(e.salary)}</td>
                    <td className="px-4 py-3"><div className="flex items-center gap-1" onClick={ev => ev.stopPropagation()}><button className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-blue-600 hover:bg-blue-50 transition-colors"><Edit2 size={11} /></button><button className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-red-600 hover:bg-red-50 transition-colors"><Trash2 size={11} /></button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={filtered.length} perPage={PER} onPage={setPage} />
        </Crd>
      )}

      {/* Employee Detail Modal */}
      {sel && (
        <Modal title={sel.name} subtitle={`${sel.position} · ${sel.dept}`} onClose={() => setSel(null)}>
          <div className="p-5">
            <div className="flex items-center gap-4 mb-5 p-4 bg-muted/40 rounded-xl">
              <Avt ini={sel.avatar} size="lg" />
              <div>
                <p className="font-bold font-['Outfit'] text-base">{sel.name}</p>
                <p className="text-sm text-muted-foreground">{sel.position}</p>
                <Bdg v={sel.status === "Active" ? "success" : sel.status === "On Leave" ? "warning" : "muted"}>{sel.status}</Bdg>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2.5 mb-4">
              {[
                { l: "Employee ID", v: sel.id }, { l: "Department", v: sel.dept },
                { l: "Email", v: sel.email }, { l: "Phone", v: sel.phone },
                { l: "Employment Type", v: sel.type }, { l: "Date Joined", v: sel.joined },
                { l: "Monthly Salary", v: sel.salary === null ? "Not in schema" : fmt(sel.salary) }, { l: "Reports To", v: "Not in schema" },
              ].map(f => (
                <div key={f.l} className="bg-muted/40 rounded-lg p-2.5">
                  <p className="text-[10px] text-muted-foreground font-medium mb-0.5">{f.l}</p>
                  <p className="text-xs font-semibold font-['JetBrains_Mono'] break-all">{f.v}</p>
                </div>
              ))}
            </div>
            <div className="flex gap-2.5">
              <button className="flex-1 bg-[#1F3C88] hover:bg-[#162d6b] text-white py-2 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5"><Edit2 size={12} /> Edit Profile</button>
              <button className="flex-1 border border-border hover:bg-muted text-foreground py-2 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5"><QrCode size={12} /> QR ID Card</button>
              <button className="px-3 py-2 rounded-lg border border-border hover:bg-muted text-muted-foreground hover:text-foreground transition-colors"><Mail size={13} /></button>
            </div>
          </div>
        </Modal>
      )}

      {/* Add Employee Modal */}
      {showAdd && (
        <Modal title="Add New Employee" subtitle="Fill in the employee information" onClose={() => setShowAdd(false)}>
          <div className="p-5 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              {["First Name", "Last Name", "Email", "Phone", "Department", "Position", "Employment Type", "Monthly Salary"].map(f => (
                <div key={f} className={f === "Email" || f === "Department" ? "col-span-2" : ""}>
                  <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">{f}</label>
                  {f === "Department" ?
                    <select className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground">
                      {["Executive", "HR", "Operations", "IT", "Sales", "Finance", "Marketing", "Customer Service"].map(d => <option key={d}>{d}</option>)}
                    </select> :
                    f === "Employment Type" ?
                      <select className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground">
                        {["Regular", "Probationary", "Contract", "Part-time"].map(t => <option key={t}>{t}</option>)}
                      </select> :
                      <input placeholder={f} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                  }
                </div>
              ))}
            </div>
            <div className="border-2 border-dashed border-border rounded-xl p-4 text-center cursor-pointer hover:border-accent/50 transition-colors">
              <Upload size={18} className="mx-auto text-muted-foreground mb-1.5" />
              <p className="text-xs text-muted-foreground">Upload Profile Photo</p>
              <p className="text-[10px] text-muted-foreground/70 mt-0.5">JPG, PNG up to 5MB</p>
            </div>
            <button onClick={() => setShowAdd(false)} className="w-full bg-[#1F3C88] hover:bg-[#162d6b] text-white py-2.5 rounded-lg text-sm font-semibold transition-colors">Save Employee</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── QR ID System ─────────────────────────────────────────────────────────────
function QRSystem() {
  const [sel, setSel] = useState(EMPLOYEES[0]);
  const [copied, setCopied] = useState(false);
  const handleCopy = () => { setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return (
    <div className="space-y-4">
      <div><h2 className="text-xl font-black font-['Outfit']">QR Employee ID System</h2><p className="text-xs text-muted-foreground">Generate, preview, and print employee ID cards with embedded QR codes</p></div>
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <Crd className="p-3 lg:col-span-2 overflow-hidden">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-2 mb-2">Select Employee</p>
          <div className="space-y-1 max-h-96 overflow-y-auto">
            {EMPLOYEES.map(e => (
              <button key={e.id} onClick={() => setSel(e)} className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${sel.id === e.id ? "bg-[#1F3C88]/10 border border-[#1F3C88]/20" : "hover:bg-muted"}`}>
                <Avt ini={e.avatar} size="xs" />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-semibold truncate">{e.name}</p>
                  <p className="text-[10px] text-muted-foreground truncate">{e.dept}</p>
                </div>
                <span className="text-[9px] text-muted-foreground font-['JetBrains_Mono'] flex-shrink-0">{e.id}</span>
              </button>
            ))}
          </div>
        </Crd>

        <div className="lg:col-span-3 flex flex-col items-center gap-5">
          {/* ID Card */}
          <div className="w-[340px] rounded-2xl overflow-hidden shadow-2xl ring-1 ring-black/10" style={{ background: "linear-gradient(135deg,#1F3C88 0%,#0d2060 100%)" }}>
            <div className="bg-[#FDB913] px-5 py-3 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#1F3C88] flex items-center justify-center flex-shrink-0">
                <span className="text-[#FDB913] font-black text-sm font-['Outfit']">HS</span>
              </div>
              <div>
                <p className="text-[#1F3C88] font-black text-xs font-['Outfit'] tracking-wide">HIGHLY SUCCEED INC.</p>
                <p className="text-[#1F3C88]/60 text-[9px] uppercase tracking-widest">Employee Identification Card</p>
              </div>
            </div>
            <div className="px-5 py-4 flex gap-4 items-center">
              <div className="w-18 h-22 bg-white/15 rounded-xl flex items-center justify-center flex-shrink-0 w-[68px] h-[84px]">
                <span className="text-white text-2xl font-black font-['Outfit']">{sel.avatar}</span>
              </div>
              <div className="flex-1">
                <p className="text-white font-bold text-base font-['Outfit'] leading-tight">{sel.name}</p>
                <p className="text-[#FDB913] text-xs mt-0.5 font-medium">{sel.position}</p>
                <p className="text-white/55 text-[11px] mt-0.5">{sel.dept}</p>
                <div className="mt-2 space-y-0.5">
                  <p className="text-white/65 text-[10px] font-['JetBrains_Mono']">ID: {sel.id}</p>
                  <p className="text-white/55 text-[10px] truncate">{sel.email}</p>
                </div>
              </div>
            </div>
            <div className="px-5 pb-4 flex items-center gap-4">
              <div className="w-[64px] h-[64px] bg-white rounded-lg p-1.5 flex-shrink-0">
                <div className="w-full h-full grid grid-cols-5 gap-[2px]">
                  {[1, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 1, 0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 1].map((v, i) => (
                    <div key={i} className={`rounded-[1px] ${v ? "bg-[#1F3C88]" : "bg-transparent"}`} />
                  ))}
                </div>
              </div>
              <div className="flex-1">
                <p className="text-white/40 text-[9px] uppercase tracking-wide">Scan to view profile</p>
                <p className="text-[#FDB913] text-xs font-bold font-['JetBrains_Mono'] mt-0.5">{sel.id}</p>
                <p className="text-white/35 text-[9px] mt-1">Valid: Jan 1 – Dec 31, 2025</p>
                <p className="text-white/35 text-[9px]">Type: {sel.type}</p>
              </div>
            </div>
            <div className="bg-[#FDB913]/10 border-t border-white/10 px-5 py-2 text-center">
              <p className="text-white/35 text-[8px]">If found, return to HR — hr@highlysucceed.com · +63 2 8000 0000</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button className="flex items-center gap-2 bg-[#1F3C88] hover:bg-[#162d6b] text-white px-5 py-2.5 rounded-xl text-xs font-semibold transition-colors shadow-sm"><Download size={13} /> Download PDF</button>
            <button className="flex items-center gap-2 border border-border hover:bg-muted px-5 py-2.5 rounded-xl text-xs font-semibold transition-colors"><Printer size={13} /> Print Card</button>
            <button onClick={handleCopy} className={`flex items-center gap-2 border border-border hover:bg-muted px-4 py-2.5 rounded-xl text-xs font-semibold transition-colors ${copied ? "text-emerald-600 border-emerald-300" : ""}`}>
              {copied ? <Check size={13} /> : <Copy size={13} />}{copied ? "Copied!" : "Copy QR Link"}
            </button>
          </div>
          <div className="text-center">
            <p className="text-[10px] text-muted-foreground">QR Code links to: <span className="font-['JetBrains_Mono'] text-foreground">ems.highlysucceed.com/profile/{sel.id}</span></p>
          </div>
        </div>
      </div>
    </div>
  );
}

// ─── Attendance ───────────────────────────────────────────────────────────────
function Attendance() {
  type AttendanceActionRecord = {
    id: string;
    employee_id: string;
    attendance_date: string;
    time_in: string | null;
    time_out: string | null;
    break_in: string | null;
    break_out: string | null;
    total_hours: number;
    overtime_hours: number;
    late_minutes: number;
    undertime_minutes: number;
    status: string;
    department: string | null;
    remarks: string | null;
  };
  type ScheduleRecord = {
    id: string;
    effective_from: string;
    effective_to: string | null;
    work_schedule_templates: {
      id: string;
      name: string;
      schedule_type: string;
      start_time: string;
      end_time: string;
      break_start: string | null;
      break_end: string | null;
      grace_minutes: number;
      required_hours: number;
    } | null;
  };
  type AdjustmentRecord = {
    id: string;
    attendance_log_id: string | null;
    employee_id: string;
    attendance_date: string;
    requested_time_in: string | null;
    requested_time_out: string | null;
    requested_break_in: string | null;
    requested_break_out: string | null;
    reason: string;
    attachment_path: string | null;
    status: string;
    requested_by: string;
    reviewed_by: string | null;
    reviewed_at: string | null;
    review_notes: string | null;
    created_at: string;
    employees?: { full_name?: string | null; employee_number?: string | null; department?: string | null } | null;
  };
  type ManualAttendanceForm = {
    recordId: string | null;
    employeeId: string;
    attendanceDate: string;
    timeIn: string;
    breakOut: string;
    breakIn: string;
    timeOut: string;
    status: string;
    remarks: string;
  };

  const { attendance, employees, loading, refresh } = useHrisData();
  const { user } = useAuth();
  const [tab, setTab] = useState<"dtr" | "logs" | "adjustments" | "calendar">("logs");
  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [page, setPage] = useState(1);
  const [currentEmployeeId, setCurrentEmployeeId] = useState<string | null>(null);
  const [currentEmployeeNumber, setCurrentEmployeeNumber] = useState("");
  const [todayLog, setTodayLog] = useState<AttendanceActionRecord | null>(null);
  const [currentSchedule, setCurrentSchedule] = useState<ScheduleRecord["work_schedule_templates"] | null>(null);
  const [adjustments, setAdjustments] = useState<AdjustmentRecord[]>([]);
  const [dtrLoading, setDtrLoading] = useState(false);
  const [actionMessage, setActionMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [showAdjustmentModal, setShowAdjustmentModal] = useState(false);
  const [showManualAttendanceModal, setShowManualAttendanceModal] = useState(false);
  const [adjustmentSaving, setAdjustmentSaving] = useState(false);
  const [manualAttendanceSaving, setManualAttendanceSaving] = useState(false);
  const [adjustmentReviewBusyId, setAdjustmentReviewBusyId] = useState("");
  const [manualAttendanceForm, setManualAttendanceForm] = useState<ManualAttendanceForm>({
    recordId: null,
    employeeId: "",
    attendanceDate: todayIsoDate(),
    timeIn: "",
    breakOut: "",
    breakIn: "",
    timeOut: "",
    status: "on_time",
    remarks: "",
  });
  const [adjustmentForm, setAdjustmentForm] = useState({
    attendanceDate: todayIsoDate(),
    requestedTimeIn: "",
    requestedTimeOut: "",
    requestedBreakIn: "",
    requestedBreakOut: "",
    reason: "",
    attachmentPath: "",
  });
  const PER = 6;
  const isEmployeeView = user?.role === "employee";
  const canManageAttendance = user?.role === "super_admin" || user?.role === "hr_manager" || user?.role === "department_head";
  const availableDates = Array.from(new Set(attendance.map(r => r.date))).sort((left, right) => right.localeCompare(left));
  const visibleAttendance = isEmployeeView && currentEmployeeId
    ? attendance.filter((record) => record.employeeId === currentEmployeeId)
    : attendance;

  useEffect(() => {
    if (!dateFilter && availableDates.length > 0) {
      setDateFilter(availableDates[0]);
    }
  }, [dateFilter, availableDates]);

  useEffect(() => {
    if (isEmployeeView) {
      setTab("dtr");
    }
  }, [isEmployeeView]);

  const loadDtrContext = useCallback(async () => {
    if (!user?.id) return;
    setDtrLoading(true);

    let employeeId = currentEmployeeId;
    let employeeNumber = currentEmployeeNumber;

    if (!employeeId) {
      const employeeResult = await supabase
        .from("employees")
        .select("id, employee_number")
        .eq("auth_user_id", user.id)
        .maybeSingle();

      employeeId = employeeResult.data?.id ?? null;
      employeeNumber = employeeResult.data?.employee_number ?? "";
      setCurrentEmployeeId(employeeId);
      setCurrentEmployeeNumber(employeeNumber);
    }

    if (!employeeId) {
      setTodayLog(null);
      setCurrentSchedule(null);
      setAdjustments([]);
      setDtrLoading(false);
      return;
    }

    const today = todayIsoDate();
    const [todayLogResult, scheduleResult, adjustmentsResult] = await Promise.all([
      supabase
        .from("attendance_logs")
        .select("id, employee_id, attendance_date, time_in, time_out, break_in, break_out, total_hours, overtime_hours, late_minutes, undertime_minutes, status, department, remarks")
        .eq("employee_id", employeeId)
        .eq("attendance_date", today)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("employee_work_schedules")
        .select("id, effective_from, effective_to, work_schedule_templates(id, name, schedule_type, start_time, end_time, break_start, break_end, grace_minutes, required_hours)")
        .eq("employee_id", employeeId)
        .lte("effective_from", today)
        .or(`effective_to.is.null,effective_to.gte.${today}`)
        .order("effective_from", { ascending: false })
        .limit(1)
        .maybeSingle(),
      (isEmployeeView
        ? supabase
            .from("attendance_adjustment_requests")
            .select("id, attendance_log_id, employee_id, attendance_date, requested_time_in, requested_time_out, requested_break_in, requested_break_out, reason, attachment_path, status, requested_by, reviewed_by, reviewed_at, review_notes, created_at")
            .eq("employee_id", employeeId)
            .order("created_at", { ascending: false })
        : supabase
            .from("attendance_adjustment_requests")
            .select("id, attendance_log_id, employee_id, attendance_date, requested_time_in, requested_time_out, requested_break_in, requested_break_out, reason, attachment_path, status, requested_by, reviewed_by, reviewed_at, review_notes, created_at, employees!attendance_adjustment_requests_employee_id_fkey(full_name, employee_number, department)")
            .order("created_at", { ascending: false }))
    ]);

    if (todayLogResult.error) {
      setActionError(todayLogResult.error.message);
      setTodayLog(null);
    } else {
      setTodayLog((todayLogResult.data as AttendanceActionRecord | null) ?? null);
    }
    setCurrentSchedule(scheduleResult.data?.work_schedule_templates ?? null);
    setAdjustments((adjustmentsResult.data ?? []) as AdjustmentRecord[]);
    setDtrLoading(false);
  }, [currentEmployeeId, currentEmployeeNumber, isEmployeeView, user?.id]);

  useEffect(() => {
    void loadDtrContext();
  }, [loadDtrContext]);

  const filtered = visibleAttendance.filter(r =>
    (!search || r.name.toLowerCase().includes(search.toLowerCase()) || r.employeeNumber.toLowerCase().includes(search.toLowerCase()) || r.dept.toLowerCase().includes(search.toLowerCase())) &&
    (!dateFilter || r.date === dateFilter)
  );
  const paged = filtered.slice((page - 1) * PER, page * PER);
  const dateScopedAttendance = dateFilter ? visibleAttendance.filter(r => r.date === dateFilter) : visibleAttendance;

  const persistAttendanceAction = async (updates: Partial<AttendanceActionRecord>, mode: "time_in" | "break_out" | "break_in" | "time_out") => {
    if (!currentEmployeeId || !user?.id) return;

    const today = todayIsoDate();
    const now = currentTimeValue();
    const scheduleStart = currentSchedule?.start_time ?? "08:00:00";
    const graceMinutes = Number(currentSchedule?.grace_minutes ?? 0);
    const requiredHours = Number(currentSchedule?.required_hours ?? 8);
    const existingTimeIn = mode === "time_in" ? now : todayLog?.time_in ?? null;
    const nextTimeOut = mode === "time_out" ? now : todayLog?.time_out ?? null;
    const nextBreakOut = mode === "break_out" ? now : todayLog?.break_out ?? null;
    const nextBreakIn = mode === "break_in" ? now : todayLog?.break_in ?? null;
    const workedHours = decimalHoursBetween(existingTimeIn, nextTimeOut, nextBreakOut, nextBreakIn);
    const overtimeHours = Math.max(workedHours - requiredHours, 0);
    const undertimeMinutes = nextTimeOut && workedHours < requiredHours ? Math.max(Math.round((requiredHours - workedHours) * 60), 0) : 0;
    const lateness = existingTimeIn ? Math.max(Math.round((minutesFromTime(existingTimeIn) ?? 0) - ((minutesFromTime(scheduleStart) ?? 0) + graceMinutes)), 0) : 0;

    let nextStatus = todayLog?.status?.toLowerCase().replace(/\s+/g, "_") ?? "on_time";
    if (mode === "time_in") {
      nextStatus = lateness > 0 ? "late" : "on_time";
    } else if (mode === "time_out") {
      if (undertimeMinutes > 0) nextStatus = "undertime";
      else if (overtimeHours > 0) nextStatus = "overtime";
      else if (lateness > 0) nextStatus = "late";
      else nextStatus = "on_time";
    }

    const payload = {
      employee_id: currentEmployeeId,
      attendance_date: today,
      department: user.department || null,
      created_by: user.id,
      time_in: mode === "time_in" ? now : todayLog?.time_in ?? null,
      time_out: mode === "time_out" ? now : todayLog?.time_out ?? null,
      break_out: mode === "break_out" ? now : todayLog?.break_out ?? null,
      break_in: mode === "break_in" ? now : todayLog?.break_in ?? null,
      total_hours: mode === "time_out" ? workedHours : todayLog?.total_hours ?? 0,
      overtime_hours: mode === "time_out" ? overtimeHours : todayLog?.overtime_hours ?? 0,
      late_minutes: lateness,
      undertime_minutes: mode === "time_out" ? undertimeMinutes : todayLog?.undertime_minutes ?? 0,
      status: nextStatus,
      work_schedule_template_id: currentSchedule?.id ?? null,
      log_source: todayLog ? "manual" : "system",
      is_manual: false,
      ...updates,
    };

    const query = todayLog
      ? supabase.from("attendance_logs").update(payload).eq("id", todayLog.id)
      : supabase.from("attendance_logs").insert(payload);

    const { error } = await query;
    if (error) {
      setActionError(error.message);
      return;
    }

    setActionError("");
    setActionMessage(
      mode === "time_in" ? "Time in recorded." :
      mode === "break_out" ? "Break out recorded." :
      mode === "break_in" ? "Break in recorded." :
      "Time out recorded."
    );
    await refresh();
    await loadDtrContext();
  };

  const submitAdjustmentRequest = async () => {
    if (!currentEmployeeId || !user?.id) {
      setActionError("Your employee record is not linked yet. Please contact Admin.");
      return;
    }
    if (!adjustmentForm.attendanceDate || !adjustmentForm.reason.trim()) {
      setActionError("Attendance date and reason are required.");
      return;
    }

    setAdjustmentSaving(true);
    const attendanceLogId = visibleAttendance.find((record) => record.employeeId === currentEmployeeId && record.date === adjustmentForm.attendanceDate)?.id ?? null;
    const { error } = await supabase.from("attendance_adjustment_requests").insert({
      attendance_log_id: attendanceLogId,
      employee_id: currentEmployeeId,
      attendance_date: adjustmentForm.attendanceDate,
      requested_time_in: adjustmentForm.requestedTimeIn || null,
      requested_time_out: adjustmentForm.requestedTimeOut || null,
      requested_break_in: adjustmentForm.requestedBreakIn || null,
      requested_break_out: adjustmentForm.requestedBreakOut || null,
      reason: adjustmentForm.reason.trim(),
      attachment_path: adjustmentForm.attachmentPath.trim() || null,
      requested_by: user.id,
      status: "pending",
    });

    setAdjustmentSaving(false);
    if (error) {
      setActionError(error.message);
      return;
    }

    setShowAdjustmentModal(false);
    setAdjustmentForm({
      attendanceDate: todayIsoDate(),
      requestedTimeIn: "",
      requestedTimeOut: "",
      requestedBreakIn: "",
      requestedBreakOut: "",
      reason: "",
      attachmentPath: "",
    });
    setActionError("");
    setActionMessage("Attendance adjustment request submitted.");
    await loadDtrContext();
  };

  const reviewAdjustment = async (request: AdjustmentRecord, decision: "approved" | "rejected") => {
    if (!user?.id) return;
    setAdjustmentReviewBusyId(request.id);

    if (decision === "approved") {
      const requiredHours = Number(currentSchedule?.required_hours ?? 8);
      const workedHours = decimalHoursBetween(request.requested_time_in, request.requested_time_out, request.requested_break_out, request.requested_break_in);
      const overtimeHours = Math.max(workedHours - requiredHours, 0);
      const undertimeMinutes = request.requested_time_out && workedHours < requiredHours ? Math.max(Math.round((requiredHours - workedHours) * 60), 0) : 0;
      const upsertPayload = {
        employee_id: request.employee_id,
        attendance_date: request.attendance_date,
        time_in: request.requested_time_in,
        time_out: request.requested_time_out,
        break_out: request.requested_break_out,
        break_in: request.requested_break_in,
        total_hours: workedHours,
        overtime_hours: overtimeHours,
        undertime_minutes: undertimeMinutes,
        department: request.employees?.department ?? user.department ?? null,
        status: undertimeMinutes > 0 ? "undertime" : "on_time",
        adjustment_request_id: request.id,
        created_by: user.id,
        log_source: "adjustment",
        is_manual: true,
      };

      const { error: attendanceError } = request.attendance_log_id
        ? await supabase.from("attendance_logs").update(upsertPayload).eq("id", request.attendance_log_id)
        : await supabase.from("attendance_logs").insert(upsertPayload);

      if (attendanceError) {
        setAdjustmentReviewBusyId("");
        setActionError(attendanceError.message);
        return;
      }

      await supabase.from("attendance_audit_logs").insert({
        attendance_log_id: request.attendance_log_id,
        adjustment_request_id: request.id,
        employee_id: request.employee_id,
        action: "approved_adjustment",
        changed_by: user.id,
        old_values: {},
        new_values: upsertPayload,
        remarks: request.reason,
      });
    }

    const { error } = await supabase
      .from("attendance_adjustment_requests")
      .update({
        status: decision,
        reviewed_by: user.id,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", request.id);

    setAdjustmentReviewBusyId("");
    if (error) {
      setActionError(error.message);
      return;
    }

    setActionError("");
    setActionMessage(decision === "approved" ? "Adjustment approved and attendance updated." : "Adjustment request rejected.");
    await refresh();
    await loadDtrContext();
  };

  const canTimeIn = isEmployeeView && !todayLog?.time_in;
  const canBreakOut = isEmployeeView && !!todayLog?.time_in && !todayLog?.break_out && !todayLog?.time_out;
  const canBreakIn = isEmployeeView && !!todayLog?.break_out && !todayLog?.break_in && !todayLog?.time_out;
  const canTimeOut = isEmployeeView && !!todayLog?.time_in && !todayLog?.time_out;
  const employeeDirectory = employees.map((employee) => ({
    id: employee.id,
    employeeNumber: employee.employeeNumber,
    name: employee.name,
    department: employee.department,
  }));

  const openManualAttendanceModal = (record?: typeof visibleAttendance[number]) => {
    if (record) {
      setManualAttendanceForm({
        recordId: record.id,
        employeeId: record.employeeId,
        attendanceDate: record.date,
        timeIn: record.timeIn === "--" ? "" : record.timeIn,
        breakOut: "",
        breakIn: "",
        timeOut: record.timeOut === "--" ? "" : record.timeOut,
        status: record.status.toLowerCase().replace(/\s+/g, "_"),
        remarks: "",
      });
    } else {
      setManualAttendanceForm({
        recordId: null,
        employeeId: employeeDirectory[0]?.id ?? "",
        attendanceDate: todayIsoDate(),
        timeIn: "",
        breakOut: "",
        breakIn: "",
        timeOut: "",
        status: "on_time",
        remarks: "",
      });
    }
    setActionError("");
    setShowManualAttendanceModal(true);
  };

  const saveManualAttendance = async () => {
    if (!user?.id) return;
    if (!manualAttendanceForm.employeeId || !manualAttendanceForm.attendanceDate) {
      setActionError("Employee and attendance date are required.");
      return;
    }

    const employeeRecord = employeeDirectory.find((employee) => employee.id === manualAttendanceForm.employeeId);
    const totalHours = decimalHoursBetween(
      manualAttendanceForm.timeIn || null,
      manualAttendanceForm.timeOut || null,
      manualAttendanceForm.breakOut || null,
      manualAttendanceForm.breakIn || null,
    );
    const overtimeHours = Math.max(totalHours - 8, 0);

    setManualAttendanceSaving(true);
    const payload = {
      employee_id: manualAttendanceForm.employeeId,
      attendance_date: manualAttendanceForm.attendanceDate,
      time_in: manualAttendanceForm.timeIn || null,
      break_out: manualAttendanceForm.breakOut || null,
      break_in: manualAttendanceForm.breakIn || null,
      time_out: manualAttendanceForm.timeOut || null,
      total_hours: totalHours,
      overtime_hours: overtimeHours,
      status: manualAttendanceForm.status,
      department: employeeRecord?.department ?? null,
      remarks: manualAttendanceForm.remarks.trim() || null,
      created_by: user.id,
      is_manual: true,
      log_source: "manual",
    };

    let targetRecordId = manualAttendanceForm.recordId;

    if (!targetRecordId) {
      const existingRecordResult = await supabase
        .from("attendance_logs")
        .select("id")
        .eq("employee_id", manualAttendanceForm.employeeId)
        .eq("attendance_date", manualAttendanceForm.attendanceDate)
        .order("updated_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (existingRecordResult.error) {
        setManualAttendanceSaving(false);
        setActionError(existingRecordResult.error.message);
        return;
      }

      targetRecordId = existingRecordResult.data?.id ?? null;
    }

    const attendanceWrite = targetRecordId
      ? await supabase
          .from("attendance_logs")
          .update(payload)
          .eq("id", targetRecordId)
          .select("id")
          .single()
      : await supabase
          .from("attendance_logs")
          .insert(payload)
          .select("id")
          .single();

    const { data: savedAttendance, error } = attendanceWrite;

    setManualAttendanceSaving(false);
    if (error) {
      setActionError(error.message);
      return;
    }

    if (savedAttendance?.id) {
      await supabase.from("attendance_audit_logs").insert({
        attendance_log_id: savedAttendance.id,
        employee_id: manualAttendanceForm.employeeId,
        action: targetRecordId ? "manual_attendance_update" : "manual_attendance_create",
        changed_by: user.id,
        old_values: {},
        new_values: payload,
        remarks: manualAttendanceForm.remarks.trim() || (targetRecordId ? "Manual attendance update" : "Manual attendance creation"),
      });
    }

    setShowManualAttendanceModal(false);
    setActionError("");
    setActionMessage(targetRecordId ? "Attendance record updated." : "Manual attendance record created.");
    await refresh();
    await loadDtrContext();
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h2 className="text-xl font-black font-['Outfit']">{isEmployeeView ? "My Daily Time Record" : "Attendance &amp; Timekeeping"}</h2><p className="text-xs text-muted-foreground">{isEmployeeView ? "Manage your own DTR, breaks, and attendance adjustments" : "Monitor attendance, adjustments, and employee timekeeping records"}</p></div>
        <div className="flex items-center gap-2">
          {isEmployeeView ? (
            <button onClick={() => setShowAdjustmentModal(true)} className="flex items-center gap-1.5 border border-border hover:bg-muted px-3 py-2 rounded-lg text-xs font-medium transition-colors"><Plus size={12} /> Request Adjustment</button>
          ) : (
            <button onClick={() => openManualAttendanceModal()} className="flex items-center gap-1.5 border border-border hover:bg-muted px-3 py-2 rounded-lg text-xs font-medium transition-colors"><Plus size={12} /> Log Manual</button>
          )}
          <button className="flex items-center gap-1.5 bg-[#FDB913] hover:bg-[#e5a710] text-[#1F3C88] px-3 py-2 rounded-lg text-xs font-semibold transition-colors"><Download size={12} /> Export</button>
        </div>
      </div>

      {actionError && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">{actionError}</div>}
      {actionMessage && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/20 dark:text-emerald-300">{actionMessage}</div>}

      {isEmployeeView && (
        <Crd className="p-5">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div className="space-y-2">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Today&apos;s DTR</p>
                <h3 className="text-lg font-black font-['Outfit']">{todayIsoDate()}</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                <Bdg v={todayLog ? statusVariant((todayLog.status ?? "").split("_").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ")) : "muted"}>
                  {todayLog ? todayLog.status.replace(/_/g, " ") : "No Record"}
                </Bdg>
                <Bdg v="info">{currentSchedule?.name ?? "No Schedule Assigned"}</Bdg>
              </div>
              <p className="text-xs text-muted-foreground">
                Schedule: {currentSchedule ? `${currentSchedule.start_time.slice(0, 5)} - ${currentSchedule.end_time.slice(0, 5)} · Grace ${currentSchedule.grace_minutes} min · Required ${currentSchedule.required_hours} hrs` : "Please ask Admin/HR to assign your schedule."}
              </p>
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 min-w-[280px]">
              {[
                { l: "Time In", v: todayLog?.time_in?.slice(0, 5) ?? "--:--" },
                { l: "Break Out", v: todayLog?.break_out?.slice(0, 5) ?? "--:--" },
                { l: "Break In", v: todayLog?.break_in?.slice(0, 5) ?? "--:--" },
                { l: "Time Out", v: todayLog?.time_out?.slice(0, 5) ?? "--:--" },
              ].map((item) => (
                <div key={item.l} className="rounded-xl border border-border bg-muted/20 px-3 py-3">
                  <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">{item.l}</p>
                  <p className="mt-1 font-['JetBrains_Mono'] text-sm font-bold">{item.v}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="rounded-xl border border-border bg-muted/10 px-4 py-3">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Worked Hours</p>
              <p className="mt-1 text-lg font-black font-['Outfit']">{formatHoursMinutes(todayLog?.total_hours ?? 0)}</p>
            </div>
            <div className="rounded-xl border border-border bg-muted/10 px-4 py-3">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Overtime</p>
              <p className="mt-1 text-lg font-black font-['Outfit']">{formatHoursMinutes(todayLog?.overtime_hours ?? 0)}</p>
            </div>
            <div className="rounded-xl border border-border bg-muted/10 px-4 py-3">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Late / Undertime</p>
              <p className="mt-1 text-lg font-black font-['Outfit']">{todayLog ? `${todayLog.late_minutes ?? 0}m / ${todayLog.undertime_minutes ?? 0}m` : "0m / 0m"}</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button disabled={!canTimeIn || dtrLoading} onClick={() => void persistAttendanceAction({}, "time_in")} className="bg-[#1F3C88] hover:bg-[#162d6b] disabled:opacity-50 text-white px-4 py-2 rounded-lg text-xs font-semibold transition-colors">Time In</button>
            <button disabled={!canBreakOut || dtrLoading} onClick={() => void persistAttendanceAction({}, "break_out")} className="border border-border hover:bg-muted disabled:opacity-50 px-4 py-2 rounded-lg text-xs font-medium transition-colors">Break Out</button>
            <button disabled={!canBreakIn || dtrLoading} onClick={() => void persistAttendanceAction({}, "break_in")} className="border border-border hover:bg-muted disabled:opacity-50 px-4 py-2 rounded-lg text-xs font-medium transition-colors">Break In</button>
            <button disabled={!canTimeOut || dtrLoading} onClick={() => void persistAttendanceAction({}, "time_out")} className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-4 py-2 rounded-lg text-xs font-semibold transition-colors">Time Out</button>
          </div>
        </Crd>
      )}

      <div className="grid grid-cols-4 gap-3">
        {[
          { l: "On Time", n: dateScopedAttendance.filter(r => r.status === "On Time" || r.status === "Present").length, c: "bg-emerald-500", bg: "bg-emerald-50 dark:bg-emerald-900/10" },
          { l: "Late", n: dateScopedAttendance.filter(r => r.status === "Late").length, c: "bg-amber-500", bg: "bg-amber-50 dark:bg-amber-900/10" },
          { l: "Absent", n: dateScopedAttendance.filter(r => r.status === "Absent").length, c: "bg-red-500", bg: "bg-red-50 dark:bg-red-900/10" },
          { l: "On Leave", n: dateScopedAttendance.filter(r => r.status === "On Leave").length, c: "bg-sky-500", bg: "bg-sky-50 dark:bg-sky-900/10" },
        ].map(s => (
          <Crd key={s.l} className={`p-4 ${s.bg}`}>
            <div className="flex items-center gap-2 mb-1"><div className={`w-2 h-2 rounded-full ${s.c}`} /><span className="text-xs text-muted-foreground">{s.l}</span></div>
            <p className="text-2xl font-black font-['Outfit']">{s.n}</p>
          </Crd>
        ))}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <div className="flex bg-muted rounded-lg p-0.5 gap-0.5">
          {((isEmployeeView ? ["dtr", "logs", "adjustments", "calendar"] : ["logs", "adjustments", "calendar"]) as const).map(t => (
            <button key={t} onClick={() => setTab(t)} className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors capitalize ${tab === t ? "bg-card shadow text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
              {t === "dtr" ? "My DTR" : t === "logs" ? (isEmployeeView ? "My Logs" : "Attendance Log") : t === "adjustments" ? "Adjustments" : "Calendar View"}
            </button>
          ))}
        </div>
        <input type="date" value={dateFilter} onChange={e => setDateFilter(e.target.value)}
          className="px-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
        <div className="relative">
          <Search size={12} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search employee…"
            className="pl-8 pr-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
        </div>
      </div>

      {tab === "dtr" ? (
        <Crd className="p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-bold font-['Outfit'] text-sm">My Attendance Summary</h3>
              <p className="text-xs text-muted-foreground">Live DTR records for your linked employee account</p>
            </div>
            <Bdg v="info">{currentEmployeeNumber || "No Employee Link"}</Bdg>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <Crd className="p-4"><p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Total Days Logged</p><p className="mt-2 text-2xl font-black font-['Outfit']">{visibleAttendance.length}</p></Crd>
            <Crd className="p-4"><p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Present / On Time</p><p className="mt-2 text-2xl font-black font-['Outfit']">{visibleAttendance.filter((record) => record.status === "On Time" || record.status === "Present").length}</p></Crd>
            <Crd className="p-4"><p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Late / Undertime</p><p className="mt-2 text-2xl font-black font-['Outfit']">{visibleAttendance.filter((record) => record.status === "Late" || record.status === "Undertime").length}</p></Crd>
            <Crd className="p-4"><p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Total Overtime</p><p className="mt-2 text-2xl font-black font-['Outfit']">{formatHoursMinutes(visibleAttendance.reduce((sum, record) => sum + record.overtimeHours, 0))}</p></Crd>
          </div>
        </Crd>
      ) : tab === "logs" ? (
        <Crd className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-muted/40"><tr>{["Employee", "ID", "Dept", "Time In", "Time Out", "Total Hrs", "Overtime", "Status", ...(canManageAttendance ? ["Actions"] : [])].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {loading && <tr><td colSpan={canManageAttendance ? 9 : 8} className="px-4 py-8 text-center text-xs text-muted-foreground">Loading attendance from Supabase...</td></tr>}
                {paged.map(r => (
                  <tr key={r.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3"><div className="flex items-center gap-2"><Avt ini={r.name.split(" ").map(n => n[0]).join("")} size="xs" /><span className="text-xs font-medium whitespace-nowrap">{r.name}</span></div></td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-[11px] text-muted-foreground">{r.employeeNumber}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{r.dept}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs">{r.timeIn}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs">{r.timeOut}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs font-bold">{formatHoursMinutes(r.hours)}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs text-emerald-600 font-semibold">{formatHoursMinutes(r.overtimeHours)}</td>
                    <td className="px-4 py-3"><Bdg v={statusVariant(r.status)}>{r.status}</Bdg></td>
                    {canManageAttendance && (
                      <td className="px-4 py-3">
                        <button onClick={() => openManualAttendanceModal(r)} className="rounded-md border border-border hover:bg-muted px-3 py-1.5 text-[11px] font-medium transition-colors">Edit</button>
                      </td>
                    )}
                  </tr>
                ))}
                {!loading && paged.length === 0 && <tr><td colSpan={canManageAttendance ? 9 : 8} className="px-4 py-8 text-center text-xs text-muted-foreground">No records for this date.</td></tr>}
              </tbody>
            </table>
          </div>
          <Pager page={page} total={filtered.length} perPage={PER} onPage={setPage} />
        </Crd>
      ) : tab === "adjustments" ? (
        <Crd className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-muted/40"><tr>{[isEmployeeView ? "Date" : "Employee", "Requested In", "Requested Out", "Reason", "Status", "Actions"].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {adjustments.map((request) => (
                  <tr key={request.id} className="border-t border-border hover:bg-muted/20 transition-colors">
                    <td className="px-4 py-3 text-xs">{isEmployeeView ? request.attendance_date : (request.employees?.full_name ?? "Unknown Employee")}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs">{request.requested_time_in?.slice(0, 5) ?? "--"}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs">{request.requested_time_out?.slice(0, 5) ?? "--"}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground max-w-[280px]">{request.reason}</td>
                    <td className="px-4 py-3"><Bdg v={request.status === "approved" ? "success" : request.status === "rejected" ? "error" : "warning"}>{request.status}</Bdg></td>
                    <td className="px-4 py-3">
                      {canManageAttendance && request.status === "pending" ? (
                        <div className="flex items-center gap-2">
                          <button disabled={adjustmentReviewBusyId === request.id} onClick={() => void reviewAdjustment(request, "approved")} className="rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white px-3 py-1.5 text-[11px] font-semibold transition-colors">Approve</button>
                          <button disabled={adjustmentReviewBusyId === request.id} onClick={() => void reviewAdjustment(request, "rejected")} className="rounded-md border border-border hover:bg-muted disabled:opacity-50 px-3 py-1.5 text-[11px] font-medium transition-colors">Reject</button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">{request.reviewed_at ? `Reviewed ${request.reviewed_at.slice(0, 10)}` : "Awaiting review"}</span>
                      )}
                    </td>
                  </tr>
                ))}
                {adjustments.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-xs text-muted-foreground">No adjustment requests yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </Crd>
      ) : (
        <Crd className="p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-bold font-['Outfit'] text-sm">June 2025</h3>
            <div className="flex items-center gap-2">
              <button className="w-7 h-7 rounded-lg border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"><ChevronLeft size={13} /></button>
              <button className="w-7 h-7 rounded-lg border border-border flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"><ChevronRight size={13} /></button>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-1 mb-2 text-center">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map(d => <div key={d} className="text-[10px] font-semibold text-muted-foreground py-1 uppercase">{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {[null, null, null, null, null, null, 1, ...Array.from({ length: 29 }, (_, i) => i + 2)].map((day, i) => {
              if (!day) return <div key={i} />;
              const isToday = day === 17;
              const isWE = [1, 7, 8, 14, 15, 21, 22, 28, 29].includes(day);
              return (
                <div key={day} className={`aspect-square flex flex-col items-center justify-center rounded-lg text-xs cursor-pointer relative transition-colors select-none
                  ${isToday ? "bg-[#1F3C88] text-white font-bold" : isWE ? "text-muted-foreground/50" : "hover:bg-muted text-foreground"}`}>
                  {day}
                  {!isWE && day < 17 && (
                    <div className={`absolute bottom-0.5 w-1 h-1 rounded-full ${isToday ? "bg-[#FDB913]" : "bg-emerald-500"}`} />
                  )}
                </div>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-4 mt-4 pt-4 border-t border-border">
            {[{ c: "bg-emerald-500", l: "Present" }, { c: "bg-amber-400", l: "Late" }, { c: "bg-red-400", l: "Absent" }, { c: "bg-sky-400", l: "On Leave" }, { c: "bg-[#FDB913]", l: "Today" }].map(x => (
              <div key={x.l} className="flex items-center gap-1.5"><div className={`w-2 h-2 rounded-full ${x.c}`} /><span className="text-[10px] text-muted-foreground">{x.l}</span></div>
            ))}
          </div>
        </Crd>
      )}

      {showAdjustmentModal && (
        <Modal title="Attendance Adjustment Request" subtitle="Submit a manual correction for Admin/HR review" onClose={() => setShowAdjustmentModal(false)}>
          <div className="p-5 space-y-3">
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Attendance Date</label>
              <input type="date" value={adjustmentForm.attendanceDate} onChange={(e) => setAdjustmentForm((current) => ({ ...current, attendanceDate: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Requested Time In</label>
                <input type="time" value={adjustmentForm.requestedTimeIn} onChange={(e) => setAdjustmentForm((current) => ({ ...current, requestedTimeIn: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Requested Time Out</label>
                <input type="time" value={adjustmentForm.requestedTimeOut} onChange={(e) => setAdjustmentForm((current) => ({ ...current, requestedTimeOut: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Requested Break Out</label>
                <input type="time" value={adjustmentForm.requestedBreakOut} onChange={(e) => setAdjustmentForm((current) => ({ ...current, requestedBreakOut: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Requested Break In</label>
                <input type="time" value={adjustmentForm.requestedBreakIn} onChange={(e) => setAdjustmentForm((current) => ({ ...current, requestedBreakIn: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Reason</label>
              <textarea value={adjustmentForm.reason} onChange={(e) => setAdjustmentForm((current) => ({ ...current, reason: e.target.value }))} rows={4} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Supporting Attachment Path</label>
              <input value={adjustmentForm.attachmentPath} onChange={(e) => setAdjustmentForm((current) => ({ ...current, attachmentPath: e.target.value }))} placeholder="Optional file path or uploaded reference" className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => setShowAdjustmentModal(false)} className="flex-1 border border-border hover:bg-muted py-2.5 rounded-lg text-sm font-medium transition-colors">Cancel</button>
              <button onClick={() => void submitAdjustmentRequest()} disabled={adjustmentSaving} className="flex-1 bg-[#1F3C88] hover:bg-[#162d6b] disabled:opacity-50 text-white py-2.5 rounded-lg text-sm font-semibold transition-colors">{adjustmentSaving ? "Submitting..." : "Submit Request"}</button>
            </div>
          </div>
        </Modal>
      )}

      {showManualAttendanceModal && canManageAttendance && (
        <Modal title={manualAttendanceForm.recordId ? "Edit Attendance Record" : "Create Manual Attendance"} subtitle="Create or update a live attendance entry in Supabase" onClose={() => setShowManualAttendanceModal(false)}>
          <div className="p-5 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Employee</label>
                <select value={manualAttendanceForm.employeeId} onChange={(e) => setManualAttendanceForm((current) => ({ ...current, employeeId: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40">
                  <option value="">Select employee</option>
                  {employeeDirectory.map((employee) => <option key={employee.id} value={employee.id}>{employee.name} ({employee.employeeNumber})</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Attendance Date</label>
                <input type="date" value={manualAttendanceForm.attendanceDate} onChange={(e) => setManualAttendanceForm((current) => ({ ...current, attendanceDate: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Time In</label>
                <input type="time" value={manualAttendanceForm.timeIn} onChange={(e) => setManualAttendanceForm((current) => ({ ...current, timeIn: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Time Out</label>
                <input type="time" value={manualAttendanceForm.timeOut} onChange={(e) => setManualAttendanceForm((current) => ({ ...current, timeOut: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Break Out</label>
                <input type="time" value={manualAttendanceForm.breakOut} onChange={(e) => setManualAttendanceForm((current) => ({ ...current, breakOut: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Break In</label>
                <input type="time" value={manualAttendanceForm.breakIn} onChange={(e) => setManualAttendanceForm((current) => ({ ...current, breakIn: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Status</label>
                <select value={manualAttendanceForm.status} onChange={(e) => setManualAttendanceForm((current) => ({ ...current, status: e.target.value }))} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40">
                  {["on_time", "present", "late", "absent", "on_leave", "undertime", "overtime"].map((status) => <option key={status} value={status}>{status.replace(/_/g, " ")}</option>)}
                </select>
              </div>
              <div className="rounded-xl border border-border bg-muted/10 px-4 py-3">
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-semibold">Calculated Hours</p>
                <p className="mt-1 text-lg font-black font-['Outfit']">{formatHoursMinutes(decimalHoursBetween(manualAttendanceForm.timeIn || null, manualAttendanceForm.timeOut || null, manualAttendanceForm.breakOut || null, manualAttendanceForm.breakIn || null))}</p>
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Remarks</label>
              <textarea value={manualAttendanceForm.remarks} onChange={(e) => setManualAttendanceForm((current) => ({ ...current, remarks: e.target.value }))} rows={4} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => setShowManualAttendanceModal(false)} className="flex-1 border border-border hover:bg-muted py-2.5 rounded-lg text-sm font-medium transition-colors">Cancel</button>
              <button onClick={() => void saveManualAttendance()} disabled={manualAttendanceSaving} className="flex-1 bg-[#1F3C88] hover:bg-[#162d6b] disabled:opacity-50 text-white py-2.5 rounded-lg text-sm font-semibold transition-colors">{manualAttendanceSaving ? "Saving..." : manualAttendanceForm.recordId ? "Save Changes" : "Create Record"}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── Leave Management ─────────────────────────────────────────────────────────
function Leave() {
  const { user } = useAuth();
  const [leaves, setLeaves] = useState(LEAVE_REQUESTS);
  const [showFile, setShowFile] = useState(false);
  const [tab, setTab] = useState<"all" | "pending" | "approved" | "rejected">("all");
  const [page, setPage] = useState(1);
  const PER = 5;

  const canApprove = user?.role !== "employee";
  const filtered = leaves.filter(l => tab === "all" || l.status.toLowerCase() === tab);
  const paged = filtered.slice((page - 1) * PER, page * PER);

  const act = (id: string, s: "Approved" | "Rejected") => setLeaves(p => p.map(l => l.id === id ? { ...l, status: s } : l));
  const sv = (s: string) => s === "Approved" ? "success" : s === "Pending" ? "warning" : "error";

  const leaveBalance = [
    { type: "Vacation", used: 5, total: 15, c: "#1F3C88" }, { type: "Sick", used: 2, total: 10, c: "#E53E3E" },
    { type: "Emergency", used: 0, total: 5, c: "#FDB913" }, { type: "Special", used: 1, total: 3, c: "#38A169" },
  ];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h2 className="text-xl font-black font-['Outfit']">Leave Management</h2><p className="text-xs text-muted-foreground">File, track, and approve leave requests across all departments</p></div>
        <button onClick={() => setShowFile(true)} className="flex items-center gap-2 bg-[#1F3C88] hover:bg-[#162d6b] text-white px-4 py-2 rounded-lg text-xs font-semibold transition-colors"><Plus size={13} /> File Leave</button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {leaveBalance.map(l => (
          <Crd key={l.type} className="p-4">
            <p className="text-xs text-muted-foreground mb-1.5 font-medium">{l.type} Leave</p>
            <p className="text-2xl font-black font-['Outfit']" style={{ color: l.c }}>{l.total - l.used}</p>
            <p className="text-[10px] text-muted-foreground mb-2.5">days remaining</p>
            <div className="w-full bg-muted rounded-full h-1.5 overflow-hidden">
              <div className="h-1.5 rounded-full transition-all" style={{ width: `${(l.used / l.total) * 100}%`, background: l.c }} />
            </div>
            <p className="text-[10px] text-muted-foreground mt-1.5">{l.used} used / {l.total} total</p>
          </Crd>
        ))}
      </div>

      <div className="flex items-center gap-2">
        {(["all", "pending", "approved", "rejected"] as const).map(t => (
          <button key={t} onClick={() => { setTab(t); setPage(1); }} className={`px-4 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors ${tab === t ? "bg-[#1F3C88] text-white" : "bg-muted text-muted-foreground hover:text-foreground"}`}>
            {t}{t !== "all" && <span className="ml-1.5 opacity-70">({leaves.filter(l => t === "all" || l.status.toLowerCase() === t).length})</span>}
          </button>
        ))}
      </div>

      <Crd className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-muted/40"><tr>{["Request ID", "Employee", "Type", "From", "To", "Days", "Attachment", "Status", ...(canApprove ? ["Actions"] : [])].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>
              {paged.map(r => (
                <tr key={r.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-[11px] text-muted-foreground">{r.id}</td>
                  <td className="px-4 py-3"><div className="flex items-center gap-2"><Avt ini={r.employee.split(" ").map(n => n[0]).join("")} size="xs" /><div><p className="text-xs font-medium whitespace-nowrap">{r.employee}</p><p className="text-[10px] text-muted-foreground">{r.dept}</p></div></div></td>
                  <td className="px-4 py-3 text-xs whitespace-nowrap">{r.type}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs whitespace-nowrap">{r.from}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs whitespace-nowrap">{r.to}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs font-bold text-center">{r.days}d</td>
                  <td className="px-4 py-3">
                    {r.attachment ? <button className="flex items-center gap-1 text-[10px] text-sky-600 hover:underline"><FileCheck size={11} />{r.attachment}</button> : <span className="text-[10px] text-muted-foreground">—</span>}
                  </td>
                  <td className="px-4 py-3"><Bdg v={sv(r.status)}>{r.status}</Bdg></td>
                  {canApprove && (
                    <td className="px-4 py-3">
                      {r.status === "Pending" && (
                        <div className="flex gap-1.5">
                          <button onClick={() => act(r.id, "Approved")} className="text-[10px] bg-emerald-100 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-400 px-2 py-1 rounded font-semibold hover:bg-emerald-200 transition-colors">Approve</button>
                          <button onClick={() => act(r.id, "Rejected")} className="text-[10px] bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-400 px-2 py-1 rounded font-semibold hover:bg-red-200 transition-colors">Reject</button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {paged.length === 0 && <tr><td colSpan={10} className="px-4 py-8 text-center text-xs text-muted-foreground">No leave requests found.</td></tr>}
            </tbody>
          </table>
        </div>
        <Pager page={page} total={filtered.length} perPage={PER} onPage={setPage} />
      </Crd>

      {showFile && (
        <Modal title="File Leave Request" subtitle="Submit a new leave application" onClose={() => setShowFile(false)}>
          <div className="p-5 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Leave Type</label>
                <select className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40">
                  {["Vacation Leave", "Sick Leave", "Emergency Leave", "Special Leave", "Paternity/Maternity"].map(t => <option key={t}>{t}</option>)}
                </select>
              </div>
              {["Date From", "Date To"].map(f => (
                <div key={f}>
                  <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">{f}</label>
                  <input type="date" className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
                </div>
              ))}
              <div className="col-span-2">
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Reason</label>
                <textarea rows={3} placeholder="Brief description of your leave reason…" className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 resize-none" />
              </div>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">Supporting Document (optional)</label>
              <div className="border-2 border-dashed border-border rounded-xl p-5 text-center hover:border-accent/50 transition-colors cursor-pointer">
                <Upload size={20} className="mx-auto text-muted-foreground mb-2" />
                <p className="text-xs text-muted-foreground font-medium">Drop file or click to upload</p>
                <p className="text-[10px] text-muted-foreground/70 mt-1">Medical certificate, PDF, JPG, PNG — max 10MB</p>
              </div>
            </div>
            <button onClick={() => setShowFile(false)} className="w-full bg-[#1F3C88] hover:bg-[#162d6b] text-white py-2.5 rounded-lg text-sm font-semibold transition-colors">Submit Leave Request</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── Onboarding ───────────────────────────────────────────────────────────────
function Onboarding() {
  const data = [
    {
      emp: "Marco Villanueva", dept: "IT", joined: "2025-06-15", avatar: "MV", progress: 35,
      tasks: [{ l: "Submit Employment Documents", d: true }, { l: "Company Orientation Attended", d: false }, { l: "IT Setup & Credentials", d: true }, { l: "Department Training Module 1", d: false }, { l: "Equipment Issuance", d: false }, { l: "HR Policy Acknowledgment", d: false }, { l: "Meet Buddy/Mentor", d: false }]
    },
    {
      emp: "Diana Flores", dept: "Marketing", joined: "2024-01-10", avatar: "DF", progress: 86,
      tasks: [{ l: "Submit Employment Documents", d: true }, { l: "Company Orientation Attended", d: true }, { l: "IT Setup & Credentials", d: true }, { l: "Department Training Module 1", d: true }, { l: "Equipment Issuance", d: true }, { l: "HR Policy Acknowledgment", d: true }, { l: "Meet Buddy/Mentor", d: false }]
    },
    {
      emp: "Lena Santos", dept: "Customer Service", joined: "2023-01-05", avatar: "LS", progress: 100,
      tasks: [{ l: "Submit Employment Documents", d: true }, { l: "Company Orientation Attended", d: true }, { l: "IT Setup & Credentials", d: true }, { l: "Department Training Module 1", d: true }, { l: "Equipment Issuance", d: true }, { l: "HR Policy Acknowledgment", d: true }, { l: "Meet Buddy/Mentor", d: true }]
    },
  ];
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h2 className="text-xl font-black font-['Outfit']">Onboarding Checklist</h2><p className="text-xs text-muted-foreground">Track new hire onboarding progress and completion</p></div>
        <button className="flex items-center gap-2 bg-[#1F3C88] hover:bg-[#162d6b] text-white px-4 py-2 rounded-lg text-xs font-semibold transition-colors"><Plus size={13} /> New Onboarding</button>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {data.map(c => (
          <Crd key={c.emp} className="p-5">
            <div className="flex items-center gap-3 mb-4">
              <Avt ini={c.avatar} size="md" />
              <div className="flex-1 min-w-0">
                <p className="font-bold font-['Outfit'] text-sm truncate">{c.emp}</p>
                <p className="text-[11px] text-muted-foreground">{c.dept} · {c.joined}</p>
              </div>
              <div className="text-right flex-shrink-0">
                <p className="text-lg font-black font-['Outfit']" style={{ color: c.progress === 100 ? "#38A169" : "#1F3C88" }}>{c.progress}%</p>
              </div>
            </div>
            <div className="w-full bg-muted rounded-full h-2 mb-4 overflow-hidden">
              <div className="h-2 rounded-full transition-all duration-500" style={{ width: `${c.progress}%`, background: c.progress === 100 ? "#38A169" : "#1F3C88" }} />
            </div>
            <div className="space-y-2">
              {c.tasks.map(t => (
                <div key={t.l} className="flex items-center gap-2.5">
                  <div className={`w-4 h-4 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${t.d ? "bg-emerald-500" : "border-2 border-muted-foreground/30"}`}>
                    {t.d && <Check size={9} className="text-white" />}
                  </div>
                  <span className={`text-xs leading-tight ${t.d ? "text-muted-foreground line-through" : "text-foreground"}`}>{t.l}</span>
                </div>
              ))}
            </div>
            {c.progress === 100 && (
              <div className="mt-4 pt-3 border-t border-border flex items-center gap-2 text-emerald-600">
                <CheckCircle size={13} /><span className="text-xs font-semibold">Onboarding Complete</span>
              </div>
            )}
          </Crd>
        ))}
      </div>
    </div>
  );
}

// ─── Inventory ────────────────────────────────────────────────────────────────
function Inventory() {
  type InventoryRecord = {
    id: string;
    inventory_number: string | null;
    name: string;
    asset_type?: string | null;
    asset_type_id?: string | null;
    category: string;
    category_id?: string | null;
    qty: number;
    unit: string;
    threshold_qty: number;
    status: "in_stock" | "low_stock" | "out_of_stock";
    assigned_to_employee_id: string | null;
    unit_value: number;
    barcode: string | null;
    categories?: { name?: string | null } | null;
    asset_types?: { name?: string | null } | null;
  };
  type InventoryEmployeeRecord = {
    id: string;
    full_name: string | null;
    first_name: string;
    last_name: string;
  };
  type InventoryCategoryRecord = {
    id?: string;
    name?: string | null;
    label?: string | null;
    category_name?: string | null;
    title?: string | null;
    is_active?: boolean | null;
  };
  type InventoryAssetTypeRecord = {
    id?: string;
    name?: string | null;
    description?: string | null;
    is_active?: boolean | null;
  };
  type InventoryView = {
    id: string;
    name: string;
    assetType: string;
    category: string;
    qty: number;
    unit: string;
    threshold: number;
    status: "In Stock" | "Low Stock" | "Out of Stock";
    assignedTo: string;
    value: number;
    barcode: string;
  };
  type AssetTypeLabel = "Consumable" | "Non-Consumable" | "Digital Asset";
  type InventoryFormStatus = "Available" | "Assigned" | "Maintenance" | "Lost" | "Damaged" | "Retired";
  type AddInventoryForm = {
    itemId: string;
    itemName: string;
    assetTypeId: string;
    categoryId: string;
    quantity: string;
    unit: string;
    reorderThreshold: string;
    unitPrice: string;
    purchaseDate: string;
    storageLocation: string;
    assignedTo: string;
    itemStatus: InventoryFormStatus;
    barcode: string;
  };
  const inventoryUnits = ["Piece", "Box", "Pack", "Unit", "Set"];
  const assetStatusOptions: InventoryFormStatus[] = ["Available", "Assigned", "Maintenance", "Lost", "Damaged", "Retired"];
  const mapAssetTypeNameToLegacyValue = (name: string) => {
    const normalized = name.trim().toLowerCase();
    if (normalized === "digital asset") return "digital_asset";
    if (normalized === "inventory item") return "consumable";
    return "non_consumable";
  };
  const deriveAssetType = (category: string) => {
    const normalized = category.trim().toLowerCase();
    if (["supplies", "office supplies", "cleaning supplies", "consumables", "paper", "ink", "pens"].includes(normalized)) return "Consumable" as const;
    if (["software", "licenses", "digital", "subscription", "it services", "saas"].includes(normalized)) return "Digital Asset" as const;
    return "Non-Consumable" as const;
  };
  const normalizeAssetType = (value: string | null | undefined, fallbackCategory: string): AssetTypeLabel => {
    const normalized = value?.trim().toLowerCase();
    if (normalized === "consumable") return "Consumable";
    if (normalized === "non-consumable" || normalized === "non_consumable" || normalized === "non consumable") return "Non-Consumable";
    if (normalized === "digital asset" || normalized === "digital_asset" || normalized === "digital") return "Digital Asset";
    return deriveAssetType(fallbackCategory);
  };
  const buildInventoryId = () => {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const random = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `INV-${stamp}-${random}`;
  };
  const createDefaultForm = (): AddInventoryForm => ({
    itemId: buildInventoryId(),
    itemName: "",
    assetTypeId: "",
    categoryId: "",
    quantity: "1",
    unit: "Piece",
    reorderThreshold: "1",
    unitPrice: "",
    purchaseDate: "",
    storageLocation: "",
    assignedTo: "",
    itemStatus: "Available",
    barcode: "",
  });
  const mapInventoryStatus = (quantity: number, threshold: number) => {
    if (quantity <= 0) return "out_of_stock" as const;
    if (quantity <= threshold) return "low_stock" as const;
    return "in_stock" as const;
  };
  const getCategoryLabel = (row: InventoryCategoryRecord) => {
    const candidate = row.name ?? row.label ?? row.category_name ?? row.title ?? "";
    return candidate.trim();
  };
  const getAssetTypeLabel = (row: InventoryAssetTypeRecord) => row.name?.trim() ?? "";
  const [search, setSearch] = useState("");
  const [assetType, setAssetType] = useState("All");
  const [cat, setCat] = useState("All");
  const [stockF, setStockF] = useState("All");
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<InventoryView[]>([]);
  const [employees, setEmployees] = useState<InventoryEmployeeRecord[]>([]);
  const [categoryOptions, setCategoryOptions] = useState<Array<{ id: string; name: string }>>([]);
  const [assetTypeOptionsDb, setAssetTypeOptionsDb] = useState<Array<{ id: string; name: string }>>([]);
  const [categoryHelp, setCategoryHelp] = useState("");
  const [assetTypeHelp, setAssetTypeHelp] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState("");
  const [assetTypeMode, setAssetTypeMode] = useState<"database" | "derived">("derived");
  const [form, setForm] = useState<AddInventoryForm>(() => createDefaultForm());
  const [formErr, setFormErr] = useState("");
  const [formNote, setFormNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const PER = 6;

  const employeeOptions = employees.map((employee) => ({
    id: employee.id,
    name: employee.full_name?.trim() || `${employee.first_name} ${employee.last_name}`.trim() || "Unnamed Employee",
  }));
  const totalValue = (Number(form.quantity) || 0) * (Number(form.unitPrice) || 0);
  const fallbackCategoryOptions = Array.from(new Set(items.map((item) => item.category))).sort((left, right) => left.localeCompare(right)).map((name) => ({ id: name, name }));
  const categorySelectOptions = categoryOptions.length > 0 ? categoryOptions : fallbackCategoryOptions;
  const fallbackAssetTypeOptions = Array.from(new Set(items.map((item) => item.assetType))).sort((left, right) => left.localeCompare(right)).map((name) => ({ id: name, name }));
  const assetTypeSelectOptions = assetTypeOptionsDb.length > 0 ? assetTypeOptionsDb : fallbackAssetTypeOptions;

  const loadInventory = async () => {
    setLoading(true);
    setLoadErr("");

    const employeePromise = supabase
      .from("employees")
      .select("id, full_name, first_name, last_name");

    const inventoryWithAssetTypePromise = supabase
      .from("inventory_items")
      .select("id, inventory_number, name, asset_type, asset_type_id, category, category_id, qty, unit, threshold_qty, status, assigned_to_employee_id, unit_value, barcode, categories!inventory_items_category_id_fkey(name), asset_types!inventory_items_asset_type_id_fkey(name)")
      .order("created_at", { ascending: false });

    const categoriesPromise = supabase
      .from("categories")
      .select("*")
      .order("name", { ascending: true });

    const assetTypesPromise = supabase
      .from("asset_types")
      .select("*")
      .order("name", { ascending: true });

    const [inventoryWithAssetTypeResult, employeeResult, categoriesResult, assetTypesResult] = await Promise.all([
      inventoryWithAssetTypePromise,
      employeePromise,
      categoriesPromise,
      assetTypesPromise,
    ]);

    const employeeError = employeeResult.error;
    if (employeeError) {
      setLoadErr(employeeError.message ?? "Failed to load inventory from Supabase.");
      setItems([]);
      setEmployees([]);
      setLoading(false);
      return;
    }

    const employeeRows = (employeeResult.data ?? []) as InventoryEmployeeRecord[];
    setEmployees(employeeRows);

    const categoryError = categoriesResult.error;
    if (categoryError) {
      setCategoryHelp("The `categories` table is not available yet, so the form is currently using categories already found in `inventory_items`.");
      setCategoryOptions([]);
    } else {
      const nextCategoryOptions = ((categoriesResult.data ?? []) as InventoryCategoryRecord[])
        .filter((row) => row.is_active !== false)
        .map((row) => ({ id: row.id ?? "", name: getCategoryLabel(row) }))
        .filter((row) => row.id && row.name)
        .sort((left, right) => left.name.localeCompare(right.name));
      setCategoryOptions(nextCategoryOptions);
      setCategoryHelp(nextCategoryOptions.length > 0 ? "Category options are being loaded from the database." : "No categories were returned from the `categories` table yet.");
    }

    const assetTypeError = assetTypesResult.error;
    if (assetTypeError) {
      setAssetTypeHelp("The `asset_types` table is not available yet, so the form is currently using asset types already found in `inventory_items`.");
      setAssetTypeOptionsDb([]);
    } else {
      const nextAssetTypeOptions = ((assetTypesResult.data ?? []) as InventoryAssetTypeRecord[])
        .filter((row) => row.is_active !== false)
        .map((row) => ({ id: row.id ?? "", name: getAssetTypeLabel(row) }))
        .filter((row) => row.id && row.name)
        .sort((left, right) => left.name.localeCompare(right.name));
      setAssetTypeOptionsDb(nextAssetTypeOptions);
      setAssetTypeHelp(nextAssetTypeOptions.length > 0 ? "Asset Type options are being loaded from the database." : "No asset types were returned from the `asset_types` table yet.");
    }

    let inventoryData = inventoryWithAssetTypeResult.data;
    let inventoryError = inventoryWithAssetTypeResult.error;
    let nextAssetTypeMode: "database" | "derived" = "database";

    if (inventoryError?.message?.toLowerCase().includes("asset_type")) {
      const fallbackInventoryResult = await supabase
        .from("inventory_items")
        .select("id, inventory_number, name, category, qty, unit, threshold_qty, status, assigned_to_employee_id, unit_value, barcode")
        .order("created_at", { ascending: false });

      inventoryData = fallbackInventoryResult.data;
      inventoryError = fallbackInventoryResult.error;
      nextAssetTypeMode = "derived";
    }

    if (inventoryError) {
      setLoadErr(inventoryError.message ?? "Failed to load inventory from Supabase.");
      setItems([]);
      setLoading(false);
      return;
    }

    const employeeMap = new Map(
      employeeRows.map((employee) => [
        employee.id,
        employee.full_name?.trim() || `${employee.first_name} ${employee.last_name}`.trim() || "Unassigned",
      ]),
    );

    const next = ((inventoryData ?? []) as InventoryRecord[]).map((item) => ({
      id: item.inventory_number || item.id,
      name: item.name,
      assetType: item.asset_types?.name?.trim() || normalizeAssetType(item.asset_type, item.category),
      category: item.categories?.name?.trim() || item.category,
      qty: Number(item.qty ?? 0),
      unit: item.unit,
      threshold: Number(item.threshold_qty ?? 0),
      status: item.status === "low_stock" ? "Low Stock" : item.status === "out_of_stock" ? "Out of Stock" : "In Stock",
      assignedTo: item.assigned_to_employee_id ? (employeeMap.get(item.assigned_to_employee_id) ?? "Unassigned") : "-",
      value: Number(item.unit_value ?? 0),
      barcode: item.barcode || "-",
    }));

    setAssetTypeMode(nextAssetTypeMode);
    setItems(next);
    setLoading(false);
  };

  useEffect(() => {
    void loadInventory();
  }, []);

  useEffect(() => {
    if (!showAdd) return;
    setForm((current) => {
      if ((current.categoryId && current.assetTypeId) || (categorySelectOptions.length === 0 && assetTypeSelectOptions.length === 0)) return current;
      return {
        ...current,
        categoryId: current.categoryId || categorySelectOptions[0]?.id || "",
        assetTypeId: current.assetTypeId || assetTypeSelectOptions[0]?.id || "",
      };
    });
  }, [showAdd, categorySelectOptions, assetTypeSelectOptions]);

  const openAddModal = () => {
    setForm(createDefaultForm());
    setFormErr("");
    setFormNote("");
    setShowAdd(true);
  };

  const closeAddModal = () => {
    setShowAdd(false);
    setFormErr("");
    setFormNote("");
    setSaving(false);
  };

  const updateForm = <K extends keyof AddInventoryForm>(key: K, value: AddInventoryForm[K]) => {
    setForm((current) => {
      const next = { ...current, [key]: value };
      if (key === "assignedTo" && value) {
        next.itemStatus = "Assigned";
      }
      if (key === "assignedTo" && !value && next.itemStatus === "Assigned") {
        next.itemStatus = "Available";
      }
      return next;
    });
  };

  const saveItem = async () => {
    setFormErr("");
    setFormNote("");

    const quantity = Number(form.quantity);
    const reorderThreshold = Number(form.reorderThreshold);
    const unitPrice = Number(form.unitPrice);
    const itemName = form.itemName.trim();
    const storageLocation = form.storageLocation.trim();
    const selectedCategory = categorySelectOptions.find((option) => option.id === form.categoryId);
    const selectedAssetType = assetTypeSelectOptions.find((option) => option.id === form.assetTypeId);
    const categoryName = selectedCategory?.name?.trim() ?? "";
    const assetTypeName = selectedAssetType?.name?.trim() ?? "";

    if (!itemName || !form.categoryId || !form.assetTypeId || !form.unit || !form.purchaseDate || !storageLocation) {
      setFormErr("Please complete all required fields before saving the inventory item.");
      return;
    }

    if (!Number.isFinite(quantity) || quantity < 0) {
      setFormErr("Quantity must be a valid number that is 0 or greater.");
      return;
    }

    if (!Number.isFinite(reorderThreshold) || reorderThreshold < 0) {
      setFormErr("Reorder Threshold must be a valid number that is 0 or greater.");
      return;
    }

    if (!Number.isFinite(unitPrice) || unitPrice < 0) {
      setFormErr("Unit Price must be a valid number that is 0 or greater.");
      return;
    }

    if (form.itemStatus === "Assigned" && !form.assignedTo) {
      setFormErr("Please select an employee when the item status is Assigned.");
      return;
    }

    setSaving(true);

    const payloadBase = {
      inventory_number: form.itemId,
      name: itemName,
      category: categoryName,
      category_id: form.categoryId,
      qty: quantity,
      unit: form.unit.toLowerCase(),
      threshold_qty: reorderThreshold,
      status: mapInventoryStatus(quantity, reorderThreshold),
      assigned_to_employee_id: form.assignedTo || null,
      unit_value: unitPrice,
      barcode: form.barcode.trim() || null,
      asset_type_id: form.assetTypeId,
      asset_type: mapAssetTypeNameToLegacyValue(assetTypeName),
      purchase_date: form.purchaseDate,
      storage_location: storageLocation,
      asset_status: form.itemStatus,
    };

    let saveError: string | null = null;
    let note = "Inventory item saved and reflected in the live inventory list.";

    const { error } = await supabase
      .from("inventory_items")
      .insert(payloadBase);
    saveError = error?.message ?? null;
    if (assetTypeOptionsDb.length === 0 || categoryOptions.length === 0) {
      note = "Inventory item saved, but the form is still using a fallback option list until the related lookup tables return active records.";
    }

    if (saveError) {
      setFormErr(saveError);
      setSaving(false);
      return;
    }

    await loadInventory();
    setFormNote(note);
    setSaving(false);
    setShowAdd(false);
  };

  const assetTypeOptions = ["All", ...Array.from(new Set(items.map(i => i.assetType)))];
  const cats = ["All", ...Array.from(new Set(items.map(i => i.category)))];
  const stockOptions = ["All", "In Stock", "Low Stock", "Out of Stock"];

  const filtered = useMemo(() => items.filter(i =>
    (assetType === "All" || i.assetType === assetType) &&
    (cat === "All" || i.category === cat) &&
    (stockF === "All" || i.status === stockF) &&
    (!search || i.name.toLowerCase().includes(search.toLowerCase()) || i.id.toLowerCase().includes(search.toLowerCase()))
  ), [items, search, assetType, cat, stockF]);
  const paged = filtered.slice((page - 1) * PER, page * PER);
  const sv = (s: string) => s === "In Stock" ? "success" : s === "Low Stock" ? "warning" : "error";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h2 className="text-xl font-black font-['Outfit']">Inventory Management</h2><p className="text-xs text-muted-foreground">{items.length} items · ₱{items.reduce((a, i) => a + i.value * i.qty, 0).toLocaleString()} total value</p></div>
        <button onClick={openAddModal} className="flex items-center gap-2 bg-[#1F3C88] hover:bg-[#162d6b] text-white px-4 py-2 rounded-lg text-xs font-semibold transition-colors"><Plus size={13} /> Add Item</button>
      </div>

      {loadErr && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">{loadErr}</div>}
      {formNote && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/20 dark:text-emerald-300">{formNote}</div>}
      <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-xs text-sky-700 dark:border-sky-900/40 dark:bg-sky-950/20 dark:text-sky-300">
      {assetTypeMode === "database"
          ? "Asset Type data is now being saved with `inventory_items.asset_type_id` and displayed from `asset_types` when available."
          : "Asset Type is currently derived from `category` because the current Supabase schema does not yet have a dedicated `asset_type` column."}
      </div>
      {categoryHelp && <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-700 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-300">{categoryHelp}</div>}
      {assetTypeHelp && <div className="rounded-xl border border-violet-200 bg-violet-50 px-4 py-3 text-xs text-violet-700 dark:border-violet-900/40 dark:bg-violet-950/20 dark:text-violet-300">{assetTypeHelp}</div>}

      <div className="grid grid-cols-3 gap-3">
        {[{ l: "In Stock", n: items.filter(i => i.status === "In Stock").length, c: "bg-emerald-50 dark:bg-emerald-900/10", tc: "text-emerald-700 dark:text-emerald-400" },
        { l: "Low Stock", n: items.filter(i => i.status === "Low Stock").length, c: "bg-amber-50 dark:bg-amber-900/10", tc: "text-amber-700 dark:text-amber-400" },
        { l: "Out of Stock", n: items.filter(i => i.status === "Out of Stock").length, c: "bg-red-50 dark:bg-red-900/10", tc: "text-red-700 dark:text-red-400" },
        ].map(s => (
          <Crd key={s.l} className={`p-4 ${s.c}`}><p className={`text-2xl font-black font-['Outfit'] ${s.tc}`}>{s.n}</p><p className="text-xs text-muted-foreground mt-0.5">{s.l}</p></Crd>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-44">
          <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} placeholder="Search item name, ID…"
            className="w-full pl-8 pr-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
        </div>
        <select value={assetType} onChange={e => { setAssetType(e.target.value); setPage(1); }} className="px-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground">
          {assetTypeOptions.map(t => <option key={t}>{t}</option>)}
        </select>
        <select value={cat} onChange={e => { setCat(e.target.value); setPage(1); }} className="px-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground">
          {cats.map(c => <option key={c}>{c}</option>)}
        </select>
        <select value={stockF} onChange={e => { setStockF(e.target.value); setPage(1); }} className="px-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground">
          {stockOptions.map(s => <option key={s}>{s}</option>)}
        </select>
      </div>

      <Crd className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-muted/40"><tr>{["Item ID", "Name", "Asset Type", "Category", "Qty", "Threshold", "Status", "Assigned To", "Unit Value", "Barcode", "Actions"].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>
              {loading && <tr><td colSpan={11} className="px-4 py-8 text-center text-xs text-muted-foreground">Loading inventory from Database...</td></tr>}
              {paged.map(item => (
                <tr key={item.id} className={`border-t border-border hover:bg-muted/30 transition-colors ${item.status !== "In Stock" ? "bg-amber-50/20 dark:bg-amber-900/[0.04]" : ""}`}>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-[11px] text-muted-foreground">{item.id}</td>
                  <td className="px-4 py-3"><div className="flex items-center gap-2.5"><div className="w-7 h-7 bg-muted rounded-md flex items-center justify-center flex-shrink-0"><Package2 size={13} className="text-muted-foreground" /></div><span className="text-xs font-medium">{item.name}</span></div></td>
                  <td className="px-4 py-3"><Bdg v={item.assetType === "Consumable" ? "warning" : item.assetType === "Digital Asset" ? "info" : "default"}>{item.assetType}</Bdg></td>
                  <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">{item.category}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs font-bold whitespace-nowrap"><span className={item.qty <= item.threshold ? "text-red-600" : item.qty === 0 ? "text-red-700" : item.qty < item.threshold * 2 ? "text-amber-600" : ""}>{item.qty} {item.unit}</span></td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs text-muted-foreground">{item.threshold}</td>
                  <td className="px-4 py-3"><Bdg v={sv(item.status)}>{item.status}</Bdg></td>
                  <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">{item.assignedTo}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs font-semibold">{fmt(item.value)}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-[10px] text-muted-foreground">{item.barcode}</td>
                  <td className="px-4 py-3"><div className="flex items-center gap-1"><button className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-blue-600 hover:bg-blue-50 transition-colors"><Edit2 size={11} /></button><button className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-red-600 hover:bg-red-50 transition-colors"><Trash2 size={11} /></button></div></td>
                </tr>
              ))}
              {!loading && paged.length === 0 && <tr><td colSpan={11} className="px-4 py-8 text-center text-xs text-muted-foreground">No items found in the current database data.</td></tr>}
            </tbody>
          </table>
        </div>
        <Pager page={page} total={filtered.length} perPage={PER} onPage={setPage} />
      </Crd>

      {showAdd && (
        <Modal title="Add Inventory Item" subtitle="Register a new item to inventory" onClose={closeAddModal}>
          <div className="p-5 space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Item ID</label>
                <input value={form.itemId} readOnly className="w-full px-3 py-2 text-xs bg-muted rounded-lg border border-border text-muted-foreground" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Item Name</label>
                <input value={form.itemName} onChange={(e) => updateForm("itemName", e.target.value)} placeholder="e.g. Dell Latitude 5440" className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Category</label>
                <select value={form.categoryId} onChange={(e) => updateForm("categoryId", e.target.value)} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40">
                  <option value="">Select category</option>
                  {categorySelectOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Asset Type</label>
                <select value={form.assetTypeId} onChange={(e) => updateForm("assetTypeId", e.target.value)} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40">
                  <option value="">Select asset type</option>
                  {assetTypeSelectOptions.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Quantity</label>
                <input type="number" min="0" value={form.quantity} onChange={(e) => updateForm("quantity", e.target.value)} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Unit</label>
                <select value={form.unit} onChange={(e) => updateForm("unit", e.target.value)} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40">
                  {inventoryUnits.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Reorder Threshold</label>
                <input type="number" min="0" value={form.reorderThreshold} onChange={(e) => updateForm("reorderThreshold", e.target.value)} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Unit Price</label>
                <input type="number" min="0" step="0.01" value={form.unitPrice} onChange={(e) => updateForm("unitPrice", e.target.value)} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Total Value</label>
                <input value={fmt(totalValue)} readOnly className="w-full px-3 py-2 text-xs bg-muted rounded-lg border border-border text-muted-foreground" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Purchase Date</label>
                <input type="date" value={form.purchaseDate} onChange={(e) => updateForm("purchaseDate", e.target.value)} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Storage Location</label>
                <input value={form.storageLocation} onChange={(e) => updateForm("storageLocation", e.target.value)} placeholder="e.g. Warehouse A" className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Assigned To (Optional)</label>
                <select value={form.assignedTo} onChange={(e) => updateForm("assignedTo", e.target.value)} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40">
                  <option value="">Unassigned</option>
                  {employeeOptions.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Status</label>
                <select value={form.itemStatus} onChange={(e) => updateForm("itemStatus", e.target.value as InventoryFormStatus)} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40">
                  {assetStatusOptions.map((status) => <option key={status} value={status}>{status}</option>)}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Barcode / QR Code</label>
                <input value={form.barcode} onChange={(e) => updateForm("barcode", e.target.value)} placeholder="Optional barcode or QR reference" className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-300">
              This form now saves `category_id`, `asset_type_id`, `purchase_date`, `storage_location`, `asset_status`, and the legacy `asset_type` value required by the current `inventory_items` schema.
            </div>
            {formErr && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">{formErr}</div>}
            <div className="flex items-center gap-2">
              <button onClick={closeAddModal} className="flex-1 border border-border hover:bg-muted py-2.5 rounded-lg text-sm font-medium transition-colors">Cancel</button>
              <button onClick={() => void saveItem()} disabled={saving} className="flex-1 bg-[#1F3C88] hover:bg-[#162d6b] disabled:opacity-60 text-white py-2.5 rounded-lg text-sm font-semibold transition-colors">
                {saving ? "Saving..." : "Save Item"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── Suppliers ────────────────────────────────────────────────────────────────
function Suppliers() {
  const [activeTab, setActiveTab] = useState<"suppliers" | "po">("suppliers");
  const [showPO, setShowPO] = useState(false);
  const sv = (s: string) => s === "Delivered" ? "success" : s === "Approved" ? "info" : s === "Pending" ? "warning" : s === "In Transit" ? "purple" : "muted";
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h2 className="text-xl font-black font-['Outfit']">Supplier Management</h2><p className="text-xs text-muted-foreground">{SUPPLIERS.length} registered suppliers · {PURCHASE_ORDERS.length} purchase orders</p></div>
        <div className="flex items-center gap-2">
          <button className="flex items-center gap-2 border border-border hover:bg-muted px-3 py-2 rounded-lg text-xs font-medium transition-colors"><Plus size={12} /> Add Supplier</button>
          <button onClick={() => setShowPO(true)} className="flex items-center gap-2 bg-[#1F3C88] hover:bg-[#162d6b] text-white px-3 py-2 rounded-lg text-xs font-semibold transition-colors"><ShoppingCart size={12} /> Create PO</button>
        </div>
      </div>

      <div className="flex items-center gap-1 bg-muted p-0.5 rounded-lg w-fit">
        {(["suppliers", "po"] as const).map(t => (
          <button key={t} onClick={() => setActiveTab(t)} className={`px-4 py-1.5 rounded-md text-xs font-medium transition-colors ${activeTab === t ? "bg-card shadow text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
            {t === "suppliers" ? "Suppliers" : "Purchase Orders"}
          </button>
        ))}
      </div>

      {activeTab === "suppliers" ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {SUPPLIERS.map(s => (
            <Crd key={s.id} className="p-5 hover:shadow-md transition-shadow">
              <div className="flex items-start justify-between mb-3">
                <div className="w-10 h-10 bg-[#1F3C88]/10 dark:bg-[#FDB913]/10 rounded-xl flex items-center justify-center"><Truck size={18} className="text-[#1F3C88] dark:text-[#FDB913]" /></div>
                <Bdg v={s.status === "Active" ? "success" : "muted"}>{s.status}</Bdg>
              </div>
              <h3 className="font-bold font-['Outfit'] text-sm mb-0.5">{s.name}</h3>
              <p className="text-[11px] text-[#FDB913] font-semibold mb-3">{s.category}</p>
              <div className="space-y-1.5">
                {[{ i: UserCircle, v: s.contact }, { i: Phone, v: s.phone }, { i: Mail, v: s.email }].map(f => (
                  <div key={f.v} className="flex items-center gap-2 text-xs text-muted-foreground"><f.i size={11} className="flex-shrink-0" /><span className="truncate">{f.v}</span></div>
                ))}
              </div>
              <div className="mt-4 pt-3 border-t border-border grid grid-cols-3 gap-2 text-center">
                <div><p className="text-base font-black font-['Outfit'] text-foreground">{s.totalOrders}</p><p className="text-[9px] text-muted-foreground uppercase tracking-wide">Orders</p></div>
                <div><p className="text-base font-black font-['Outfit'] text-foreground">{(s.totalValue / 1000000).toFixed(2)}M</p><p className="text-[9px] text-muted-foreground uppercase tracking-wide">Total Value</p></div>
                <div><p className="text-[11px] font-bold font-['JetBrains_Mono'] text-foreground">{s.lastOrder}</p><p className="text-[9px] text-muted-foreground uppercase tracking-wide">Last Order</p></div>
              </div>
            </Crd>
          ))}
        </div>
      ) : (
        <Crd className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-muted/40"><tr>{["PO Number", "Supplier", "Items", "Amount", "Date", "Due Date", "Approved By", "Status"].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {PURCHASE_ORDERS.map(po => (
                  <tr key={po.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-[11px] text-[#1F3C88] dark:text-[#FDB913] font-semibold">{po.id}</td>
                    <td className="px-4 py-3 text-xs font-medium whitespace-nowrap">{po.supplier}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground max-w-48 truncate">{po.items}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs font-bold">{fmt(po.amount)}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs text-muted-foreground whitespace-nowrap">{po.date}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs text-muted-foreground whitespace-nowrap">{po.dueDate}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">{po.approvedBy}</td>
                    <td className="px-4 py-3"><Bdg v={sv(po.status)}>{po.status}</Bdg></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Crd>
      )}

      {showPO && (
        <Modal title="Create Purchase Order" subtitle="New procurement request" onClose={() => setShowPO(false)}>
          <div className="p-5 space-y-3">
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Supplier</label>
              <select className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40">
                {SUPPLIERS.map(s => <option key={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Items Ordered</label>
              <textarea rows={3} placeholder="e.g. Dell Laptop x5, HP Toner x10…" className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 resize-none" />
            </div>
            {["Total Amount", "Expected Delivery Date"].map(f => (
              <div key={f}>
                <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">{f}</label>
                <input type={f.includes("Date") ? "date" : "text"} placeholder={f} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40" />
              </div>
            ))}
            <div>
              <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">Notes</label>
              <textarea rows={2} placeholder="Additional remarks…" className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 resize-none" />
            </div>
            <button onClick={() => setShowPO(false)} className="w-full bg-[#1F3C88] hover:bg-[#162d6b] text-white py-2.5 rounded-lg text-sm font-semibold transition-colors">Submit Purchase Order</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── Payroll ──────────────────────────────────────────────────────────────────
function Payroll() {
  const [month, setMonth] = useState("June 2025");
  const [page, setPage] = useState(1);
  const PER = 6;
  const payroll = EMPLOYEES.filter(e => e.status !== "Resigned").map(e => ({
    ...e,
    basic: e.salary,
    allowances: Math.round(e.salary * 0.1),
    deductions: Math.round(e.salary * 0.09),
    ot: Math.round(e.salary / 160 * 2 * 1.25),
    net: Math.round(e.salary + e.salary * 0.1 - e.salary * 0.09),
    status: ["Released", "Released", "Pending", "Released", "Released", "Released", "Released", "Released", "Pending", "Pending"][EMPLOYEES.indexOf(e)] || "Released"
  }));
  const paged = payroll.slice((page - 1) * PER, page * PER);
  const total = payroll.reduce((a, p) => a + p.net, 0);
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h2 className="text-xl font-black font-['Outfit']">Payroll Management</h2><p className="text-xs text-muted-foreground">Monthly payroll processing and compensation records</p></div>
        <div className="flex items-center gap-2">
          <select value={month} onChange={e => setMonth(e.target.value)} className="px-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground">
            {["June 2025", "May 2025", "April 2025", "March 2025"].map(m => <option key={m}>{m}</option>)}
          </select>
          <button className="flex items-center gap-2 bg-[#FDB913] hover:bg-[#e5a710] text-[#1F3C88] px-4 py-2 rounded-lg text-xs font-semibold transition-colors"><Download size={12} /> Export Payslips</button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCrd icon={DollarSign} label="Total Payroll" value={`₱${(total / 1000000).toFixed(2)}M`} sub="June 2025" color="bg-[#1F3C88]" />
        <StatCrd icon={Users} label="Employees Paid" value={String(payroll.filter(p => p.status === "Released").length)} sub={`of ${payroll.length}`} color="bg-emerald-500" />
        <StatCrd icon={Clock} label="Pending Release" value={String(payroll.filter(p => p.status === "Pending").length)} sub="awaiting processing" color="bg-amber-500" />
        <StatCrd icon={TrendingUp} label="Avg. Salary" value={fmt(Math.round(total / payroll.length))} sub="across all staff" color="bg-violet-500" />
      </div>

      <Crd className="p-5">
        <h3 className="font-bold font-['Outfit'] text-sm mb-4">Monthly Payroll Trend</h3>
        <ResponsiveContainer width="100%" height={170}>
          <ReLineChart data={REVENUE_TREND} margin={{ top: 0, right: 5, bottom: 0, left: -15 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,.06)" vertical={false} />
            <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} tickFormatter={v => `₱${(v / 1000000).toFixed(1)}M`} />
            <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid rgba(0,0,0,.08)", fontSize: 11 }} formatter={(v: any) => [`₱${Number(v).toLocaleString()}`, "Payroll"]} />
            <Line type="monotone" dataKey="payroll" stroke="#1F3C88" strokeWidth={2.5} dot={{ fill: "#FDB913", strokeWidth: 2, r: 4 }} activeDot={{ r: 5 }} />
          </ReLineChart>
        </ResponsiveContainer>
      </Crd>

      <Crd className="overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/20">
          <h3 className="font-bold font-['Outfit'] text-xs uppercase tracking-wider text-muted-foreground">Payroll Register — {month}</h3>
          <Bdg v="muted">{payroll.length} employees</Bdg>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-muted/40"><tr>{["Employee", "Dept", "Basic Pay", "Allowances", "OT Pay", "Deductions", "Net Pay", "Status", "Action"].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
            <tbody>
              {paged.map(p => (
                <tr key={p.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-3"><div className="flex items-center gap-2"><Avt ini={p.avatar} size="xs" /><span className="text-xs font-medium whitespace-nowrap">{p.name}</span></div></td>
                  <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">{p.dept}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs">{fmt(p.basic)}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs text-emerald-600">+{fmt(p.allowances)}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs text-emerald-600">+{fmt(p.ot)}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs text-red-600">-{fmt(p.deductions)}</td>
                  <td className="px-4 py-3 font-['JetBrains_Mono'] text-xs font-bold">{fmt(p.net)}</td>
                  <td className="px-4 py-3"><Bdg v={p.status === "Released" ? "success" : "warning"}>{p.status}</Bdg></td>
                  <td className="px-4 py-3"><button className="flex items-center gap-1 text-[10px] text-[#1F3C88] dark:text-[#FDB913] hover:underline font-medium"><Download size={10} /> Payslip</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Pager page={page} total={payroll.length} perPage={PER} onPage={setPage} />
      </Crd>
    </div>
  );
}

// ─── Resources ────────────────────────────────────────────────────────────────
function Resources() {
  const docs = [
    { t: "Employee Handbook 2025", d: "Comprehensive guide covering all company policies and procedures", type: "PDF", size: "2.4 MB", updated: "Jan 2025", icon: BookOpen, c: "bg-blue-100 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400" },
    { t: "Code of Conduct", d: "Professional standards and ethical conduct guidelines", type: "PDF", size: "1.1 MB", updated: "Mar 2025", icon: Shield, c: "bg-purple-100 dark:bg-purple-900/20 text-purple-600 dark:text-purple-400" },
    { t: "IT & Data Security Policy", d: "Guidelines for safe use of company systems and data", type: "PDF", size: "890 KB", updated: "Apr 2025", icon: Globe, c: "bg-green-100 dark:bg-green-900/20 text-green-600 dark:text-green-400" },
    { t: "Benefits & Compensation Guide", d: "Complete overview of employee benefits and pay structure", type: "PDF", size: "3.2 MB", updated: "Feb 2025", icon: DollarSign, c: "bg-amber-100 dark:bg-amber-900/20 text-amber-600 dark:text-amber-400" },
    { t: "Leave Policy Manual", d: "Leave types, entitlements, and step-by-step filing procedures", type: "PDF", size: "560 KB", updated: "Jan 2025", icon: Calendar, c: "bg-rose-100 dark:bg-rose-900/20 text-rose-600 dark:text-rose-400" },
    { t: "New Employee Onboarding Pack", d: "Everything new hires need for their first 30 days", type: "PDF", size: "4.1 MB", updated: "Jun 2025", icon: UserPlus, c: "bg-cyan-100 dark:bg-cyan-900/20 text-cyan-600 dark:text-cyan-400" },
    { t: "Procurement & Inventory SOP", d: "Standard operating procedures for procurement and asset tracking", type: "PDF", size: "1.8 MB", updated: "May 2025", icon: Package2, c: "bg-orange-100 dark:bg-orange-900/20 text-orange-600 dark:text-orange-400" },
    { t: "Emergency Response Plan", d: "Safety protocols and emergency contact directory", type: "PDF", size: "720 KB", updated: "Apr 2025", icon: AlertTriangle, c: "bg-red-100 dark:bg-red-900/20 text-red-600 dark:text-red-400" },
  ];
  return (
    <div className="space-y-4">
      <div><h2 className="text-xl font-black font-['Outfit']">Company Resources</h2><p className="text-xs text-muted-foreground">Access and download official company documents, policies, and guides</p></div>
      <div className="relative max-w-xs">
        <Search size={12} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
        <input placeholder="Search documents…" className="w-full pl-8 pr-3 py-2 text-xs bg-input-background rounded-lg border-0 focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
        {docs.map(r => (
          <Crd key={r.t} className="p-4 hover:shadow-md transition-all group">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-3 ${r.c}`}><r.icon size={18} /></div>
            <h3 className="font-bold text-xs font-['Outfit'] leading-snug mb-1">{r.t}</h3>
            <p className="text-[11px] text-muted-foreground leading-relaxed mb-3">{r.d}</p>
            <div className="flex items-center justify-between mt-auto pt-3 border-t border-border">
              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                <span className="bg-muted px-1 py-0.5 rounded font-medium">{r.type}</span>
                <span>{r.size}</span>
              </div>
              <button className="flex items-center gap-1 text-[10px] text-[#1F3C88] dark:text-[#FDB913] font-semibold hover:underline opacity-70 group-hover:opacity-100 transition-opacity"><Download size={10} /> Download</button>
            </div>
          </Crd>
        ))}
      </div>
    </div>
  );
}

// ─── Reports ──────────────────────────────────────────────────────────────────
function Reports() {
  const [rep, setRep] = useState("attendance");
  const reps = [
    { id: "attendance", l: "Attendance", icon: Clock }, { id: "leave", l: "Leave", icon: Calendar },
    { id: "employee", l: "Employee", icon: Users }, { id: "inventory", l: "Inventory", icon: Package2 }, { id: "payroll", l: "Payroll", icon: DollarSign },
  ];
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div><h2 className="text-xl font-black font-['Outfit']">Reports &amp; Analytics</h2><p className="text-xs text-muted-foreground">Generate, filter, and export comprehensive reports</p></div>
        <div className="flex items-center gap-2">
          <button className="flex items-center gap-2 border border-border hover:bg-muted px-3 py-2 rounded-lg text-xs font-medium transition-colors"><FileText size={12} /> Export PDF</button>
          <button className="flex items-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-2 rounded-lg text-xs font-semibold transition-colors"><Download size={12} /> Export Excel</button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {reps.map(r => (
          <button key={r.id} onClick={() => setRep(r.id)} className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${rep === r.id ? "bg-[#1F3C88] text-white" : "bg-muted text-muted-foreground hover:text-foreground"}`}>
            <r.icon size={12} />{r.l} Report
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <Crd className="p-5">
          <h3 className="font-bold font-['Outfit'] text-sm mb-1">
            {rep === "attendance" ? "Monthly Attendance" : rep === "leave" ? "Leave Distribution" : rep === "inventory" ? "Inventory by Category" : rep === "payroll" ? "Payroll Trend" : "Headcount by Department"}
          </h3>
          <p className="text-xs text-muted-foreground mb-4">Jan–Jun 2025</p>
          <ResponsiveContainer width="100%" height={220}>
            {rep === "leave" ? (
              <PieChart>
                <Pie data={LEAVE_CHART} cx="50%" cy="50%" outerRadius={80} dataKey="value" label={({ name, percent }) => `${name} ${(percent * 100).toFixed(0)}%`} labelLine={false}>
                  {LEAVE_CHART.map((e, i) => <Cell key={i} fill={e.color} />)}
                </Pie>
                <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid rgba(0,0,0,.08)", fontSize: 11 }} />
              </PieChart>
            ) : rep === "payroll" ? (
              <ReLineChart data={REVENUE_TREND} margin={{ top: 5, right: 5, bottom: 0, left: -15 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,.06)" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} tickFormatter={v => `₱${(v / 1000000).toFixed(1)}M`} />
                <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid rgba(0,0,0,.08)", fontSize: 11 }} formatter={(v: any) => [`₱${Number(v).toLocaleString()}`]} />
                <Line type="monotone" dataKey="payroll" stroke="#1F3C88" strokeWidth={2.5} dot={{ fill: "#FDB913", r: 4 }} activeDot={{ r: 5 }} />
              </ReLineChart>
            ) : rep === "employee" ? (
              <BarChart data={HEADCOUNT} barSize={20} margin={{ top: 5, right: 5, bottom: 0, left: -20 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,.06)" vertical={false} />
                <XAxis dataKey="dept" tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid rgba(0,0,0,.08)", fontSize: 11 }} />
                <Bar dataKey="n" name="Employees" radius={[4, 4, 0, 0]}>
                  {HEADCOUNT.map((_, i) => <Cell key={i} fill={i % 2 === 0 ? "#1F3C88" : "#FDB913"} />)}
                </Bar>
              </BarChart>
            ) : (
              <AreaChart data={ATT_CHART} margin={{ top: 5, right: 5, bottom: 0, left: -20 }}>
                <defs>
                  <linearGradient id="rg1" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#1F3C88" stopOpacity={.25} /><stop offset="95%" stopColor="#1F3C88" stopOpacity={0} /></linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(0,0,0,.06)" vertical={false} />
                <XAxis dataKey="month" tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 10, fill: "#718096" }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid rgba(0,0,0,.08)", fontSize: 11 }} />
                <Legend wrapperStyle={{ fontSize: 11 }} />
                <Area type="monotone" dataKey="present" name="Present" stroke="#1F3C88" fill="url(#rg1)" strokeWidth={2} dot={false} />
                <Area type="monotone" dataKey="absent" name="Absent" stroke="#E53E3E" fill="none" strokeWidth={1.5} dot={false} />
              </AreaChart>
            )}
          </ResponsiveContainer>
        </Crd>

        <Crd className="p-5">
          <h3 className="font-bold font-['Outfit'] text-sm mb-4">Department Summary</h3>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr className="border-b border-border">{["Department", "Headcount", "Active", "Avg Tenure", "Att. Rate"].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider pb-2 pr-3 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {[
                  { d: "Executive", n: 2, a: 2, t: "5.1 yrs", r: "99%" }, { d: "HR", n: 8, a: 8, t: "3.2 yrs", r: "97%" },
                  { d: "Operations", n: 25, a: 24, t: "2.8 yrs", r: "94%" }, { d: "IT", n: 18, a: 18, t: "2.1 yrs", r: "96%" },
                  { d: "Sales", n: 22, a: 20, t: "1.9 yrs", r: "91%" }, { d: "Finance", n: 12, a: 11, t: "3.5 yrs", r: "98%" },
                  { d: "Marketing", n: 15, a: 15, t: "1.7 yrs", r: "95%" }, { d: "CS", n: 20, a: 19, t: "2.0 yrs", r: "93%" },
                ].map(r => (
                  <tr key={r.d} className="border-b border-border/50 hover:bg-muted/30 transition-colors">
                    <td className="py-2 pr-3 text-xs font-medium">{r.d}</td>
                    <td className="py-2 pr-3 font-['JetBrains_Mono'] text-xs font-bold">{r.n}</td>
                    <td className="py-2 pr-3"><Bdg v="success">{r.a}</Bdg></td>
                    <td className="py-2 pr-3 text-xs text-muted-foreground">{r.t}</td>
                    <td className="py-2 font-['JetBrains_Mono'] text-xs font-bold text-emerald-600">{r.r}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Crd>
      </div>
    </div>
  );
}

// ─── Admin Panel ──────────────────────────────────────────────────────────────
function Admin() {
  const [tab, setTab] = useState<"users" | "roles" | "audit" | "settings">("users");
  const tabs = [
    { id: "users", l: "User Management", icon: Users }, { id: "roles", l: "Role & Permissions", icon: Shield },
    { id: "audit", l: "Audit Logs", icon: Activity }, { id: "settings", l: "System Settings", icon: Settings },
  ] as const;

  return (
    <div className="space-y-4">
      <div><h2 className="text-xl font-black font-['Outfit']">Admin Panel</h2><p className="text-xs text-muted-foreground">System administration, user management, and configuration</p></div>
      <div className="flex flex-wrap items-center gap-1 bg-muted p-1 rounded-xl w-fit">
        {tabs.map(t => (
          <button key={t.id} onClick={() => setTab(t.id)} className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${tab === t.id ? "bg-card shadow text-foreground" : "text-muted-foreground hover:text-foreground"}`}>
            <t.icon size={12} />{t.l}
          </button>
        ))}
      </div>

      {tab === "users" && (
        <Crd className="overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/20">
            <h3 className="font-bold font-['Outfit'] text-xs uppercase tracking-wider text-muted-foreground">System Users</h3>
            <button className="flex items-center gap-1.5 bg-[#1F3C88] text-white px-3 py-1.5 rounded-lg text-xs font-semibold"><Plus size={11} /> Add User</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-muted/40"><tr>{["User", "Email", "Role", "Department", "Last Active", "Status", "2FA", "Actions"].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {Object.values(DEMO_USERS).map(({ user: u }, i) => (
                  <tr key={u.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3"><div className="flex items-center gap-2.5"><Avt ini={u.avatar} size="xs" /><span className="text-xs font-medium">{u.name}</span></div></td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{u.email}</td>
                    <td className="px-4 py-3"><Bdg v={u.role === "super_admin" ? "purple" : u.role === "hr_manager" ? "info" : u.role === "department_head" ? "warning" : "muted"}>{u.role.replace(/_/g, " ")}</Bdg></td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{u.department}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-[11px] text-muted-foreground">Just now</td>
                    <td className="px-4 py-3"><Bdg v="success">Active</Bdg></td>
                    <td className="px-4 py-3"><Bdg v={i < 2 ? "success" : "muted"}>{i < 2 ? "Enabled" : "Disabled"}</Bdg></td>
                    <td className="px-4 py-3"><div className="flex items-center gap-1"><button className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-blue-600 hover:bg-blue-50 transition-colors"><Edit2 size={11} /></button><button className="w-6 h-6 rounded flex items-center justify-center text-muted-foreground hover:text-red-600 hover:bg-red-50 transition-colors"><Trash2 size={11} /></button></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Crd>
      )}

      {tab === "roles" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[
            { role: "Super Admin", c: "purple", desc: "Full system access — all modules, settings, audit, delete", perms: ["All Modules", "User Management", "System Settings", "Audit Logs", "Delete Records", "Role Assignment"] },
            { role: "HR Manager", c: "info", desc: "HR operations, employee management, leave, inventory, reports", perms: ["Employee CRUD", "Attendance", "Leave Approval", "Inventory Mgmt", "Payroll View", "Reports Export"] },
            { role: "Department Head", c: "warning", desc: "Department-level view and limited approval rights", perms: ["View Employees (Dept)", "Attendance Logs", "Leave Approval (Dept)", "Inventory View", "Dashboard Access"] },
            { role: "Employee", c: "success", desc: "Self-service portal for personal HR activities only", perms: ["Own Attendance", "File Leave", "View Resources", "Own Profile", "Company Docs"] },
          ].map(r => (
            <Crd key={r.role} className="p-5">
              <div className="flex items-center justify-between mb-2"><Bdg v={r.c as any}>{r.role}</Bdg><button className="text-muted-foreground hover:text-foreground transition-colors"><Edit2 size={13} /></button></div>
              <p className="text-xs text-muted-foreground mb-3 leading-relaxed">{r.desc}</p>
              <div className="flex flex-wrap gap-1.5">
                {r.perms.map(p => <span key={p} className="text-[10px] bg-muted text-muted-foreground px-2 py-0.5 rounded font-medium">{p}</span>)}
              </div>
            </Crd>
          ))}
        </div>
      )}

      {tab === "audit" && (
        <Crd className="overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/20">
            <h3 className="font-bold font-['Outfit'] text-xs uppercase tracking-wider text-muted-foreground">Audit Trail</h3>
            <button className="flex items-center gap-1.5 border border-border hover:bg-muted px-3 py-1.5 rounded-lg text-xs font-medium transition-colors"><Download size={11} /> Export Logs</button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-muted/40"><tr>{["#", "User", "Action", "Module", "IP Address", "Timestamp", "Result"].map(h => <th key={h} className="text-left text-[10px] font-semibold text-muted-foreground uppercase tracking-wider px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
              <tbody>
                {AUDIT_LOGS.map(log => (
                  <tr key={log.id} className="border-t border-border hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-[11px] text-muted-foreground">{String(log.id).padStart(4, "0")}</td>
                    <td className="px-4 py-3 text-xs font-medium">{log.user}</td>
                    <td className="px-4 py-3 text-xs max-w-48 truncate">{log.action}</td>
                    <td className="px-4 py-3"><Bdg v="muted">{log.module}</Bdg></td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-[11px] text-muted-foreground">{log.ip}</td>
                    <td className="px-4 py-3 font-['JetBrains_Mono'] text-[11px] text-muted-foreground whitespace-nowrap">{log.time}</td>
                    <td className="px-4 py-3"><Bdg v={log.result === "Success" ? "success" : "error"}>{log.result}</Bdg></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Crd>
      )}

      {tab === "settings" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {[
            {
              t: "General Settings", icon: Settings, fields: [
                { l: "Company Name", v: "Highly Succeed Inc." }, { l: "System Email", v: "system@highlysucceed.com" },
                { l: "Support Phone", v: "+63 2 8000 0000" }, { l: "Fiscal Year Start", v: "January" },
              ]
            },
            {
              t: "HR Configuration", icon: Users, fields: [
                { l: "Work Start Time", v: "08:00 AM" }, { l: "Work End Time", v: "05:00 PM" },
                { l: "Late Grace Period (min)", v: "15" }, { l: "Max Annual Vacation Leave", v: "15 days" },
              ]
            },
            {
              t: "Security Settings", icon: Shield, fields: [
                { l: "Password Min Length", v: "8 characters" }, { l: "Session Timeout (min)", v: "60" },
                { l: "Max Login Attempts", v: "5" }, { l: "2FA Default", v: "Optional" },
              ]
            },
            {
              t: "Notification Settings", icon: Bell, fields: [
                { l: "Low Stock Alert Threshold", v: "10%" }, { l: "Leave Email Notifications", v: "Enabled" },
                { l: "Payroll Processing Day", v: "28th of month" }, { l: "Attendance Alert Delay", v: "30 minutes" },
              ]
            },
          ].map(s => (
            <Crd key={s.t} className="p-5">
              <div className="flex items-center gap-2 mb-4"><s.icon size={14} className="text-[#1F3C88] dark:text-[#FDB913]" /><h3 className="font-bold font-['Outfit'] text-sm">{s.t}</h3></div>
              <div className="space-y-2.5">
                {s.fields.map(f => (
                  <div key={f.l}>
                    <label className="block text-[10px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">{f.l}</label>
                    <input defaultValue={f.v} className="w-full px-3 py-2 text-xs bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                  </div>
                ))}
              </div>
              <button className="mt-4 w-full bg-[#1F3C88] hover:bg-[#162d6b] text-white py-2 rounded-lg text-xs font-semibold transition-colors">Save Changes</button>
            </Crd>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── App Shell ────────────────────────────────────────────────────────────────
function Login() {
  const { login, register } = useAuth();
  const { dark, toggle } = useTheme();
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");
  const [loadingAction, setLoadingAction] = useState<"login" | "register" | "forgot" | null>(null);
  const [showPw, setShowPw] = useState(false);
  const [mode, setMode] = useState<"login" | "register" | "forgot" | "sent">("login");
  const [forgotEmail, setForgotEmail] = useState("");
  const [registerFirstName, setRegisterFirstName] = useState("");
  const [registerLastName, setRegisterLastName] = useState("");
  const [registerEmail, setRegisterEmail] = useState("");
  const [registerPw, setRegisterPw] = useState("");
  const [registerPwConfirm, setRegisterPwConfirm] = useState("");

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setInfo("");
    setLoadingAction("login");
    const message = await login({ email: email.trim(), password: pw });
    if (message) setErr(message);
    setLoadingAction(null);
  };

  const submitRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setInfo("");

    if (registerPw !== registerPwConfirm) {
      setErr("Passwords do not match.");
      return;
    }

    if (!registerFirstName.trim() || !registerLastName.trim()) {
      setErr("First name and last name are required.");
      return;
    }

    setLoadingAction("register");
    const result = await register({
      firstName: registerFirstName.trim(),
      lastName: registerLastName.trim(),
      email: registerEmail.trim(),
      password: registerPw,
    });

    if (result.error) {
      setErr(result.error);
      setLoadingAction(null);
      return;
    }

    if (result.needsEmailConfirmation) {
      setInfo("Account created. Check your email to confirm your account before signing in.");
      setMode("login");
      setEmail(registerEmail.trim());
      setPw("");
    }

    setLoadingAction(null);
  };

  const sendResetLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setInfo("");
    setLoadingAction("forgot");

    const { error } = await supabase.auth.resetPasswordForEmail(forgotEmail.trim(), {
      redirectTo: window.location.origin,
    });

    if (error) {
      setErr(error.message);
      setLoadingAction(null);
      return;
    }

    setInfo(`Password reset instructions were sent to ${forgotEmail.trim()}.`);
    setMode("sent");
    setLoadingAction(null);
  };

  return (
    <div className="min-h-screen flex bg-background">
      <div className="hidden lg:flex flex-col w-5/12 xl:w-1/2 bg-[#1F3C88] relative overflow-hidden">
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute -top-32 -right-32 w-96 h-96 bg-[#FDB913]/10 rounded-full" />
          <div className="absolute -bottom-20 -left-20 w-72 h-72 bg-white/5 rounded-full" />
          <div className="absolute top-1/2 -translate-y-1/2 right-0 w-40 h-80 bg-[#FDB913]/5 rounded-l-full" />
          <div className="absolute inset-0 opacity-5" style={{ backgroundImage: "linear-gradient(rgba(255,255,255,.3) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.3) 1px,transparent 1px)", backgroundSize: "40px 40px" }} />
        </div>
        <div className="relative z-10 flex flex-col h-full p-10 lg:p-12 justify-between">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-[#FDB913] flex items-center justify-center shadow-xl">
              <span className="text-[#1F3C88] font-black text-xl font-['Outfit']">HS</span>
            </div>
            <div><p className="text-white font-bold text-lg font-['Outfit']">Highly Succeed Inc.</p><p className="text-white/40 text-[11px] uppercase tracking-widest">Internal Enterprise System</p></div>
          </div>
          <div className="space-y-6">
            <div>
              <h1 className="text-4xl xl:text-5xl font-black text-white font-['Outfit'] leading-tight">
                People &amp; <br /><span className="text-[#FDB913]">Resources</span>,<br />Unified.
              </h1>
              <p className="text-white/55 text-sm leading-relaxed mt-4 max-w-sm">
                A complete enterprise platform for HR, attendance, leave, inventory, payroll, and company reporting - all secured behind role-based access.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5 max-w-sm">
              {[
                { icon: Users, l: "122 Employees" }, { icon: Package2, l: "340+ Assets" },
                { icon: Calendar, l: "Leave Tracking" }, { icon: BarChart3, l: "HR Analytics" },
                { icon: Shield, l: "RBAC Security" }, { icon: DollarSign, l: "Payroll Module" },
              ].map(f => (
                <div key={f.l} className="flex items-center gap-2 bg-white/8 rounded-xl px-3 py-2.5 border border-white/10">
                  <f.icon size={14} className="text-[#FDB913] flex-shrink-0" />
                  <span className="text-white/85 text-xs font-medium">{f.l}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-full bg-[#FDB913] flex items-center justify-center"><span className="text-[#1F3C88] font-black text-xs">HS</span></div>
            <p className="text-white/30 text-xs">© 2025 Highly Succeed Inc. All rights reserved.</p>
          </div>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 relative">
        <button onClick={toggle} className="absolute top-4 right-4 w-8 h-8 rounded-full bg-muted flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors">
          {dark ? <Sun size={14} /> : <Moon size={14} />}
        </button>
        <div className="w-full max-w-sm">
          <div className="flex items-center gap-3 mb-7 lg:hidden">
            <div className="w-9 h-9 rounded-xl bg-[#1F3C88] flex items-center justify-center"><span className="text-[#FDB913] font-black text-base font-['Outfit']">HS</span></div>
            <p className="font-bold text-foreground font-['Outfit']">Highly Succeed Inc.</p>
          </div>

          {mode === "sent" ? (
            <div className="text-center space-y-4">
              <div className="w-16 h-16 bg-emerald-100 dark:bg-emerald-900/20 rounded-2xl flex items-center justify-center mx-auto"><CheckCircle size={28} className="text-emerald-600" /></div>
              <div><h2 className="text-xl font-bold font-['Outfit']">Email sent!</h2><p className="text-sm text-muted-foreground mt-1">{info || "Check your inbox for the reset link."}</p></div>
              <button onClick={() => { setMode("login"); setErr(""); }} className="text-sm text-[#1F3C88] dark:text-[#FDB913] hover:underline">Back to login</button>
            </div>
          ) : mode === "forgot" ? (
            <>
              <button onClick={() => { setMode("login"); setErr(""); }} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground mb-5 transition-colors"><ChevronLeft size={14} /> Back to login</button>
              <h2 className="text-2xl font-bold font-['Outfit'] mb-1">Reset Password</h2>
              <p className="text-sm text-muted-foreground mb-5">Enter your company email to receive a reset link.</p>
              <form onSubmit={sendResetLink} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium mb-1.5">Email Address</label>
                  <input type="email" required value={forgotEmail} onChange={e => setForgotEmail(e.target.value)} placeholder="you@highlysucceed.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                </div>
                {err && <div className="flex gap-2 items-start bg-red-50 dark:bg-red-900/15 border border-red-200 dark:border-red-800 rounded-lg p-2.5"><AlertCircle size={13} className="text-red-500 flex-shrink-0 mt-px" /><p className="text-xs text-red-600 dark:text-red-400">{err}</p></div>}
                <button type="submit" disabled={loadingAction === "forgot"} className="w-full bg-[#1F3C88] hover:bg-[#162d6b] disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg transition-colors text-sm flex items-center justify-center gap-2">
                  {loadingAction === "forgot" && <RefreshCw size={14} className="animate-spin" />}<Send size={14} /> {loadingAction === "forgot" ? "Sending..." : "Send Reset Link"}
                </button>
              </form>
            </>
          ) : mode === "register" ? (
            <>
              <button onClick={() => { setMode("login"); setErr(""); setInfo(""); }} className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground mb-5 transition-colors"><ChevronLeft size={14} /> Back to login</button>
              <h2 className="text-2xl font-bold font-['Outfit'] mb-0.5">Create account</h2>
              <p className="text-muted-foreground text-sm mb-6">Create your HRIS account.</p>
              <form onSubmit={submitRegister} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium mb-1.5">First Name</label>
                    <input type="text" required value={registerFirstName} onChange={e => setRegisterFirstName(e.target.value)} placeholder="Juan"
                      className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1.5">Last Name</label>
                    <input type="text" required value={registerLastName} onChange={e => setRegisterLastName(e.target.value)} placeholder="Dela Cruz"
                      className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">Work Email</label>
                  <input type="email" required value={registerEmail} onChange={e => setRegisterEmail(e.target.value)} placeholder="you@highlysucceed.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-3">
                  <p className="text-xs font-medium text-foreground">Department and position are assigned by Admin after registration.</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">Use the Admin Panel user management page to assign the account to a department, set the position, and link it to an employee record from Supabase.</p>
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">Password</label>
                  <input type={showPw ? "text" : "password"} required minLength={8} value={registerPw} onChange={e => setRegisterPw(e.target.value)} placeholder="At least 8 characters"
                    className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">Confirm Password</label>
                  <input type={showPw ? "text" : "password"} required minLength={8} value={registerPwConfirm} onChange={e => setRegisterPwConfirm(e.target.value)} placeholder="Repeat your password"
                    className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={showPw} onChange={() => setShowPw(!showPw)} className="rounded border-border" />
                  <span className="text-xs text-muted-foreground">Show passwords</span>
                </label>
                {err && <div className="flex gap-2 items-start bg-red-50 dark:bg-red-900/15 border border-red-200 dark:border-red-800 rounded-lg p-2.5"><AlertCircle size={13} className="text-red-500 flex-shrink-0 mt-px" /><p className="text-xs text-red-600 dark:text-red-400">{err}</p></div>}
                {info && <div className="flex gap-2 items-start bg-emerald-50 dark:bg-emerald-900/15 border border-emerald-200 dark:border-emerald-800 rounded-lg p-2.5"><CheckCircle size={13} className="text-emerald-600 flex-shrink-0 mt-px" /><p className="text-xs text-emerald-700 dark:text-emerald-400">{info}</p></div>}
                <button type="submit" disabled={loadingAction === "register"} className="w-full bg-[#1F3C88] hover:bg-[#162d6b] disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg transition-colors text-sm flex items-center justify-center gap-2">
                  {loadingAction === "register" && <RefreshCw size={14} className="animate-spin" />}{loadingAction === "register" ? "Creating account..." : "Create Account"}
                </button>
              </form>
              <p className="mt-4 text-xs text-muted-foreground">New public registrations are created with the default `employee` role for safety. Department and position are assigned by Admin (REMOVE BEFORE FINAL DEPLOYMENT).</p>
            </>
          ) : (
            <>
              <h2 className="text-2xl font-bold font-['Outfit'] mb-0.5">Welcome back</h2>
              <p className="text-muted-foreground text-sm mb-6">Sign in with your HRIS account.</p>
              <form onSubmit={submit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium mb-1.5">Email Address</label>
                  <input type="email" required value={email} onChange={e => setEmail(e.target.value)} placeholder="you@highlysucceed.com"
                    className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground" />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1.5">Password</label>
                  <div className="relative">
                    <input type={showPw ? "text" : "password"} required value={pw} onChange={e => setPw(e.target.value)} placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 text-sm bg-input-background rounded-lg border border-border focus:outline-none focus:ring-2 focus:ring-accent/40 text-foreground pr-10" />
                    <button type="button" onClick={() => setShowPw(!showPw)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors"><Eye size={14} /></button>
                  </div>
                </div>
                {err && <div className="flex gap-2 items-start bg-red-50 dark:bg-red-900/15 border border-red-200 dark:border-red-800 rounded-lg p-2.5"><AlertCircle size={13} className="text-red-500 flex-shrink-0 mt-px" /><p className="text-xs text-red-600 dark:text-red-400">{err}</p></div>}
                {info && <div className="flex gap-2 items-start bg-emerald-50 dark:bg-emerald-900/15 border border-emerald-200 dark:border-emerald-800 rounded-lg p-2.5"><CheckCircle size={13} className="text-emerald-600 flex-shrink-0 mt-px" /><p className="text-xs text-emerald-700 dark:text-emerald-400">{info}</p></div>}
                <div className="flex items-center justify-between">
                  <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" className="rounded border-border" /><span className="text-xs text-muted-foreground">Remember me</span></label>
                  <button type="button" onClick={() => { setMode("forgot"); setForgotEmail(email); setErr(""); setInfo(""); }} className="text-xs text-[#1F3C88] dark:text-[#FDB913] hover:underline font-medium">Forgot password?</button>
                </div>
                <button type="submit" disabled={loadingAction === "login"} className="w-full bg-[#1F3C88] hover:bg-[#162d6b] disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg transition-colors text-sm flex items-center justify-center gap-2">
                  {loadingAction === "login" && <RefreshCw size={14} className="animate-spin" />}{loadingAction === "login" ? "Signing in..." : "Sign In"}
                </button>
              </form>
              <div className="mt-5 p-4 bg-muted/60 rounded-xl border border-border/60 space-y-2">
                <p className="text-[10px] font-semibold text-muted-foreground flex items-center gap-1.5"><Star size={10} className="text-[#FDB913]" /> SUPABASE AUTH</p>
                <p className="text-xs text-muted-foreground">Need an account first?</p>
                <button type="button" onClick={() => { setMode("register"); setErr(""); setInfo(""); }} className="w-full border border-border bg-background hover:bg-card text-foreground font-semibold py-2.5 rounded-lg transition-colors text-sm">
                  Create Account
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Shell() {
  const { user, allowedModules } = useAuth();
  const [mod, setMod] = useState<Module>("dashboard");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifs, setNotifs] = useState<Notification[]>(NOTIFICATIONS_DATA);
  const [showN, setShowN] = useState(false);

  if (!user) return <Login />;

  const fallbackModule = allowedModules[0] ?? "dashboard";
  const safeMod = allowedModules.includes(mod) ? mod : fallbackModule;

  const go = (m: Module) => {
    if (!allowedModules.includes(m)) return;
    setMod(m);
    setMobileOpen(false);
    setShowN(false);
  };

  const render = () => {
    switch (safeMod) {
      case "dashboard": return <Dashboard />;
      case "employees": return <Employees />;
      case "qr": return <QRSystem />;
      case "attendance": return <Attendance />;
      case "leave": return <Leave />;
      case "onboarding": return <Onboarding />;
      case "inventory": return <Inventory />;
      case "suppliers": return <Suppliers />;
      case "payroll": return <Payroll />;
      case "resources": return <Resources />;
      case "reports": return <Reports />;
      case "admin": return <AdminPanelPage />;
      default: return <Dashboard />;
    }
  };

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      {mobileOpen && <div className="fixed inset-0 bg-black/60 z-40 md:hidden" onClick={() => setMobileOpen(false)} />}
      <div className={`${mobileOpen ? "translate-x-0" : "-translate-x-full"} md:translate-x-0 fixed md:relative z-50 md:z-auto transition-transform duration-300 ease-in-out`}>
        <Sidebar active={safeMod} onGo={go} collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />
      </div>
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <Header title={MOD_TITLE[safeMod]} onMenu={() => setMobileOpen(true)} notifs={notifs} showN={showN}
          onToggleN={() => setShowN(!showN)} onReadAll={() => setNotifs(p => p.map(n => ({ ...n, read: true })))} />
        <main className="flex-1 overflow-y-auto p-4 sm:p-5 md:p-6" onClick={() => showN && setShowN(false)}>
          {render()}
        </main>
      </div>
    </div>
  );
}

// ─── Root ──────────────────────────────────────────────────────────────────────
export default function App() {
  const [dark, setDark] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [allowedModules, setAllowedModules] = useState<Module[]>([]);
  const [authReady, setAuthReady] = useState(false);
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const hydrateUserFromSession = useCallback(async (authUser: SupabaseAuthUser | null) => {
    if (!authUser) {
      setUser(null);
      setAllowedModules([]);
      return;
    }

    const { data: profileData } = await supabase
      .from("profiles")
      .select("id, full_name, email, role, department, position, avatar, is_active")
      .eq("id", authUser.id)
      .maybeSingle();

    if (profileData && profileData.is_active === false) {
      await supabase.auth.signOut();
      setUser(null);
      setAllowedModules([]);
      return;
    }

    const mappedUser = mapAuthUser(authUser, (profileData as ProfileAuthRow | null) ?? null);
    setUser(mappedUser);

    const { data: permissionsData } = await supabase
      .from("role_permissions")
      .select("module_key, can_view")
      .eq("role", mappedUser.role);

    setAllowedModules(buildAllowedModules(mappedUser.role, (permissionsData ?? []) as RolePermissionAccessRow[]));
  }, []);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      await hydrateUserFromSession(data.session?.user ?? null);
      setAuthReady(true);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, session) => {
      await hydrateUserFromSession(session?.user ?? null);
      if (active) {
        setAuthReady(true);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [hydrateUserFromSession]);

  const login = useCallback(async ({ email, password }: AuthCredentials) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return error.message;
    await hydrateUserFromSession(data.user ?? null);
    return null;
  }, [hydrateUserFromSession]);

  const register = useCallback(async ({ firstName, lastName, email, password }: RegisterPayload) => {
    const fullName = [firstName.trim(), lastName.trim()].filter(Boolean).join(" ").trim();
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          first_name: firstName,
          last_name: lastName,
          full_name: fullName,
          name: fullName,
          role: "employee",
          department: "Unassigned",
          position: "",
        },
      },
    });

    if (error) {
      return { error: error.message, needsEmailConfirmation: false };
    }

    if (data.session?.user) {
      await hydrateUserFromSession(data.session.user);
    }

    return { error: null, needsEmailConfirmation: !data.session };
  }, [hydrateUserFromSession]);

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    setUser(null);
    setAllowedModules([]);
  }, []);
  const refreshAccess = useCallback(async () => {
    const { data } = await supabase.auth.getUser();
    await hydrateUserFromSession(data.user ?? null);
  }, [hydrateUserFromSession]);
  useEffect(() => {
    const handleAccessRefresh = () => {
      void refreshAccess();
    };

    window.addEventListener(ACCESS_REFRESH_EVENT, handleAccessRefresh);
    return () => window.removeEventListener(ACCESS_REFRESH_EVENT, handleAccessRefresh);
  }, [refreshAccess]);
  const toggle = useCallback(() => setDark(d => !d), []);
  const authValue = useMemo(() => ({ user, allowedModules, authReady, refreshAccess, login, register, logout }), [user, allowedModules, authReady, refreshAccess, login, register, logout]);
  return (
    <ThemeCtx.Provider value={{ dark, toggle }}>
      <AuthCtx.Provider value={authValue}>
        {authReady ? (
          user ? <HrisDataProvider><Shell /></HrisDataProvider> : <Login />
        ) : (
          <div className="min-h-screen flex items-center justify-center bg-background text-foreground">
            <div className="flex items-center gap-3 text-sm font-medium">
              <RefreshCw size={16} className="animate-spin text-[#1F3C88] dark:text-[#FDB913]" />
              Restoring your session...
            </div>
          </div>
        )}
      </AuthCtx.Provider>
    </ThemeCtx.Provider>
  );
}
