export interface RequestConfig {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  data?: unknown;
  params?: Record<string, unknown>;
  timeout?: number;
}

export interface NetworkResponse<T = unknown> {
  status: number;
  statusText: string;
  headers: Record<string, string | string[] | undefined>;
  data: T;
}

export interface UpdateCheckResult {
  available: boolean;
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
}

export interface SavedConnection {
  id?: string;
  name?: string;
  protocol?: "http" | "https" | "tcp";
  host: string;
  port: number | string;
  username?: string;
  password?: string;
  tls?: boolean;
  noAuth?: boolean;
  [key: string]: unknown;
}

export interface QuerySnippet {
  id?: string;
  name: string;
  query: string;
  collection?: string;
  database?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface QueryHistoryEntry {
  id?: string;
  query: string;
  collection?: string;
  database?: string;
  durationMs?: number;
  status: string;
  error?: string;
  timestamp?: string;
}

export interface AuditLogEntry {
  id?: string;
  action: string;
  database?: string;
  collection?: string;
  details?: string;
  status?: string;
  timestamp?: string;
}

export interface PerformanceSample {
  timestamp?: number | string;
  latency: number;
  storageMB?: number;
  cacheMB?: number;
}

export interface PinnedCollection {
  dbName: string;
  collName: string;
}

export interface ImportFileSelection {
  canceled: boolean;
  filePath?: string;
  fileName?: string;
  fileSize?: number;
}

export interface ExportDatabaseResult {
  canceled: boolean;
  success?: boolean;
  filePath?: string;
  error?: string;
}

export interface UploadDatabaseResult {
  success?: boolean;
  status?: number;
  data?: unknown;
  message?: string;
}

export interface ElectronStoreAPI {
  getConnections: () => Promise<SavedConnection[]>;
  saveConnection: (connection: Record<string, unknown>) => Promise<unknown>;
  deleteConnection: (id: string) => Promise<unknown>;
  getSetting: (key: string) => Promise<unknown>;
  setSetting: (key: string, value: unknown) => Promise<unknown>;
  deleteSetting: (key: string) => Promise<unknown>;

  saveQuerySnippet: (snippet: QuerySnippet) => Promise<unknown>;
  getSavedQueries: () => Promise<QuerySnippet[]>;
  deleteSavedQuery: (id: string) => Promise<unknown>;

  saveQueryHistory: (entry: QueryHistoryEntry) => Promise<unknown>;
  getQueryHistory: (limit?: number) => Promise<QueryHistoryEntry[]>;
  clearQueryHistory: () => Promise<unknown>;

  logActivity: (entry: AuditLogEntry) => Promise<unknown>;
  getAuditLogs: (limit?: number) => Promise<AuditLogEntry[]>;
  clearAuditLogs: () => Promise<unknown>;

  recordPerformanceSample: (sample: PerformanceSample) => Promise<unknown>;
  getPerformanceHistory: () => Promise<PerformanceSample[]>;

  getPinnedCollections: () => Promise<PinnedCollection[]>;
  togglePinCollection: (item: PinnedCollection) => Promise<{ list?: PinnedCollection[] } | undefined>;
}

export interface ElectronAPI {
  isElectron: boolean;
  platform: string;

  minimize: () => Promise<void>;
  maximize: () => Promise<void>;
  close: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onMaximizeChange: (callback: (isMax: boolean) => void) => () => void;

  getVersion: () => Promise<string>;
  checkForUpdate: () => Promise<UpdateCheckResult>;
  openExternal: (url: string) => Promise<void>;

  selectImportFile: () => Promise<ImportFileSelection | null>;
  readFileBuffer: (filePath: string) => Promise<ArrayBuffer | Uint8Array>;
  uploadDatabase: (filePath: string, url: string) => Promise<UploadDatabaseResult>;

  exportDatabase: (dbName: string, baseUrl: string) => Promise<ExportDatabaseResult>;

  request: <T = unknown>(config: RequestConfig) => Promise<NetworkResponse<T>>;
  clearCookies: () => Promise<void>;

  store: ElectronStoreAPI;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
