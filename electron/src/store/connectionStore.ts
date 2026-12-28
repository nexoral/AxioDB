import { create } from "zustand";
import type { SavedConnection } from "../types/electron";

const MAX_LATENCY_SAMPLES = 60;

export interface LatencySample {
  timestamp: number;
  latency: number | null;
}

export interface ConnectionParams {
  protocol?: "http" | "https" | "tcp";
  host?: string;
  port?: number | string;
  username?: string;
  password?: string;
  name?: string;
  tls?: boolean;
  noAuth?: boolean;
}

export interface ConnectionState {
  protocol: "http" | "https" | "tcp";
  host: string;
  port: number | string;
  username: string;
  password: string;
  name: string;
  tls: boolean;
  noAuth: boolean;

  isConnected: boolean;
  isConnecting: boolean;
  connectionError: string | null;
  pingLatency: number | null;
  serverVersion: string | null;
  connectionSession: number;
  connectedAt: number | null;
  latencySamples: LatencySample[];

  savedConnections: SavedConnection[];
  hasSeenWelcome: boolean;
  _loaded: boolean;

  hydrate: () => Promise<void>;
  setConnectionParams: (params: ConnectionParams) => void;
  setIsConnected: (isConnected: boolean) => void;
  recordLatencySample: (session: number, latency: number | null) => void;
  setIsConnecting: (isConnecting: boolean) => void;
  setConnectionError: (connectionError: string | null) => void;
  setPingLatency: (pingLatency: number | null) => void;
  setServerVersion: (serverVersion: string | null) => void;
  setHasSeenWelcome: (hasSeenWelcome: boolean) => void;
  saveConnection: (connection: SavedConnection) => Promise<void>;
  deleteSavedConnection: (id: string) => Promise<void>;
  getBaseUrl: () => string;
  disconnect: () => void;
}

/**
 * Connection store — persisted via AxioDB embedded in the main process.
 *
 * localStorage is no longer used for saved connections or welcome state.
 * All persistence goes through IPC → main process → AxioDB files on disk.
 */

const isElectron = typeof window !== "undefined" && Boolean(window.electronAPI?.store);

/** Deduplicate connections by instance identity: name + host + port + username */
const deduplicateConnections = (list: unknown): SavedConnection[] => {
  if (!Array.isArray(list)) return [];
  const seen = new Map<string, SavedConnection>();
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const conn = raw as SavedConnection;
    const key = `${conn.name?.trim().toLowerCase() || ""}@${conn.host}:${conn.port}:${conn.username || ""}`;
    const prev = seen.get(key);
    if (!prev) {
      seen.set(key, conn);
    } else {
      seen.set(key, { ...prev, ...conn, id: prev.id || conn.id });
    }
  }
  return Array.from(seen.values());
};

