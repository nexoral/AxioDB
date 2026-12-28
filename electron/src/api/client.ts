import axios, { AxiosError, type AxiosAdapter, type AxiosResponse, type InternalAxiosRequestConfig } from "axios";
import { useConnectionStore } from "../store/connectionStore";
import { useAuthStore } from "../store/authStore";

// Capture the native adapter before main.tsx replaces axios.defaults.adapter
const fallbackAdapter: AxiosAdapter = axios.getAdapter(axios.defaults.adapter);

const sanitizeHeaders = (rawHeaders: unknown): Record<string, string> => {
  const result: Record<string, string> = {};
  if (!rawHeaders || typeof rawHeaders !== "object") return result;

  const maybeJson = rawHeaders as { toJSON?: () => Record<string, unknown> };
  const headersObj: Record<string, unknown> =
    typeof maybeJson.toJSON === "function" ? maybeJson.toJSON() : (rawHeaders as Record<string, unknown>);

  for (const [key, val] of Object.entries(headersObj)) {
    if (val !== undefined && val !== null && typeof val !== "object") {
      result[key] = String(val);
    }
  }
  return result;
};

/**
 * Strips raw URLs (e.g. http://127.0.0.1:27018/api/...) and internal route paths
 * from user-facing error messages to avoid leaking implementation details.
 */
const sanitizeErrorMessage = (msg: unknown): string => {
  if (typeof msg !== "string") return "An unexpected error occurred.";
  const sanitized = msg
    .replace(/https?:\/\/[^\s),]+/gi, "")
    .replace(/Route\s+[A-Z]+:\s*\/[^\s]+(\s+not found)?/gi, "Requested endpoint not found")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return sanitized || "An unexpected error occurred.";
};

const customIpcAdapter: AxiosAdapter = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
  if (typeof window !== "undefined" && window.electronAPI?.request) {
    let fullUrl = config.url || "";
    if (!fullUrl.startsWith("http://") && !fullUrl.startsWith("https://") && !fullUrl.startsWith("tcp://")) {
      const baseUrl = config.baseURL || useConnectionStore.getState().getBaseUrl();
      fullUrl = `${baseUrl.replace(/\/+$/, "")}/${fullUrl.replace(/^\/+/, "")}`;
    }

    try {
      const headers = sanitizeHeaders(config.headers);
      const connState = useConnectionStore.getState();
      if (connState.protocol === "tcp" && connState.tls) {
        headers["x-axiodb-tls"] = "true";
      }

      const res = await window.electronAPI.request({
        url: fullUrl,
        method: config.method || "GET",
        headers,
        data: config.data,
        params: config.params as Record<string, unknown> | undefined,
        timeout: config.timeout,
      });

      const response: AxiosResponse = {
        data: res.data,
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
        config,
        request: {},
      };

      const validate = config.validateStatus || ((status: number) => status >= 200 && status < 300);
      if (validate(res.status)) {
        return response;
      }

      const rawMessage =
        res.data && typeof res.data === "object" && "message" in res.data && res.data.message
          ? String((res.data as { message: unknown }).message)
          : `Request failed with status code ${res.status}`;
      const message = sanitizeErrorMessage(rawMessage);

      const error = new AxiosError(
        message,
        res.status === 401 ? "ERR_BAD_REQUEST" : undefined,
        config,
        {},
        response
      );
      return Promise.reject(error);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err);
      let cleanMsg = rawMsg;
      let code = "ERR_NETWORK";

      if (/ECONNREFUSED/i.test(rawMsg)) {
        cleanMsg = "Connection refused. Please ensure the AxioDB server is running and accessible.";
        code = "ECONNREFUSED";
      } else if (/ETIMEDOUT|timed out/i.test(rawMsg)) {
        cleanMsg = "Connection timed out. The server took too long to respond.";
        code = "ETIMEDOUT";
      } else if (/ENOTFOUND/i.test(rawMsg)) {
        cleanMsg = "Host not found. Please verify the hostname or IP address.";
        code = "ENOTFOUND";
      } else if (/ECONNRESET|socket hang up/i.test(rawMsg)) {
        cleanMsg = "Connection was reset by the server.";
        code = "ECONNRESET";
      } else {
        const match = rawMsg.match(/Error:\s*(.*)/);
        if (match) {
          cleanMsg = match[1];
        }
        cleanMsg = sanitizeErrorMessage(cleanMsg);
      }

      const axiosErr = new AxiosError(cleanMsg, code, config, {}, undefined);
      return Promise.reject(axiosErr);
    }
  }

  // Fallback to standard fetch/xhr in browser dev
  return fallbackAdapter(config);
};

const apiClient = axios.create({
  adapter: customIpcAdapter,
  withCredentials: true,
  timeout: 30000,
});

apiClient.interceptors.request.use((config) => {
  const connState = useConnectionStore.getState();
  const baseUrl = connState.getBaseUrl();
  config.baseURL = baseUrl;
  if (connState.protocol === "tcp" && connState.tls) {
    config.headers = config.headers || new axios.AxiosHeaders();
    config.headers.set("x-axiodb-tls", "true");
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError<{ message?: string }>) => {
    if (error.response?.status === 401) {
      const isLogin = error.config?.url?.includes("/api/auth/login");
      if (!isLogin) {
        useAuthStore.getState().clearSession();
        useConnectionStore.getState().setConnectionError(
          error.response?.data?.message || "Session expired or unauthorized (401). Please log in again."
        );
      }
    } else if (!error.response && useConnectionStore.getState().isConnected) {
      useConnectionStore.getState().setPingLatency(null);
    }
    return Promise.reject(error);
  }
);

export interface VectorSearchParams {
  field: string;
  vector: number[];
  options?: Record<string, unknown>;
  query?: Record<string, unknown>;
}

export const insertManyDocuments = async (
  dbName: string,
  collectionName: string,
  documents: unknown[]
): Promise<unknown> => {
  const response = await apiClient.post(
    `/api/operation/create-many/?dbName=${encodeURIComponent(dbName)}&collectionName=${encodeURIComponent(collectionName)}`,
    documents
  );
  return response.data;
};

export const vectorSearch = async (
  dbName: string,
  collectionName: string,
  { field, vector, options = {}, query }: VectorSearchParams
): Promise<unknown> => {
  const payload: Record<string, unknown> = {
    field,
    vector,
    options,
  };
  if (query && Object.keys(query).length > 0) {
    payload.query = query;
  }
  const response = await apiClient.post(
    `/api/operation/vector-search/?dbName=${encodeURIComponent(dbName)}&collectionName=${encodeURIComponent(collectionName)}`,
    payload
  );
  return response.data;
};

export default apiClient;
export { customIpcAdapter, sanitizeHeaders, sanitizeErrorMessage };
