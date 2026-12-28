import { create } from "zustand";

export interface SessionPayload {
  username: string;
  role: string;
  permissions?: string[];
  mustChangePassword?: boolean;
}

export interface AuthState {
  username: string | null;
  role: string | null;
  permissions: string[];
  mustChangePassword: boolean;
  isAuthenticated: boolean;
  isLoading: boolean;
  setSession: (payload: SessionPayload) => void;
  clearSession: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  username: null,
  role: null,
  permissions: [],
  mustChangePassword: false,
  isAuthenticated: false,
  isLoading: true,

  setSession: ({ username, role, permissions, mustChangePassword }) =>
    set({
      username,
      role,
      permissions: permissions || [],
      mustChangePassword: !!mustChangePassword,
      isAuthenticated: true,
      isLoading: false,
    }),

  clearSession: () =>
    set({
      username: null,
      role: null,
      permissions: [],
      mustChangePassword: false,
      isAuthenticated: false,
      isLoading: false,
    }),
}));
