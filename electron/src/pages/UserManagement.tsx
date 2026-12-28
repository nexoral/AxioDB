import { useEffect, useState } from "react";
import axios from "axios";
import { motion } from "framer-motion";
import authApi from "../api/authApi";
import { useAuthStore } from "../store/authStore";
import CreateUserModal from "../components/auth/CreateUserModal";
import CreateRoleModal from "../components/auth/CreateRoleModal";
import ResetPasswordModal from "../components/auth/ResetPasswordModal";
import { permissionLabel } from "../utils/permissionLabels";

interface UserEntry {
  username: string;
  role: string;
  mustChangePassword?: boolean;
}

interface RoleEntry {
  roleName: string;
  permissions: string[];
  isSystemRole?: boolean;
}

const cardMotion = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.28, ease: [0.2, 0.8, 0.2, 1] as const },
};

const Icon = ({ children, className = "h-4 w-4" }: { children: string; className?: string }) => (
  <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d={children} />
  </svg>
);

type MetricTone = "brand" | "green" | "violet";

const TONES: Record<MetricTone, string> = {
  brand: "bg-brand-50 text-brand-700 ring-brand-100",
  green: "bg-emerald-50 text-emerald-700 ring-emerald-100",
  violet: "bg-violet-50 text-violet-700 ring-violet-100",
};

interface AccessMetricCardProps {
  label: string;
  value: string | number;
  detail: string;
  icon: string;
  tone?: MetricTone;
}

