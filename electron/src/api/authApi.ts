import type { AxiosResponse } from "axios";
import apiClient from "./client";
import { useConnectionStore } from "../store/connectionStore";
import type { ExportDatabaseResult } from "../types/electron";

export interface LoginCredentials {
  username: string;
  password: string;
}

export interface PingResult extends AxiosResponse<Record<string, unknown>> {
  latency: number;
  success: boolean;
  version?: string;
}

export interface LoginResult extends AxiosResponse {
  username?: string;
  role?: string;
  permissions?: string[];
  mustChangePassword?: boolean;
  [key: string]: unknown;
}

const authApi = {
  ping: async (targetBaseUrl?: string): Promise<PingResult> => {
    const start = performance.now();
    const url = targetBaseUrl ? `${targetBaseUrl.replace(/\/+$/, "")}/api/health` : "/api/health";
    const res = await apiClient.get<Record<string, unknown>>(url);
    const latency = Math.max(1, Math.round(performance.now() - start));
    const resultObj = { latency, success: true, ...(res.data || {}) };
    return { ...res, ...resultObj };
  },

  login: async (usernameOrObj: string | LoginCredentials, maybePassword?: string): Promise<LoginResult> => {
    let username: string;
    let password: string;
    if (typeof usernameOrObj === "object" && usernameOrObj !== null) {
      username = usernameOrObj.username;
      password = usernameOrObj.password;
    } else {
      username = usernameOrObj;
      password = maybePassword ?? "";
    }
    const res = await apiClient.post<{ data?: Record<string, unknown> }>("/api/auth/login", { username, password });
    const userData = res.data?.data || {};
    return { ...res, ...userData } as LoginResult;
  },

  logout: () => apiClient.post("/api/auth/logout"),
  fetchMe: () => apiClient.get("/api/auth/me"),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiClient.patch("/api/auth/change-password", { currentPassword, newPassword }),

  listUsers: () => apiClient.get("/api/auth/users"),
  createUser: (username: string, password: string, role: string) =>
    apiClient.post("/api/auth/users", { username, password, role }),
  updateUserRole: (username: string, role: string) =>
    apiClient.patch(`/api/auth/users/${encodeURIComponent(username)}/role`, { role }),
  resetUserPassword: (username: string, newPassword: string) =>
    apiClient.patch(`/api/auth/users/${encodeURIComponent(username)}/reset-password`, { newPassword }),
  deleteUser: (username: string) => apiClient.delete(`/api/auth/users/${encodeURIComponent(username)}`),

  listRoles: () => apiClient.get("/api/auth/roles"),
  createRole: (roleName: string, permissions: string[]) =>
    apiClient.post("/api/auth/roles", { roleName, permissions }),
  listPermissions: () => apiClient.get("/api/auth/roles/permissions"),

  checkHealth: (targetBaseUrl?: string) => authApi.ping(targetBaseUrl),

  exportDatabase: async (dbName: string): Promise<ExportDatabaseResult> => {
    const baseUrl = useConnectionStore.getState().getBaseUrl();

    if (typeof window !== "undefined" && window.electronAPI?.exportDatabase) {
      return window.electronAPI.exportDatabase(dbName, baseUrl);
    }

    const response = await apiClient.get<Blob>("/api/db/export-database/", {
      params: { dbName },
      responseType: "blob",
    });

    const disposition = String(response.headers["content-disposition"] || "");
    const match = disposition.match(/filename="(.+)"/);
    const downloadName = match ? match[1] : `${dbName}.tar.gz`;

    const url = window.URL.createObjectURL(
      new Blob([response.data], {
        type: String(response.headers["content-type"] || "application/gzip"),
      })
    );
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", downloadName);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);

    return { canceled: false, success: true, filePath: downloadName };
  },
};

export default authApi;
