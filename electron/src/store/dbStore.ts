import { create } from "zustand";
import axios from "axios";
import apiClient from "../api/client";
import type { PinnedCollection } from "../types/electron";

export interface CollectionInfo {
  name: string;
  count: number;
  size: number;
}

interface CollectionMetaEntry {
  name?: string;
  collectionName?: string;
  totalDocuments?: number;
  count?: number;
  size?: number;
}

interface CollectionSizeEntry {
  collectionName?: string;
  folderPath?: string;
  fileCount?: number;
  size?: number;
}

export interface DbState {
  databases: string[];
  collectionsMap: Record<string, CollectionInfo[]>;
  loadingCollections: Record<string, boolean>;
  pinnedCollections: PinnedCollection[];
  expandedDbs: Record<string, boolean>;
  selectedDatabase: string;
  selectedCollection: string;
  activeTab: string;
  loadingTree: boolean;
  treeError: string | null;

  loadPinnedCollections: () => Promise<void>;
  togglePinCollection: (dbName: string, collName: string) => Promise<void>;
  setSelectedDatabase: (dbName: string) => void;
  setSelectedCollection: (dbName: string, collName: string) => void;
  setActiveTab: (tab: string) => void;
  toggleDbExpanded: (dbName: string) => void;
  fetchDatabases: () => Promise<string[]>;
  fetchCollections: (dbName: string, force?: boolean) => Promise<CollectionInfo[]>;
  addDatabaseLocally: (dbName: string) => void;
  removeDatabaseLocally: (dbName: string) => void;
  addCollectionLocally: (dbName: string, collName: string) => void;
  removeCollectionLocally: (dbName: string, collName: string) => void;
}

// Module-level cache to deduplicate in-flight requests and prevent race conditions
const inflightFetches = new Map<string, Promise<CollectionInfo[]>>();
let inflightDatabaseFetch: Promise<string[]> | null = null;

function formatCollectionsFromResponse(data: Record<string, unknown>): CollectionInfo[] {
  const collList = Array.isArray(data.ListOfCollections) ? (data.ListOfCollections as string[]) : [];
  const metaStatus = Array.isArray(data.collectionMetaStatus) ? (data.collectionMetaStatus as CollectionMetaEntry[]) : [];
  const sizeMap = Array.isArray(data.CollectionSizeMap) ? (data.CollectionSizeMap as CollectionSizeEntry[]) : [];

  return collList.map((collName) => {
    const meta = metaStatus.find((m) => m.name === collName || m.collectionName === collName) || {};
    const sizeEntry =
      sizeMap.find(
        (s) => s.collectionName === collName || s.folderPath === collName || s.folderPath?.endsWith(`/${collName}`)
      ) || {};
    return {
      name: collName,
      count: sizeEntry.fileCount ?? meta.totalDocuments ?? meta.count ?? 0,
      size: sizeEntry.size ?? meta.size ?? 0,
    };
  });
}

