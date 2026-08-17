import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Link2,
  RefreshCw,
  Save,
  Settings,
  Shield,
  UserCog,
  Users,
} from "lucide-react";

import { ACCESS_REFRESH_EVENT } from "@/app/authAccess";
import { supabase } from "@/utils/supabase/client";

type AdminTab = "users" | "roles" | "settings" | "audit";
type Role = "super_admin" | "hr_manager" | "department_head" | "employee";

type ProfileRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  role: Role;
  department: string | null;
  position: string | null;
  avatar: string | null;
  is_active: boolean;
  updated_at?: string | null;
};

type EmployeeRow = {
  id: string;
  employee_number: string;
  auth_user_id: string | null;
  first_name: string;
  last_name: string;
  full_name: string | null;
  department: string | null;
  position: string | null;
  status: string;
};

type UserManagementRow = {
  profileId: string;
  name: string;
  email: string;
  role: Role;
  department: string;
  position: string;
  isActive: boolean;
  lastActive: string;
  linkedEmployeeId: string | null;
  linkedEmployeeNumber: string | null;
  linkedEmployeeName: string | null;
};

type RolePermissionRow = {
  id?: string;
  role: Role;
  module_key: string;
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_approve: boolean;
  can_export: boolean;
  can_delete: boolean;
};

type SystemSettingRow = {
  id?: string;
  setting_group: string;
  setting_key: string;
  setting_value: unknown;
  description: string | null;
  is_public: boolean;
};

type AuditLogRow = {
  id: string;
  actor_user_id: string | null;
  actor_role: string | null;
  action: string;
  module_key: string;
  target_table: string | null;
  target_id: string | null;
  details: unknown;
  ip_address: string | null;
  action_result: string;
  created_at: string;
};

const ROLE_OPTIONS: Role[] = ["super_admin", "hr_manager", "department_head", "employee"];
const MODULE_OPTIONS = ["employees", "attendance", "leave", "onboarding", "inventory", "reports", "admin_panel", "resources"];
const PERMISSION_KEYS = ["can_view", "can_create", "can_edit", "can_approve", "can_export", "can_delete"] as const;
type PermissionKey = typeof PERMISSION_KEYS[number];

function cardTone(isActive: boolean) {
  return isActive
    ? "border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/50 dark:bg-emerald-950/20"
    : "border-red-200 bg-red-50/30 dark:border-red-900/50 dark:bg-red-950/20";
}

function badgeTone(tone: "active" | "inactive" | "role" | "info" | "error") {
  const map = {
    active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300",
    inactive: "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300",
    role: "bg-sky-100 text-sky-700 dark:bg-sky-900/30 dark:text-sky-300",
    info: "bg-muted text-muted-foreground",
    error: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300",
  };

  return `inline-flex items-center rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide ${map[tone]}`;
}