/** Load saved connections from AxioDB (main process) or fallback to localStorage */
const loadSavedConnections = async (): Promise<SavedConnection[]> => {
  if (isElectron && window.electronAPI?.store) {
    try {
      const conns = await window.electronAPI.store.getConnections();
      return deduplicateConnections(conns);
    } catch {
      return [];
    }
  }
  try {
    const raw = localStorage.getItem("axiodb_saved_connections");
    return raw ? deduplicateConnections(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
};

/** Load welcome status from AxioDB (main process) or fallback to localStorage */
const loadWelcomeStatus = async (): Promise<boolean> => {
  if (isElectron && window.electronAPI?.store) {
    try {
      const val = await window.electronAPI.store.getSetting("welcome_seen");
      return val === true || val === "true";
    } catch {
      return false;
    }
  }
  try {
    return localStorage.getItem("axiodb_welcome_seen") === "true";
  } catch {
    return false;
  }
};

/** Save welcome status to AxioDB (main process) or fallback to localStorage */
const saveWelcomeStatus = async (seen: boolean): Promise<void> => {
  if (isElectron && window.electronAPI?.store) {
    try {
      await window.electronAPI.store.setSetting("welcome_seen", seen);
    } catch {
      // ignore
    }
  } else {
    try {
      localStorage.setItem("axiodb_welcome_seen", seen ? "true" : "false");
    } catch {
      // ignore
    }
  }
};

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  protocol: "http",
  host: "localhost",
  port: 27018,
  username: "admin",
  password: "",
  name: "Local Instance",
  tls: false,
  noAuth: false,

  isConnected: false,
  isConnecting: false,
  connectionError: null,
  pingLatency: null,
  serverVersion: null,
  connectionSession: 0,
  connectedAt: null,
  latencySamples: [],

  savedConnections: [],
  hasSeenWelcome: true,
  _loaded: false,

  hydrate: async () => {
    const [connections, welcomeSeen] = await Promise.all([
      loadSavedConnections(),
      loadWelcomeStatus(),
    ]);
    set({
      savedConnections: connections,
      hasSeenWelcome: welcomeSeen,
      _loaded: true,
    });
  },

  setConnectionParams: (params) => set((state) => ({ ...state, ...params })),

  setIsConnected: (isConnected) =>
    set((state) => {
      if (state.isConnected === isConnected) return state;
      return {
        isConnected,
        connectionSession: isConnected ? state.connectionSession + 1 : state.connectionSession,
        connectedAt: isConnected ? Date.now() : null,
        latencySamples: [],
        pingLatency: null,
      };
    }),

  recordLatencySample: (session, latency) =>
    set((state) => {
      if (!state.isConnected || state.connectionSession !== session) return state;
      const value = typeof latency === "number" && Number.isFinite(latency) && latency >= 0 ? latency : null;
      return {
        pingLatency: value,
        latencySamples: [...state.latencySamples, { timestamp: Date.now(), latency: value }].slice(-MAX_LATENCY_SAMPLES),
      };
    }),

  setIsConnecting: (isConnecting) => set({ isConnecting }),
  setConnectionError: (connectionError) => set({ connectionError }),
  setPingLatency: (pingLatency) => set({ pingLatency }),
  setServerVersion: (serverVersion) => set({ serverVersion }),

  setHasSeenWelcome: (hasSeenWelcome) => {
    void saveWelcomeStatus(hasSeenWelcome);
    set({ hasSeenWelcome });
  },

  saveConnection: async (connection) => {
    const current = get().savedConnections;
    const existingIndex = current.findIndex(
      (c) =>
        (connection.id && c.id === connection.id) ||
        (c.name?.trim().toLowerCase() === connection.name?.trim().toLowerCase() &&
          c.host === connection.host &&
          Number(c.port) === Number(connection.port)) ||
        (c.host === connection.host &&
          Number(c.port) === Number(connection.port) &&
          c.username === connection.username)
    );

    const targetConnection: SavedConnection = { ...connection };
    let updated: SavedConnection[];
    if (existingIndex >= 0) {
      targetConnection.id = current[existingIndex].id || targetConnection.id;
      updated = [...current];
      updated[existingIndex] = { ...current[existingIndex], ...targetConnection };
    } else {
      updated = [targetConnection, ...current];
    }

    if (isElectron && window.electronAPI?.store) {
      try {
        await window.electronAPI.store.saveConnection(targetConnection);
      } catch (err) {
        console.error("[ConnectionStore] Failed to persist connection:", err);
      }
    } else {
      try {
        localStorage.setItem("axiodb_saved_connections", JSON.stringify(updated));
      } catch {
        // ignore
      }
    }

    set({ savedConnections: updated });
  },

  deleteSavedConnection: async (id) => {
    const updated = get().savedConnections.filter((c) => c.id !== id);

    if (isElectron && window.electronAPI?.store) {
      try {
        await window.electronAPI.store.deleteConnection(id);
      } catch (err) {
        console.error("[ConnectionStore] Failed to delete connection:", err);
      }
    } else {
      try {
        localStorage.setItem("axiodb_saved_connections", JSON.stringify(updated));
      } catch {
        // ignore
      }
    }

    set({ savedConnections: updated });
  },

  getBaseUrl: () => {
    const { protocol, host, port } = get();
    return `${protocol}://${host}:${port}`;
  },

  disconnect: () => {
    if (window.electronAPI?.clearCookies) {
      void window.electronAPI.clearCookies();
    }
    get().setIsConnected(false);
    set({
      isConnecting: false,
      connectionError: null,
      pingLatency: null,
    });
  },
}));