const MetricCard = ({ label, value, detail, icon, tone = "brand" }: AccessMetricCardProps) => (
  <div className="flex min-w-0 items-center gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3 shadow-card">
    <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ${TONES[tone]}`}>
      <Icon className="h-[18px] w-[18px]">{icon}</Icon>
    </span>
    <div className="min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-slate-400">{label}</p>
      <div className="mt-0.5 flex items-baseline gap-2">
        <span className="text-lg font-semibold tracking-tight text-slate-900 tabular-nums">{value}</span>
        <span className="truncate text-xs text-slate-500">{detail}</span>
      </div>
    </div>
  </div>
);

const UserManagement = () => {
  const permissions = useAuthStore((state) => state.permissions);
  const currentUsername = useAuthStore((state) => state.username);
  const [users, setUsers] = useState<UserEntry[]>([]);
  const [roles, setRoles] = useState<RoleEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [isCreateUserOpen, setIsCreateUserOpen] = useState(false);
  const [isCreateRoleOpen, setIsCreateRoleOpen] = useState(false);
  const [resetPasswordTarget, setResetPasswordTarget] = useState<string | null>(null);

  const canCreateUser = permissions.includes("user:create");
  const canDeleteUser = permissions.includes("user:delete");
  const canUpdateUserRole = permissions.includes("user:update-role");
  const canResetPassword = permissions.includes("user:reset-password");
  const canCreateRole = permissions.includes("role:create");

  const getErrorMessage = (err: unknown, fallback: string): string =>
    axios.isAxiosError<{ message?: string }>(err) && err.response?.data?.message
      ? err.response.data.message
      : fallback;

  const loadData = async () => {
    setIsLoading(true);
    setError("");
    try {
      const [usersRes, rolesRes] = await Promise.all([authApi.listUsers(), authApi.listRoles()]);
      const usersData = (usersRes.data as { data?: UserEntry[] })?.data;
      const rolesData = (rolesRes.data as { data?: RoleEntry[] })?.data;
      setUsers(Array.isArray(usersData) ? usersData : []);
      setRoles(Array.isArray(rolesData) ? rolesData : []);
    } catch (err) {
      setError(getErrorMessage(err, "Failed to load users and roles"));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const handleRoleChange = async (username: string, newRole: string) => {
    if (username === currentUsername) return;
    try {
      await authApi.updateUserRole(username, newRole);
      await loadData();
    } catch (err) {
      setError(getErrorMessage(err, "Failed to update role"));
    }
  };

  const handleDelete = async (username: string) => {
    if (!window.confirm(`Delete user "${username}"? This cannot be undone.`)) return;
    try {
      await authApi.deleteUser(username);
      await loadData();
    } catch (err) {
      setError(getErrorMessage(err, "Failed to delete user"));
    }
  };

  const activeUsers = users.filter((user) => !user.mustChangePassword).length;
  const systemRoles = roles.filter((role) => role.isSystemRole).length;

  return (
    <div className="flex-1 overflow-y-auto bg-slate-50/70 px-5 py-6 lg:px-8 xl:px-10">
      <div className="w-full space-y-5">
        <motion.header {...cardMotion} className="relative isolate overflow-hidden rounded-2xl border border-slate-200/80 bg-white px-5 py-5 shadow-card sm:px-7 sm:py-6">
          <div className="pointer-events-none absolute inset-y-0 right-0 -z-10 w-[42%] bg-gradient-to-l from-brand-50/70 via-brand-50/25 to-transparent" />
          <div className="flex flex-wrap items-center justify-between gap-5">
            <div className="flex min-w-0 items-center gap-4">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-brand-100 bg-brand-50 text-brand-700 shadow-sm">
                <Icon className="h-6 w-6">M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z</Icon>
              </span>
              <div className="min-w-0">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-brand-700">Administration</p>
                <h1 className="text-xl font-semibold tracking-tight text-slate-900 sm:text-[22px]">Users & access</h1>
                <p className="mt-1 text-sm text-slate-500">Manage accounts, roles, and operational permissions.</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              {canCreateRole && (
                <button
                  type="button"
                  onClick={() => setIsCreateRoleOpen(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700 shadow-sm transition-all hover:border-slate-300 hover:bg-slate-50 hover:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                >
                  <Icon className="h-4 w-4">M12 3v18m9-9H3m16.24-6.24L5.76 18.24m0-12.48 12.48 12.48</Icon>
                  New role
                </button>
              )}
              {canCreateUser && (
                <button
                  type="button"
                  onClick={() => setIsCreateUserOpen(true)}
                  className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white shadow-sm transition-all hover:-translate-y-0.5 hover:bg-brand-700 hover:shadow-raised focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400 focus-visible:ring-offset-2"
                >
                  <Icon className="h-4 w-4">M12 5v14m7-7H5</Icon>
                  New user
                </button>
              )}
            </div>
          </div>
        </motion.header>

        {error && (
          <motion.div {...cardMotion} role="alert" className="flex items-center gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 shadow-card">
            <Icon className="h-5 w-5 shrink-0 text-red-500">M12 9v4m0 4h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z</Icon>
            <span>{error}</span>
          </motion.div>
        )}

        <motion.section {...cardMotion} transition={{ ...cardMotion.transition, delay: 0.04 }} aria-label="Access overview" className="grid gap-3 sm:grid-cols-3">
          <MetricCard label="Registered users" value={isLoading ? "—" : users.length} detail="accounts" icon="M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z" />
          <MetricCard label="Ready to sign in" value={isLoading ? "—" : activeUsers} detail="active accounts" tone="green" icon="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0 1 12 2.944a11.955 11.955 0 0 1-8.618 3.04A12.02 12.02 0 0 0 3 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016Z" />
          <MetricCard label="Access roles" value={isLoading ? "—" : roles.length} detail={`${systemRoles} built-in`} tone="violet" icon="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 0v18m8-13.5-16 9m0-9 16 9" />
        </motion.section>

        <motion.section {...cardMotion} transition={{ ...cardMotion.transition, delay: 0.08 }} className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 sm:px-6">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-100 text-slate-600">
                <Icon className="h-[18px] w-[18px]">M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z</Icon>
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Registered users</h2>
                <p className="mt-0.5 text-xs text-slate-500">Account status and assigned access role</p>
              </div>
              <span className="ml-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-slate-100 px-2 text-xs font-semibold tabular-nums text-slate-600">
                {isLoading ? "—" : users.length}
              </span>
            </div>
          </div>

          {isLoading ? (
            <div className="space-y-3 p-5" aria-label="Loading users" aria-busy="true">
              {[0, 1, 2].map((item) => <div key={item} className="h-12 animate-pulse rounded-lg bg-slate-100" />)}
            </div>
          ) : users.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-12 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
                <Icon className="h-6 w-6">M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2m16 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z</Icon>
              </span>
              <p className="mt-3 text-sm font-semibold text-slate-700">No users found</p>
              <p className="mt-1 text-xs text-slate-500">Create an account to grant access to this server.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-500">
                    <th className="px-5 py-3.5 sm:px-6">User</th>
                    <th className="w-[26%] px-5 py-3.5">Assigned role</th>
                    <th className="w-[26%] px-5 py-3.5">Account status</th>
                    <th className="w-[24%] px-5 py-3.5 text-right sm:px-6">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((user, index) => (
                    <motion.tr
                      key={user.username}
                      initial={{ opacity: 0, y: 5 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2, delay: Math.min(index * 0.035, 0.25) }}
                      className="group transition-colors hover:bg-brand-50/35"
                    >
                      <td className="px-5 py-4 sm:px-6">
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-100 to-brand-50 text-sm font-semibold text-brand-800 ring-1 ring-brand-100">
                            {user.username.slice(0, 1).toUpperCase()}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-medium text-slate-900">{user.username}</span>
                              {user.username === currentUsername && (
                                <span className="rounded-md bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-brand-700">You</span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-slate-400">AxioDB account</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        {canUpdateUserRole && user.username !== currentUsername ? (
                          <>
                            <label className="sr-only" htmlFor={`user-role-${user.username}`}>Role for {user.username}</label>
                            <select
                              id={`user-role-${user.username}`}
                              value={user.role}
                              onChange={(event) => void handleRoleChange(user.username, event.target.value)}
                              className="app-select h-9 min-w-36 rounded-lg px-3 text-xs font-medium text-slate-700 shadow-sm"
                            >
                              {roles.map((role) => <option key={role.roleName} value={role.roleName}>{role.roleName}</option>)}
                            </select>
                          </>
                        ) : (
                          <span className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700">{user.role}</span>
                        )}
                      </td>
                      <td className="px-5 py-4">
                        {user.mustChangePassword ? (
                          <span className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-800">
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />Password change required
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />Active
                          </span>
                        )}
                      </td>
                      <td className="px-5 py-4 text-right sm:px-6">
                        <div className="flex justify-end gap-2">
                          {canResetPassword && (
                            <button
                              type="button"
                              onClick={() => setResetPasswordTarget(user.username)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-600 shadow-sm transition-all hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"
                            >
                              <Icon className="h-3.5 w-3.5">M12 15v2m-6 4h12a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2Zm10-10V7a4 4 0 0 0-8 0v4h8Z</Icon>
                              Reset password
                            </button>
                          )}
                          {canDeleteUser && user.username !== currentUsername && (
                            <button
                              type="button"
                              onClick={() => void handleDelete(user.username)}
                              aria-label={`Delete ${user.username}`}
                              title="Delete user"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-slate-400 transition-all hover:border-red-100 hover:bg-red-50 hover:text-red-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-400"
                            >
                              <Icon className="h-4 w-4">M19 7 18.132 19.142A2 2 0 0 1 16.138 21H7.862a2 2 0 0 1-1.994-1.858L5 7m5 4v6m4-6v6M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3M4 7h16</Icon>
                            </button>
                          )}
                        </div>
                      </td>
                    </motion.tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </motion.section>

        <motion.section {...cardMotion} transition={{ ...cardMotion.transition, delay: 0.12 }} className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 px-5 py-4 sm:px-6">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-50 text-violet-700 ring-1 ring-violet-100">
                <Icon className="h-[18px] w-[18px]">M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 0v18m8-13.5-16 9m0-9 16 9</Icon>
              </span>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Roles & permissions</h2>
                <p className="mt-0.5 text-xs text-slate-500">What each role can do</p>
              </div>
              <span className="ml-1 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-slate-100 px-2 text-xs font-semibold tabular-nums text-slate-600">
                {isLoading ? "—" : roles.length}
              </span>
            </div>
            <span className="text-xs text-slate-400">{systemRoles} built-in · {Math.max(roles.length - systemRoles, 0)} custom</span>
          </div>

          {isLoading ? (
            <div className="grid gap-3 p-5 sm:grid-cols-2 2xl:grid-cols-3" aria-label="Loading roles" aria-busy="true">
              {[0, 1, 2].map((item) => <div key={item} className="h-36 animate-pulse rounded-xl bg-slate-100" />)}
            </div>
          ) : roles.length === 0 ? (
            <div className="px-6 py-12 text-center text-sm text-slate-500">No roles found.</div>
          ) : (
            <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 2xl:grid-cols-3">
              {roles.map((role, index) => (
                <motion.article
                  key={role.roleName}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.22, delay: Math.min(index * 0.045, 0.25) }}
                  className="group rounded-xl border border-slate-200/80 bg-white p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-slate-300 hover:shadow-raised"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${role.isSystemRole ? "bg-slate-100 text-slate-600" : "bg-violet-50 text-violet-700"}`}>
                        <Icon className="h-[17px] w-[17px]">M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Zm0 0v18m8-13.5-16 9m0-9 16 9</Icon>
                      </span>
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-slate-900">{role.roleName}</h3>
                        <p className="mt-0.5 text-xs text-slate-500">{role.permissions.length} permissions</p>
                      </div>
                    </div>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold ${role.isSystemRole ? "bg-slate-100 text-slate-600" : "bg-violet-50 text-violet-700 ring-1 ring-violet-100"}`}>
                      {role.isSystemRole ? "Built-in" : "Custom"}
                    </span>
                  </div>
                  <div className="mt-4 flex flex-wrap gap-1.5 border-t border-slate-100 pt-3">
                    {role.permissions.map((permission) => (
                      <span key={permission} className="rounded-md border border-slate-200/80 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 transition-colors group-hover:border-slate-200 group-hover:bg-white">
                        {permissionLabel(permission)}
                      </span>
                    ))}
                  </div>
                </motion.article>
              ))}
            </div>
          )}
        </motion.section>

        <CreateUserModal
          isOpen={isCreateUserOpen}
          onClose={() => setIsCreateUserOpen(false)}
          onUserCreated={() => void loadData()}
          roles={roles}
        />
        <CreateRoleModal
          isOpen={isCreateRoleOpen}
          onClose={() => setIsCreateRoleOpen(false)}
          onRoleCreated={() => void loadData()}
        />
        <ResetPasswordModal
          isOpen={!!resetPasswordTarget}
          username={resetPasswordTarget || ""}
          onClose={() => setResetPasswordTarget(null)}
          onPasswordReset={() => void loadData()}
        />
      </div>
    </div>
  );
};

export default UserManagement;