function prettyLabel(value: string) {
  return value
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function relativeTime(value: string | null | undefined) {
  if (!value) return "No activity yet";
  return new Date(value).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function initials(name: string) {
  const result = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

  return result || "HS";
}

function noteFromError(label: string, error: { code?: string; message?: string } | null) {
  if (!error) return null;
  if (error.code === "42P01") return `${label} is not in the current schema yet. Run the admin migration SQL first to enable this admin module.`;
  if (error.code === "42703") return `${label} is missing one or more expected columns for this admin screen.`;
  if (error.code === "42883") return `${label} function is not migrated yet, so this action still needs the admin RPC setup.`;
  return `${label}: ${error.message ?? "Unknown Supabase error."}`;
}

function SectionCard({ title, subtitle, actions, children }: { title: string; subtitle: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 md:flex-row md:items-center md:justify-between">
        <div>
          <h3 className="font-['Outfit'] text-base font-bold text-foreground">{title}</h3>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {actions}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

export default function AdminPanelPage() {
  const [tab, setTab] = useState<AdminTab>("users");
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [schemaNotes, setSchemaNotes] = useState<string[]>([]);
  const [profiles, setProfiles] = useState<ProfileRow[]>([]);
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [rolePermissions, setRolePermissions] = useState<RolePermissionRow[]>([]);
  const [systemSettings, setSystemSettings] = useState<SystemSettingRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [userDrafts, setUserDrafts] = useState<Record<string, { role: Role; department: string; position: string; employeeId: string }>>({});
  const [settingsDrafts, setSettingsDrafts] = useState<Record<string, string>>({});
  const [missingAdminTables, setMissingAdminTables] = useState<string[]>([]);

  const loadAdminData = async () => {
    setLoading(true);
    setErrorMessage("");
    setStatusMessage("");

    const nextNotes: string[] = [];

    const [
      profilesResult,
      employeesResult,
      permissionsResult,
      settingsResult,
      auditResult,
    ] = await Promise.all([
      supabase.from("profiles").select("id, full_name, email, role, department, position, avatar, is_active, updated_at").order("created_at", { ascending: false }),
      supabase.from("employees").select("id, employee_number, auth_user_id, first_name, last_name, full_name, department, position, status").order("created_at", { ascending: false }),
      supabase.from("role_permissions").select("id, role, module_key, can_view, can_create, can_edit, can_approve, can_export, can_delete").order("role").order("module_key"),
      supabase.from("system_settings").select("id, setting_group, setting_key, setting_value, description, is_public").order("setting_group").order("setting_key"),
      supabase.from("audit_logs").select("id, actor_user_id, actor_role, action, module_key, target_table, target_id, details, ip_address, action_result, created_at").order("created_at", { ascending: false }).limit(40),
    ]);

    const profilesNote = noteFromError("profiles", profilesResult.error);
    const employeesNote = noteFromError("employees", employeesResult.error);
    const permissionsNote = noteFromError("role_permissions", permissionsResult.error);
    const settingsNote = noteFromError("system_settings", settingsResult.error);
    const auditNote = noteFromError("audit_logs", auditResult.error);

    [profilesNote, employeesNote, permissionsNote, settingsNote, auditNote].forEach((note) => {
      if (note) nextNotes.push(note);
    });

    setMissingAdminTables([
      permissionsResult.error?.code === "42P01" ? "role_permissions" : "",
      settingsResult.error?.code === "42P01" ? "system_settings" : "",
      auditResult.error?.code === "42P01" ? "audit_logs" : "",
    ].filter(Boolean));

    if (profilesResult.error || employeesResult.error) {
      setErrorMessage("The admin page could not load the core user records from Supabase. Check the current schema and RLS policies first.");
    }

    const nextProfiles = (profilesResult.data ?? []) as ProfileRow[];
    const nextEmployees = (employeesResult.data ?? []) as EmployeeRow[];
    const nextPermissions = (permissionsResult.data ?? []) as RolePermissionRow[];
    const nextSettings = (settingsResult.data ?? []) as SystemSettingRow[];
    const nextAuditLogs = (auditResult.data ?? []) as AuditLogRow[];

    setProfiles(nextProfiles);
    setEmployees(nextEmployees);
    setRolePermissions(nextPermissions);
    setSystemSettings(nextSettings);
    setAuditLogs(nextAuditLogs);
    setSchemaNotes(nextNotes);

    setUserDrafts(
      Object.fromEntries(
        nextProfiles.map((profile) => {
          const linkedEmployee = nextEmployees.find((employee) => employee.auth_user_id === profile.id);
          return [profile.id, {
            role: profile.role,
            department: profile.department ?? "",
            position: profile.position ?? "",
            employeeId: linkedEmployee?.id ?? "",
          }];
        }),
      ),
    );

    setSettingsDrafts(
      Object.fromEntries(
        nextSettings.map((setting) => [
          `${setting.setting_group}:${setting.setting_key}`,
          JSON.stringify(setting.setting_value ?? {}, null, 2),
        ]),
      ),
    );

    setLoading(false);
  };

  useEffect(() => {
    void loadAdminData();
  }, []);

  const userRows = useMemo<UserManagementRow[]>(() => {
    return profiles.map((profile) => {
      const linkedEmployee = employees.find((employee) => employee.auth_user_id === profile.id) ?? null;
      return {
        profileId: profile.id,
        name: profile.full_name?.trim() || linkedEmployee?.full_name?.trim() || "Unnamed User",
        email: profile.email ?? "",
        role: profile.role,
        department: profile.department ?? linkedEmployee?.department ?? "Unassigned",
        position: profile.position ?? linkedEmployee?.position ?? "Unassigned",
        isActive: profile.is_active,
        lastActive: relativeTime(profile.updated_at),
        linkedEmployeeId: linkedEmployee?.id ?? null,
        linkedEmployeeNumber: linkedEmployee?.employee_number ?? null,
        linkedEmployeeName: linkedEmployee?.full_name ?? (`${linkedEmployee?.first_name ?? ""} ${linkedEmployee?.last_name ?? ""}`.trim() || null),
      };
    });
  }, [employees, profiles]);

  const groupedSettings = useMemo(() => {
    const bucket = new Map<string, SystemSettingRow[]>();
    systemSettings.forEach((setting) => {
      const list = bucket.get(setting.setting_group) ?? [];
      list.push(setting);
      bucket.set(setting.setting_group, list);
    });
    return Array.from(bucket.entries());
  }, [systemSettings]);

  const updateUserDraft = (profileId: string, patch: Partial<{ role: Role; department: string; position: string; employeeId: string }>) => {
    setUserDrafts((current) => ({
      ...current,
      [profileId]: {
        role: current[profileId]?.role ?? "employee",
        department: current[profileId]?.department ?? "",
        position: current[profileId]?.position ?? "",
        employeeId: current[profileId]?.employeeId ?? "",
        ...patch,
      },
    }));
  };

  const runUserUpdate = async (profileId: string) => {
    const draft = userDrafts[profileId];
    const profile = profiles.find((item) => item.id === profileId);
    if (!draft || !profile) return;

    setSavingKey(`user:${profileId}`);
    setErrorMessage("");
    setStatusMessage("");

    const changedRole = draft.role !== profile.role;
    const changedAssignment = draft.department !== (profile.department ?? "") || draft.position !== (profile.position ?? "");
    const linkedEmployee = employees.find((item) => item.auth_user_id === profileId);
    const changedLink = draft.employeeId !== (linkedEmployee?.id ?? "");

    let firstError: { code?: string; message?: string } | null = null;

    if (changedRole) {
      const rpcResult = await supabase.rpc("admin_set_user_role", {
        p_user_id: profileId,
        p_role: draft.role,
      });

      if (rpcResult.error?.code === "42883") {
        const fallback = await supabase.from("profiles").update({ role: draft.role }).eq("id", profileId);
        if (fallback.error) firstError = fallback.error;
      } else if (rpcResult.error) {
        firstError = rpcResult.error;
      }
    }

    if (!firstError && changedAssignment) {
      const rpcResult = await supabase.rpc("admin_update_user_assignment", {
        p_user_id: profileId,
        p_department: draft.department || null,
        p_position: draft.position || null,
      });

      if (rpcResult.error?.code === "42883") {
        const profileUpdate = await supabase.from("profiles").update({
          department: draft.department || null,
          position: draft.position || null,
        }).eq("id", profileId);

        if (profileUpdate.error) firstError = profileUpdate.error;

        if (!profileUpdate.error && linkedEmployee?.id) {
          const employeeUpdate = await supabase.from("employees").update({
            department: draft.department || null,
            position: draft.position || null,
          }).eq("id", linkedEmployee.id);

          if (employeeUpdate.error) firstError = employeeUpdate.error;
        }
      } else if (rpcResult.error) {
        firstError = rpcResult.error;
      }
    }

    if (!firstError && changedLink && draft.employeeId) {
      const rpcResult = await supabase.rpc("admin_link_auth_user_to_employee", {
        p_user_id: profileId,
        p_employee_id: draft.employeeId,
      });

      if (rpcResult.error?.code === "42883") {
        const fallback = await supabase.from("employees").update({
          auth_user_id: profileId,
        }).eq("id", draft.employeeId);

        if (fallback.error) firstError = fallback.error;
      } else if (rpcResult.error) {
        firstError = rpcResult.error;
      }
    }

    if (firstError) {
      setErrorMessage(firstError.message ?? "Failed to save user changes.");
      setSavingKey(null);
      return;
    }

    const { data: authData } = await supabase.auth.getUser();
    if (authData.user?.id === profileId) {
      window.dispatchEvent(new Event(ACCESS_REFRESH_EVENT));
      setStatusMessage("User management changes saved. Your access was refreshed for this session.");
    } else {
      setStatusMessage("User management changes saved.");
    }
    await loadAdminData();
    setSavingKey(null);
  };

  const toggleActive = async (profileId: string, currentState: boolean) => {
    setSavingKey(`toggle:${profileId}`);
    setErrorMessage("");
    setStatusMessage("");

    const rpcResult = await supabase.rpc("admin_set_account_active", {
      p_user_id: profileId,
      p_is_active: !currentState,
    });

    let error = rpcResult.error;

    if (rpcResult.error?.code === "42883") {
      const fallback = await supabase.from("profiles").update({
        is_active: !currentState,
      }).eq("id", profileId);
      error = fallback.error;
    }

    if (error) {
      setErrorMessage(error.message ?? "Failed to update account status.");
      setSavingKey(null);
      return;
    }

    setStatusMessage(`Account ${currentState ? "deactivated" : "activated"} successfully.`);
    await loadAdminData();
    setSavingKey(null);
  };

  const savePermission = async (row: RolePermissionRow) => {
    setSavingKey(`perm:${row.role}:${row.module_key}`);
    setErrorMessage("");
    setStatusMessage("");

    const { error } = await supabase.from("role_permissions").upsert(row, {
      onConflict: "role,module_key",
    });

    if (error) {
      setErrorMessage(error.message ?? "Failed to save role permissions.");
      setSavingKey(null);
      return;
    }

    const { data: authData } = await supabase.auth.getUser();
    const { data: currentProfile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", authData.user?.id ?? "")
      .maybeSingle();

    if (currentProfile?.role === row.role) {
      window.dispatchEvent(new Event(ACCESS_REFRESH_EVENT));
      setStatusMessage(`Permissions saved for ${prettyLabel(row.role)} / ${prettyLabel(row.module_key)}. Your access was refreshed for this session.`);
    } else {
      setStatusMessage(`Permissions saved for ${prettyLabel(row.role)} / ${prettyLabel(row.module_key)}.`);
    }
    await loadAdminData();
    setSavingKey(null);
  };

  const updateRolePermissionRow = (targetRow: RolePermissionRow, patch: Partial<RolePermissionRow>) => {
    setRolePermissions((current) => current.some((item) => item.role === targetRow.role && item.module_key === targetRow.module_key)
      ? current.map((item) => item.role === targetRow.role && item.module_key === targetRow.module_key ? { ...item, ...patch } : item)
      : [...current, { ...targetRow, ...patch }]);
  };

  const toggleAllPermissionsForRole = (role: Role, checked: boolean, permissionKey?: PermissionKey) => {
    const roleRows = permissionsMatrix.filter((row) => row.role === role);
    setRolePermissions((current) => {
      const next = [...current];

      roleRows.forEach((row) => {
        const index = next.findIndex((item) => item.role === row.role && item.module_key === row.module_key);
        const nextRow = permissionKey
          ? { ...row, [permissionKey]: checked }
          : {
            ...row,
            can_view: checked,
            can_create: checked,
            can_edit: checked,
            can_approve: checked,
            can_export: checked,
            can_delete: checked,
          };

        if (index >= 0) {
          next[index] = { ...next[index], ...nextRow };
        } else {
          next.push(nextRow);
        }
      });

      return next;
    });
  };

  const saveRolePermissions = async (role: Role) => {
    const roleRows = permissionsMatrix.filter((row) => row.role === role).map((row) => (
      rolePermissions.find((item) => item.role === row.role && item.module_key === row.module_key) ?? row
    ));

    setSavingKey(`perm-role:${role}`);
    setErrorMessage("");
    setStatusMessage("");

    const { error } = await supabase.from("role_permissions").upsert(roleRows, {
      onConflict: "role,module_key",
    });

    if (error) {
      setErrorMessage(error.message ?? `Failed to save permissions for ${prettyLabel(role)}.`);
      setSavingKey(null);
      return;
    }

    const { data: authData } = await supabase.auth.getUser();
    const { data: currentProfile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", authData.user?.id ?? "")
      .maybeSingle();

    if (currentProfile?.role === role) {
      window.dispatchEvent(new Event(ACCESS_REFRESH_EVENT));
      setStatusMessage(`All permissions saved for ${prettyLabel(role)}. Your access was refreshed for this session.`);
    } else {
      setStatusMessage(`All permissions saved for ${prettyLabel(role)}.`);
    }

    await loadAdminData();
    setSavingKey(null);
  };

  const saveSetting = async (setting: SystemSettingRow) => {
    const key = `${setting.setting_group}:${setting.setting_key}`;
    const rawValue = settingsDrafts[key] ?? "{}";

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawValue);
    } catch {
      setErrorMessage(`Setting ${key} must be valid JSON before saving.`);
      return;
    }

    setSavingKey(`setting:${key}`);
    setErrorMessage("");
    setStatusMessage("");

    const rpcResult = await supabase.rpc("admin_upsert_system_setting", {
      p_setting_group: setting.setting_group,
      p_setting_key: setting.setting_key,
      p_setting_value: parsed,
      p_description: setting.description,
      p_is_public: setting.is_public,
    });

    let error = rpcResult.error;

    if (rpcResult.error?.code === "42883") {
      const fallback = await supabase.from("system_settings").upsert({
        setting_group: setting.setting_group,
        setting_key: setting.setting_key,
        setting_value: parsed,
        description: setting.description,
        is_public: setting.is_public,
      }, {
        onConflict: "setting_group,setting_key",
      });
      error = fallback.error;
    }

    if (error) {
      setErrorMessage(error.message ?? "Failed to save system setting.");
      setSavingKey(null);
      return;
    }

    setStatusMessage(`Saved setting ${key}.`);
    await loadAdminData();
    setSavingKey(null);
  };

  const permissionsMatrix = useMemo(() => {
    const matrix: RolePermissionRow[] = [];
    ROLE_OPTIONS.forEach((role) => {
      MODULE_OPTIONS.forEach((moduleKey) => {
        const found = rolePermissions.find((item) => item.role === role && item.module_key === moduleKey);
        matrix.push(found ?? {
          role,
          module_key: moduleKey,
          can_view: false,
          can_create: false,
          can_edit: false,
          can_approve: false,
          can_export: false,
          can_delete: false,
        });
      });
    });
    return matrix;
  }, [rolePermissions]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h2 className="font-['Outfit'] text-2xl font-black text-foreground">Admin Control Center</h2>
          <p className="max-w-3xl text-sm text-muted-foreground">
            This page is mapped to the recommended backend model for `profiles`, `employees`, `role_permissions`,
            `system_settings`, and `audit_logs`. It is built for super admin governance, not daily HR operations.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAdminData()}
          className="inline-flex items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 py-2 text-sm font-semibold text-foreground transition-colors hover:bg-muted"
        >
          <RefreshCw size={14} />
          Refresh Admin Data
        </button>
      </div>

      {schemaNotes.length > 0 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/40 dark:bg-amber-950/20">
          <div className="mb-2 flex items-center gap-2 text-amber-700 dark:text-amber-300">
            <AlertCircle size={15} />
            <p className="text-sm font-semibold">Migration notes</p>
          </div>
          <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-200">
            {schemaNotes.map((note) => (
              <li key={note}>- {note}</li>
            ))}
          </ul>
        </div>
      )}

      {missingAdminTables.length > 0 && (
        <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4 dark:border-sky-900/40 dark:bg-sky-950/20">
          <div className="mb-2 flex items-center gap-2 text-sky-700 dark:text-sky-300">
            <Shield size={15} />
            <p className="text-sm font-semibold">Current schema coverage</p>
          </div>
          <p className="text-xs leading-relaxed text-sky-800 dark:text-sky-200">
            Your current Supabase schema already supports the `User Management` part of the admin panel through `profiles` and `employees`.
            The remaining admin modules need these new tables migrated first: {missingAdminTables.join(", ")}.
          </p>
        </div>
      )}

      {errorMessage && (
        <div className="rounded-2xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/20 dark:text-red-300">
          {errorMessage}
        </div>
      )}

      {statusMessage && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 text-sm text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/20 dark:text-emerald-300">
          {statusMessage}
        </div>
      )}

      <div className="flex flex-wrap gap-2 rounded-2xl border border-border bg-card p-1.5 shadow-sm">
        {[
          { id: "users" as const, label: "User Management", icon: Users },
          { id: "roles" as const, label: "Role & Permissions", icon: Shield },
          { id: "settings" as const, label: "System Settings", icon: Settings },
          { id: "audit" as const, label: "Audit Logs", icon: Activity },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-colors ${
              tab === item.id
                ? "bg-[#1F3C88] text-white shadow-sm"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <item.icon size={14} />
            {item.label}
          </button>
        ))}
      </div>

      {loading ? (
        <SectionCard title="Loading admin data" subtitle="Pulling your current Supabase records for the admin panel.">
          <div className="flex items-center gap-3 text-sm text-muted-foreground">
            <RefreshCw size={15} className="animate-spin" />
            Loading profiles, employees, permissions, settings, and audit logs...
          </div>
        </SectionCard>
      ) : null}

      {!loading && tab === "users" && (
        <SectionCard
          title="User Management"
          subtitle="Activate or deactivate accounts, align department and position, assign roles, and link auth users to employee records."
          actions={<span className={badgeTone("info")}>{userRows.length} user accounts</span>}
        >
          <div className="space-y-4">
            {userRows.map((row) => {
              const draft = userDrafts[row.profileId];

              return (
                <div key={row.profileId} className={`rounded-2xl border p-4 ${cardTone(row.isActive)}`}>
                  <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                    <div className="flex items-start gap-3">
                      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#1F3C88] text-sm font-bold text-white">
                        {initials(row.name)}
                      </div>
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold text-foreground">{row.name}</p>
                          <span className={badgeTone("role")}>{prettyLabel(row.role)}</span>
                          <span className={badgeTone(row.isActive ? "active" : "inactive")}>
                            {row.isActive ? "Active" : "Inactive"}
                          </span>
                        </div>
                        <p className="text-sm text-muted-foreground">{row.email || "No email in profile"}</p>
                        <p className="text-xs text-muted-foreground">
                          Last activity: {row.lastActive}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Linked employee: {row.linkedEmployeeNumber ? `${row.linkedEmployeeNumber} - ${row.linkedEmployeeName}` : "Not linked"}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void toggleActive(row.profileId, row.isActive)}
                      disabled={savingKey === `toggle:${row.profileId}`}
                      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold text-white transition-colors ${
                        row.isActive ? "bg-red-600 hover:bg-red-700" : "bg-emerald-600 hover:bg-emerald-700"
                      } disabled:opacity-60`}
                    >
                      {savingKey === `toggle:${row.profileId}` ? <RefreshCw size={14} className="animate-spin" /> : row.isActive ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
                      {row.isActive ? "Deactivate Account" : "Activate Account"}
                    </button>
                  </div>

                  <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                    <label className="space-y-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Role</span>
                      <select
                        value={draft?.role ?? row.role}
                        onChange={(event) => updateUserDraft(row.profileId, { role: event.target.value as Role })}
                        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-[#1F3C88]/20"
                      >
                        {ROLE_OPTIONS.map((role) => (
                          <option key={role} value={role}>{prettyLabel(role)}</option>
                        ))}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Department</span>
                      <input
                        value={draft?.department ?? row.department}
                        onChange={(event) => updateUserDraft(row.profileId, { department: event.target.value })}
                        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-[#1F3C88]/20"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Position</span>
                      <input
                        value={draft?.position ?? row.position}
                        onChange={(event) => updateUserDraft(row.profileId, { position: event.target.value })}
                        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-[#1F3C88]/20"
                      />
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Link Employee Record</span>
                      <select
                        value={draft?.employeeId ?? ""}
                        onChange={(event) => updateUserDraft(row.profileId, { employeeId: event.target.value })}
                        className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none transition focus:ring-2 focus:ring-[#1F3C88]/20"
                      >
                        <option value="">No linked employee</option>
                        {employees.map((employee) => (
                          <option key={employee.id} value={employee.id}>
                            {employee.employee_number} - {employee.full_name || `${employee.first_name} ${employee.last_name}`}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void runUserUpdate(row.profileId)}
                      disabled={savingKey === `user:${row.profileId}`}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#1F3C88] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#162d6b] disabled:opacity-60"
                    >
                      {savingKey === `user:${row.profileId}` ? <RefreshCw size={14} className="animate-spin" /> : <Save size={14} />}
                      Save User Changes
                    </button>
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                      <Link2 size={12} />
                      Maps to `profiles`, `employees`, and the admin RPC functions.
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>
      )}

      {!loading && tab === "roles" && (
        <SectionCard
          title="Role & Permissions"
          subtitle="Define what each role can view, create, edit, approve, export, or delete per module."
          actions={<span className={badgeTone("info")}>{permissionsMatrix.length} role-module rules</span>}
        >
          {missingAdminTables.includes("role_permissions") && (
            <div className="mb-5 rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
              This section is waiting for the `role_permissions` table migration. After that table is created, this matrix will become live.
            </div>
          )}
          <div className="space-y-5">
            {ROLE_OPTIONS.map((role) => (
              <div key={role} className="rounded-2xl border border-border">
                <div className="border-b border-border px-4 py-3">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="flex items-center gap-2">
                      <UserCog size={14} className="text-[#1F3C88]" />
                      <p className="font-semibold text-foreground">{prettyLabel(role)}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => toggleAllPermissionsForRole(role, true)}
                        className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                      >
                        Check All
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleAllPermissionsForRole(role, false)}
                        className="rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                      >
                        Clear All
                      </button>
                      <button
                        type="button"
                        onClick={() => void saveRolePermissions(role)}
                        disabled={savingKey === `perm-role:${role}`}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#1F3C88] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#162d6b] disabled:opacity-60"
                      >
                        {savingKey === `perm-role:${role}` ? <RefreshCw size={12} className="animate-spin" /> : <Save size={12} />}
                        Save Role
                      </button>
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead className="bg-muted/40">
                      <tr>
                        <th className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Module</th>
                        {PERMISSION_KEYS.map((key) => (
                          <th key={key} className="px-3 py-3 text-center text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                            <div className="flex flex-col items-center gap-2">
                              <span>{key.replace("can_", "")}</span>
                              <input
                                type="checkbox"
                                checked={permissionsMatrix.filter((row) => row.role === role).every((row) => row[key])}
                                onChange={(event) => toggleAllPermissionsForRole(role, event.target.checked, key)}
                                className="h-4 w-4 rounded border-border"
                                title={`Toggle all ${key.replace("can_", "")} permissions for ${prettyLabel(role)}`}
                              />
                            </div>
                          </th>
                        ))}
                        <th className="px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Save</th>
                      </tr>
                    </thead>
                    <tbody>
                      {permissionsMatrix.filter((row) => row.role === role).map((row) => (
                        <tr key={`${row.role}:${row.module_key}`} className="border-t border-border">
                          <td className="px-4 py-3 font-medium text-foreground">{prettyLabel(row.module_key)}</td>
                          {PERMISSION_KEYS.map((permissionKey) => (
                            <td key={permissionKey} className="px-3 py-3 text-center">
                              <input
                                type="checkbox"
                                checked={row[permissionKey]}
                                onChange={(event) => {
                                  updateRolePermissionRow(row, { [permissionKey]: event.target.checked });
                                }}
                                className="h-4 w-4 rounded border-border"
                              />
                            </td>
                          ))}
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => void savePermission(rolePermissions.find((item) => item.role === row.role && item.module_key === row.module_key) ?? row)}
                              disabled={savingKey === `perm:${row.role}:${row.module_key}`}
                              className="inline-flex items-center gap-2 rounded-lg border border-border bg-background px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-muted disabled:opacity-60"
                            >
                              {savingKey === `perm:${row.role}:${row.module_key}` ? <RefreshCw size={12} className="animate-spin" /> : <Save size={12} />}
                              Save
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {!loading && tab === "settings" && (
        <SectionCard
          title="System Settings"
          subtitle="Manage company profile, attendance rules, leave defaults, notification rules, and security settings."
          actions={<span className={badgeTone("info")}>{systemSettings.length} configuration rows</span>}
        >
          {missingAdminTables.includes("system_settings") && (
            <div className="mb-5 rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
              This section is waiting for the `system_settings` table migration. Your current schema does not store admin configuration yet.
            </div>
          )}
          <div className="grid gap-4 xl:grid-cols-2">
            {groupedSettings.map(([group, settings]) => (
              <div key={group} className="rounded-2xl border border-border">
                <div className="border-b border-border px-4 py-3">
                  <p className="font-semibold text-foreground">{prettyLabel(group)}</p>
                </div>
                <div className="space-y-4 p-4">
                  {settings.map((setting) => {
                    const key = `${setting.setting_group}:${setting.setting_key}`;

                    return (
                      <div key={key} className="rounded-xl border border-border bg-background p-3">
                        <div className="mb-2 flex items-center justify-between gap-3">
                          <div>
                            <p className="text-sm font-semibold text-foreground">{prettyLabel(setting.setting_key)}</p>
                            <p className="text-xs text-muted-foreground">{setting.description || "No description provided."}</p>
                          </div>
                          <span className={badgeTone(setting.is_public ? "active" : "info")}>
                            {setting.is_public ? "Public" : "Private"}
                          </span>
                        </div>
                        <textarea
                          value={settingsDrafts[key] ?? "{}"}
                          onChange={(event) => setSettingsDrafts((current) => ({ ...current, [key]: event.target.value }))}
                          className="min-h-40 w-full rounded-xl border border-border bg-card px-3 py-2 font-mono text-xs text-foreground outline-none transition focus:ring-2 focus:ring-[#1F3C88]/20"
                        />
                        <div className="mt-3 flex justify-end">
                          <button
                            type="button"
                            onClick={() => void saveSetting(setting)}
                            disabled={savingKey === `setting:${key}`}
                            className="inline-flex items-center gap-2 rounded-lg bg-[#1F3C88] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#162d6b] disabled:opacity-60"
                          >
                            {savingKey === `setting:${key}` ? <RefreshCw size={12} className="animate-spin" /> : <Save size={12} />}
                            Save Setting
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {groupedSettings.length === 0 && (
              <div className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
                No `system_settings` rows were returned. Run the admin migration seed to populate this page.
              </div>
            )}
          </div>
        </SectionCard>
      )}

      {!loading && tab === "audit" && (
        <SectionCard
          title="Audit Logs"
          subtitle="Review who changed what in the system, from which module, and when."
          actions={<span className={badgeTone("info")}>{auditLogs.length} recent entries</span>}
        >
          {missingAdminTables.includes("audit_logs") && (
            <div className="mb-5 rounded-2xl border border-dashed border-border p-4 text-sm text-muted-foreground">
              This section is waiting for the `audit_logs` table migration. Your current schema does not persist admin activity history yet.
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-muted/40">
                <tr>
                  {["When", "Actor", "Role", "Action", "Module", "Target", "Result", "IP"].map((heading) => (
                    <th key={heading} className="px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {heading}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => {
                  const actor = profiles.find((profile) => profile.id === log.actor_user_id);
                  return (
                    <tr key={log.id} className="border-t border-border">
                      <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">{relativeTime(log.created_at)}</td>
                      <td className="px-4 py-3 font-medium text-foreground">{actor?.full_name || actor?.email || log.actor_user_id || "Unknown user"}</td>
                      <td className="px-4 py-3"><span className={badgeTone("role")}>{prettyLabel(log.actor_role || "unknown")}</span></td>
                      <td className="px-4 py-3 text-foreground">{prettyLabel(log.action)}</td>
                      <td className="px-4 py-3 text-muted-foreground">{prettyLabel(log.module_key)}</td>
                      <td className="px-4 py-3 text-muted-foreground">{log.target_table || "n/a"}{log.target_id ? ` / ${log.target_id}` : ""}</td>
                      <td className="px-4 py-3">
                        <span className={badgeTone(log.action_result === "success" ? "active" : "error")}>
                          {prettyLabel(log.action_result)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{log.ip_address || "n/a"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {auditLogs.length === 0 && (
            <div className="rounded-2xl border border-dashed border-border p-5 text-sm text-muted-foreground">
              No audit log rows were returned. Once `audit_logs` is migrated and admin actions are routed through RPC, entries should appear here.
            </div>
          )}
        </SectionCard>
      )}
    </div>
  );
}