export const useDbStore = create<DbState>((set, get) => ({
  databases: [],
  collectionsMap: {},
  loadingCollections: {},
  pinnedCollections: [],
  expandedDbs: {},
  selectedDatabase: "",
  selectedCollection: "",
  activeTab: "documents",
  loadingTree: false,
  treeError: null,

  loadPinnedCollections: async () => {
    if (window.electronAPI?.store?.getPinnedCollections) {
      try {
        const list = await window.electronAPI.store.getPinnedCollections();
        set({ pinnedCollections: list || [] });
      } catch (err) {
        console.error("Failed to load pinned collections:", err);
      }
    }
  },

  togglePinCollection: async (dbName, collName) => {
    if (!dbName || !collName) return;
    if (window.electronAPI?.store?.togglePinCollection) {
      try {
        const res = await window.electronAPI.store.togglePinCollection({ dbName, collName });
        if (res?.list) {
          set({ pinnedCollections: res.list });
        }
      } catch (err) {
        console.error("Failed to toggle pin collection:", err);
      }
    }
  },

  setSelectedDatabase: (dbName) => {
    if (!dbName) return;
    if (get().selectedDatabase === dbName && !get().selectedCollection) return;

    set({ selectedDatabase: dbName, selectedCollection: "" });
    void get().fetchCollections(dbName);
  },

  setSelectedCollection: (dbName, collName) => {
    set({
      selectedDatabase: dbName,
      selectedCollection: collName,
    });
  },

  setActiveTab: (tab) => set({ activeTab: tab }),

  toggleDbExpanded: (dbName) => {
    const isCurrentlyExpanded = !!get().expandedDbs[dbName];
    set({
      expandedDbs: {
        ...get().expandedDbs,
        [dbName]: !isCurrentlyExpanded,
      },
    });

    if (!isCurrentlyExpanded && !get().collectionsMap[dbName]) {
      void get().fetchCollections(dbName);
    }
  },

  fetchDatabases: () => {
    if (inflightDatabaseFetch) return inflightDatabaseFetch;

    const request = (async (): Promise<string[]> => {
      try {
        set({ loadingTree: true, treeError: null });
        const res = await apiClient.get<{ data?: { ListOfDatabases?: string[] } }>("/api/db/databases");
        const data = res.data?.data || {};
        const list = Array.isArray(data.ListOfDatabases) ? data.ListOfDatabases : [];
        set({ databases: list, loadingTree: false });
        void get().loadPinnedCollections();

        if (list.length > 0 && !get().selectedDatabase) {
          set({
            selectedDatabase: list[0],
            selectedCollection: "",
          });
        }

        if (list.length > 0) {
          void Promise.all(
            list.map(async (db) => {
              try {
                const collRes = await apiClient.get<{ data?: Record<string, unknown> }>(
                  `/api/collection/all/?databaseName=${encodeURIComponent(db)}`
                );
                const formatted = formatCollectionsFromResponse(collRes.data?.data || {});
                return { db, formatted };
              } catch {
                return { db, formatted: [] as CollectionInfo[] };
              }
            })
          ).then((results) => {
            const newMap = { ...get().collectionsMap };
            for (const { db, formatted } of results) {
              newMap[db] = formatted;
            }
            set({ collectionsMap: newMap });
          });
        }

        return list;
      } catch (err) {
        console.error("Failed to load databases:", err);
        const msg =
          axios.isAxiosError(err) && err.response?.data && typeof err.response.data === "object" && "message" in err.response.data
            ? String((err.response.data as { message?: unknown }).message)
            : "Failed to load databases";
        set({
          loadingTree: false,
          treeError: msg,
        });
        return [];
      }
    })();

    inflightDatabaseFetch = request.finally(() => {
      inflightDatabaseFetch = null;
    });
    return inflightDatabaseFetch;
  },

  fetchCollections: async (dbName, force = false) => {
    if (!dbName) return [];

    if (!force && inflightFetches.has(dbName)) {
      return inflightFetches.get(dbName) as Promise<CollectionInfo[]>;
    }

    if (!get().collectionsMap[dbName]) {
      set((state) => ({
        loadingCollections: { ...state.loadingCollections, [dbName]: true },
      }));
    }

    const fetchPromise = (async (): Promise<CollectionInfo[]> => {
      try {
        const res = await apiClient.get<{ data?: Record<string, unknown> }>(
          `/api/collection/all/?databaseName=${encodeURIComponent(dbName)}`
        );
        const formatted = formatCollectionsFromResponse(res.data?.data || {});

        set((state) => ({
          collectionsMap: {
            ...state.collectionsMap,
            [dbName]: formatted,
          },
          loadingCollections: {
            ...state.loadingCollections,
            [dbName]: false,
          },
        }));

        return formatted;
      } catch (err) {
        console.error(`Failed to fetch collections for ${dbName}:`, err);
        set((state) => ({
          collectionsMap: {
            ...state.collectionsMap,
            [dbName]: state.collectionsMap[dbName] || [],
          },
          loadingCollections: {
            ...state.loadingCollections,
            [dbName]: false,
          },
        }));
        return [];
      } finally {
        inflightFetches.delete(dbName);
      }
    })();

    inflightFetches.set(dbName, fetchPromise);
    return fetchPromise;
  },

  addDatabaseLocally: (dbName) => {
    const list = Array.from(new Set([...get().databases, dbName]));
    set({
      databases: list,
      selectedDatabase: dbName,
      selectedCollection: "",
      expandedDbs: { ...get().expandedDbs, [dbName]: true },
      collectionsMap: { ...get().collectionsMap, [dbName]: [] },
    });
  },

  removeDatabaseLocally: (dbName) => {
    const updated = get().databases.filter((d) => d !== dbName);
    const newCollectionsMap = { ...get().collectionsMap };
    delete newCollectionsMap[dbName];

    set({
      databases: updated,
      collectionsMap: newCollectionsMap,
      selectedDatabase: updated[0] || "",
      selectedCollection: "",
    });
  },

  addCollectionLocally: (dbName, collName) => {
    const current = get().collectionsMap[dbName] || [];
    const updated = [...current.filter((c) => c.name !== collName), { name: collName, count: 0, size: 0 }];
    set({
      collectionsMap: {
        ...get().collectionsMap,
        [dbName]: updated,
      },
      selectedDatabase: dbName,
      selectedCollection: collName,
    });
  },

  removeCollectionLocally: (dbName, collName) => {
    const current = get().collectionsMap[dbName] || [];
    const updated = current.filter((c) => c.name !== collName);
    set({
      collectionsMap: {
        ...get().collectionsMap,
        [dbName]: updated,
      },
      selectedCollection: updated[0]?.name || "",
    });
  },
}));
