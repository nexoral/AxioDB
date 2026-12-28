import { useState, type ChangeEvent, type FormEvent } from "react";
import axios from "axios";
import { motion, AnimatePresence } from "framer-motion";
import { useConnectionStore } from "../store/connectionStore";
import { useAuthStore } from "../store/authStore";
import authApi from "../api/authApi";
import apiClient from "../api/client";
import type { SavedConnection } from "../types/electron";
import axioLogo from "../assets/AXioDB.png";

export interface ConnectionHubProps {
  onConnected?: () => void;
  onForcePasswordChange?: () => void;
}

interface ConnectionFormData {
  protocol: "http" | "https" | "tcp";
  host: string;
  port: number | string;
  username: string;
  password: string;
  name: string;
  tls: boolean;
  noAuth: boolean;
  saveToFavorites: boolean;
}

interface TestResult {
  success: boolean;
  message: string;
  latency?: number;
}

const ConnectionHub = ({ onConnected, onForcePasswordChange }: ConnectionHubProps) => {
  const {
    protocol,
    host,
    port,
    username,
    password,
    name,
    tls,
    noAuth,
    savedConnections,
    setConnectionParams,
    saveConnection,
    deleteSavedConnection,
    setIsConnected,
    setPingLatency,
  } = useConnectionStore();

  const { setSession } = useAuthStore();

  const [formData, setFormData] = useState<ConnectionFormData>({
    protocol: protocol || "http",
    host: host || "localhost",
    port: port || 27018,
    username: username || "admin",
    password: password || "",
    name: name || "Local Instance",
    tls: tls || false,
    noAuth: noAuth || false,
    saveToFavorites: true,
  });

  const [showPassword, setShowPassword] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectingStep, setConnectingStep] = useState("");
  const [connectionError, setConnectionError] = useState("");

  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const target = e.target;
    const fieldName = target.name as keyof ConnectionFormData;
    const value = target instanceof HTMLInputElement && target.type === "checkbox" ? target.checked : target.value;
    setFormData((prev) => {
      const updated: ConnectionFormData = {
        ...prev,
        [fieldName]: value,
      };
      if (fieldName === "protocol") {
        if (value === "tcp" && Number(prev.port) === 27018) {
          updated.port = 27019;
        } else if (value === "http") {
          if (Number(prev.port) === 27019) updated.port = 27018;
          updated.noAuth = false;
        }
      }
      return updated;
    });
    setConnectionError("");
    setTestResult(null);
  };

  const handleSelectSaved = (conn: SavedConnection) => {
    setFormData({
      protocol: conn.protocol || "http",
      host: conn.host || "localhost",
      port: conn.port || 27018,
      username: conn.noAuth ? "" : conn.username || "admin",
      password: conn.noAuth ? "" : conn.password || "",
      name: conn.name || "Saved Connection",
      tls: conn.tls || false,
      noAuth: Boolean(conn.noAuth),
      saveToFavorites: true,
    });
    setConnectionError("");
    setTestResult(null);
  };

  const handleTestConnection = async () => {
    setIsTesting(true);
    setTestResult(null);
    setConnectionError("");

    if (window.electronAPI?.clearCookies) {
      void window.electronAPI.clearCookies();
    }

    const isNoAuth = formData.protocol === "tcp" && Boolean(formData.noAuth);

    setConnectionParams({
      protocol: formData.protocol,
      host: formData.host,
      port: Number(formData.port),
      username: isNoAuth ? "" : formData.username,
      name: formData.name,
      tls: formData.protocol === "tcp" ? Boolean(formData.tls) : false,
      noAuth: isNoAuth,
    });

    try {
      const res = await authApi.ping();

      if (isNoAuth) {
        try {
          await apiClient.get("/api/db/databases");
        } catch (probeErr) {
          const axiosProbe = axios.isAxiosError<{ message?: string }>(probeErr) ? probeErr : null;
          const status = axiosProbe?.response?.status;
          const msg = axiosProbe?.response?.data?.message || (probeErr instanceof Error ? probeErr.message : "");
          if (status === 401 || /auth/i.test(msg)) {
            setTestResult({
              success: false,
              message: "Authentication required: This AxioDB TCP server has TCPAuth enabled. Please turn off 'No Authentication' and enter your credentials.",
            });
            return;
          }
        }
      }

      setTestResult({
        success: true,
        message: `Connected successfully (${res.latency}ms)`,
        latency: res.latency,
      });
    } catch (err) {
      const axiosErr = axios.isAxiosError<{ message?: string }>(err) ? err : null;
      let msg = axiosErr?.response?.data?.message || (err instanceof Error ? err.message : "Connection failed");
      if (axiosErr?.code === "ECONNREFUSED" || /ECONNREFUSED/i.test(msg)) {
        msg = formData.protocol === "tcp"
          ? `Connection refused at ${formData.host}:${formData.port}. Make sure AxioDB is running with TCP enabled.`
          : `Connection refused at ${formData.host}:${formData.port}. Make sure AxioDB is running with HTTP enabled (HTTP: true or AXIODB_HTTP=true).`;
      } else if (axiosErr?.code === "ENOTFOUND" || /ENOTFOUND/i.test(msg)) {
        msg = `Host "${formData.host}" not found. Please verify the hostname or IP address.`;
      } else if (axiosErr?.code === "ETIMEDOUT" || /timed out/i.test(msg)) {
        msg = `Connection timed out at ${formData.host}:${formData.port}. Server did not respond.`;
      }
      setTestResult({
        success: false,
        message: msg,
      });
    } finally {
      setIsTesting(false);
    }
  };

  const handleConnect = async (e: FormEvent) => {
    e.preventDefault();
    setConnectionError("");
    setIsConnecting(true);

    if (window.electronAPI?.clearCookies) {
      void window.electronAPI.clearCookies();
    }

    const isNoAuth = formData.protocol === "tcp" && Boolean(formData.noAuth);

    setConnectionParams({
      protocol: formData.protocol,
      host: formData.host,
      port: Number(formData.port),
      username: isNoAuth ? "" : formData.username,
      password: isNoAuth ? "" : formData.password,
      name: formData.name,
      tls: formData.protocol === "tcp" ? Boolean(formData.tls) : false,
      noAuth: isNoAuth,
    });

    try {
      setConnectingStep("Pinging AxioDB server...");
      const pingRes = await authApi.ping();
      setPingLatency(pingRes.latency);

      let role = "super_admin";
      let permissions = ["*"];
      let mustChangePassword = false;

      if (!isNoAuth) {
        setConnectingStep("Authenticating credentials...");
        const loginRes = await authApi.login({
          username: formData.username,
          password: formData.password,
        });
        role = loginRes.role || "super_admin";
        permissions = loginRes.permissions || [];
        mustChangePassword = loginRes.mustChangePassword || false;
      } else {
        setConnectingStep("Verifying unauthenticated access...");
        try {
          await apiClient.get("/api/db/databases");
        } catch (probeErr) {
          const axiosProbe = axios.isAxiosError<{ message?: string }>(probeErr) ? probeErr : null;
          const status = axiosProbe?.response?.status;
          const msg = axiosProbe?.response?.data?.message || (probeErr instanceof Error ? probeErr.message : "");
          if (status === 401 || /auth/i.test(msg)) {
            throw new Error(
              "Authentication required: This AxioDB TCP server has TCPAuth enabled. Please turn off 'No Authentication' and provide your username and password."
            );
          }
          throw probeErr;
        }
      }

      if (formData.saveToFavorites) {
        const existing = savedConnections.find(
          (c) =>
            (c.name?.trim().toLowerCase() === formData.name?.trim().toLowerCase() &&
              c.host === formData.host &&
              Number(c.port) === Number(formData.port)) ||
            (c.host === formData.host &&
              Number(c.port) === Number(formData.port) &&
              (isNoAuth ? c.noAuth : c.username === formData.username))
        );

        void saveConnection({
          id: existing?.id || crypto.randomUUID(),
          name: formData.name,
          protocol: formData.protocol,
          host: formData.host,
          port: Number(formData.port),
          username: isNoAuth ? "" : formData.username,
          password: isNoAuth ? "" : formData.password,
          tls: formData.protocol === "tcp" ? Boolean(formData.tls) : false,
          noAuth: isNoAuth,
          updatedAt: new Date().toISOString(),
        });
      }

      setConnectingStep("Syncing session...");
      setSession({
        username: isNoAuth ? "No Auth" : formData.username,
        role,
        permissions,
        mustChangePassword,
      });

      if (mustChangePassword) {
        setIsConnecting(false);
        setIsConnected(true);
        if (onForcePasswordChange) onForcePasswordChange();
        return;
      }

      setIsConnecting(false);
      setIsConnected(true);
      if (onConnected) onConnected();
    } catch (err) {
      console.error("Connection error:", err);
      setIsConnecting(false);
      const axiosErr = axios.isAxiosError<{ message?: string }>(err) ? err : null;
      const errMsg = err instanceof Error ? err.message : "";
      const serverMsg = axiosErr?.response?.data?.message;
      if (axiosErr?.response?.status === 401) {
        setConnectionError(serverMsg || "Invalid username or password. Please verify your credentials.");
      } else if (axiosErr?.response?.status === 403) {
        setConnectionError(serverMsg || "Access denied (403). Account lacks connection permissions.");
      } else if (axiosErr?.code === "ECONNREFUSED" || /ECONNREFUSED/i.test(errMsg)) {
        setConnectionError(
          formData.protocol === "tcp"
            ? `Connection refused to AxioDB at tcp://${formData.host}:${formData.port}. Please ensure the AxioDB TCP server is running and port ${formData.port} is accessible.`
            : `Connection refused to AxioDB at ${formData.protocol}://${formData.host}:${formData.port}. Please ensure the AxioDB server is running and port ${formData.port} is accessible (HTTP: true or AXIODB_HTTP=true).`
        );
      } else if (axiosErr?.code === "ENOTFOUND" || /ENOTFOUND/i.test(errMsg)) {
        setConnectionError(
          `Host "${formData.host}" could not be resolved. Please verify the hostname or IP address.`
        );
      } else if (axiosErr?.code === "ETIMEDOUT" || /timed out/i.test(errMsg)) {
        setConnectionError(
          `Connection timed out (${formData.host}:${formData.port}). The AxioDB server did not respond.`
        );
      } else {
        setConnectionError(
          serverMsg ||
          errMsg ||
          "Could not connect to AxioDB. Ensure the HTTP server is running on the specified port."
        );
      }
    }
  };

  return (
    <div className="flex-1 flex overflow-hidden bg-slate-50 font-sans select-none">
      <aside className="w-72 min-w-64 border-r border-slate-200 bg-slate-50 flex flex-col shrink-0">
        <div className="p-4 border-b border-slate-200">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-slate-700">
              Saved Connections
            </h2>
            <span className="text-xs font-mono text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full border border-slate-200">
              {savedConnections.length}
            </span>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {savedConnections.length === 0 ? (
            <div className="p-6 text-center">
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-2.5">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              </div>
              <p className="text-sm text-slate-600 font-medium">No saved connections yet</p>
              <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                Connections you save will appear here for 1-click access.
              </p>
            </div>
          ) : (
            savedConnections.map((conn, idx) => (
              <div key={conn.id || `${conn.host}:${conn.port}-${idx}`} className="group relative rounded-xl bg-white border border-slate-200 p-3.5 hover:border-brand-500/60 transition-colors">
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectSaved(conn)}
                    className="min-w-0 flex-1 rounded text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
                    aria-label={`Use saved connection ${conn.name} at ${conn.host}:${conn.port}`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-800 truncate group-hover:text-brand-700 transition-colors">
                        {conn.name}
                      </p>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <p className="text-xs font-mono text-slate-500 truncate">
                          {conn.protocol === "tcp" && conn.tls ? "tcp+tls" : conn.protocol}://{conn.host}:{conn.port}
                        </p>
                        {conn.protocol === "tcp" ? (
                          <span className={`text-[11px] font-mono px-1 rounded font-semibold ${conn.tls ? "bg-emerald-100 text-emerald-800" : "bg-cyan-100 text-cyan-800"}`}>
                            {conn.tls ? "TLS" : "TCP"}
                          </span>
                        ) : (
                          <span className="text-[11px] font-mono px-1 rounded font-semibold bg-blue-100 text-blue-800">
                            HTTP
                          </span>
                        )}
                        {conn.noAuth && (
                          <span className="text-[11px] font-mono px-1 rounded font-semibold bg-amber-100 text-amber-800">
                            NO AUTH
                          </span>
                        )}
                      </div>
                      {conn.noAuth ? (
                        <p className="text-xs text-slate-400 mt-1 italic font-mono">No authentication</p>
                      ) : (
                        <>
                          <p className="text-xs text-slate-400 mt-1">User: {conn.username || "admin"}</p>
                          {conn.password ? (
                            <div className="flex items-center gap-1 mt-1">
                              <svg className="w-3 h-3 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-7H2v7a2 2 0 002 2zM10 11V7a2 2 0 012-2h2a2 2 0 012 2v4m-6 0h6m-6 0l1.5-1.5" />
                              </svg>
                              <span className="text-xs text-emerald-600 font-medium">Password saved</span>
                            </div>
                          ) : null}
                        </>
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (conn.id) void deleteSavedConnection(conn.id);
                    }}
                    className="rounded p-1 text-slate-400 opacity-70 transition-colors hover:bg-red-50 hover:text-red-600 group-hover:opacity-100 focus:opacity-100"
                    title="Delete saved connection"
                    aria-label={`Delete saved connection ${conn.name}`}
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                    </svg>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto bg-slate-50 px-6 py-7 md:px-8">
        <div className="mx-auto w-full max-w-4xl">
          <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 rounded-2xl bg-brand-50 border border-brand-200 flex items-center justify-center p-2">
                <img src={axioLogo} alt="AxioDB Logo" className="h-full w-full object-contain" />
              </div>
              <div>
                <h1 className="text-lg font-semibold tracking-tight text-slate-900">Connect to AxioDB</h1>
                <p className="text-sm text-slate-500 mt-0.5">Configure the server endpoint and credentials.</p>
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white border border-slate-200 p-6 md:p-8 shadow-sm relative">
            <AnimatePresence>
              {isConnecting && (
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="absolute inset-0 z-20 flex flex-col items-center justify-center rounded-2xl bg-white/95 p-6"
                >
                  <div className="mb-5">
                    <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-slate-200 bg-white">
                      <img src={axioLogo} alt="AxioDB" className="h-10 w-10 rounded-lg" />
                    </div>
                  </div>
                  <h3 className="text-base font-bold text-slate-900 tracking-tight">Connecting to AxioDB</h3>
                  <p className="text-sm font-mono text-brand-700 mt-2 text-center font-medium">
                    {connectingStep || "Establishing handshake..."}
                  </p>
                </motion.div>
              )}
            </AnimatePresence>

            <form onSubmit={(e) => void handleConnect(e)} className="space-y-6">
              <div className="space-y-4">
                <h2 className="text-xs font-medium uppercase tracking-wide text-slate-500">Connection details</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <label htmlFor="connection-name" className="block text-sm font-medium text-slate-700 mb-1.5">Connection Name</label>
                    <input
                      id="connection-name"
                      type="text"
                      name="name"
                      value={formData.name}
                      onChange={handleChange}
                      placeholder="e.g. Local Dev Cluster"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                    />
                  </div>
                  <div>
                    <label htmlFor="connection-protocol" className="block text-sm font-medium text-slate-700 mb-1.5">Protocol</label>
                    <select
                      id="connection-protocol"
                      name="protocol"
                      value={formData.protocol}
                      onChange={handleChange}
                      className="app-select w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20 cursor-pointer"
                    >
                      <option value="http">HTTP</option>
                      <option value="tcp">TCP</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <label htmlFor="connection-host" className="block text-sm font-medium text-slate-700 mb-1.5">Host / IP / Domain</label>
                    <input
                      id="connection-host"
                      type="text"
                      name="host"
                      value={formData.host}
                      onChange={handleChange}
                      placeholder="localhost or 192.168.1.100"
                      required
                      className="w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                    />
                  </div>
                  <div>
                    <label htmlFor="connection-port" className="block text-sm font-medium text-slate-700 mb-1.5">Port</label>
                    <input
                      id="connection-port"
                      type="number"
                      name="port"
                      value={formData.port}
                      onChange={handleChange}
                      placeholder="27018"
                      required
                      className="w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-slate-900 font-mono text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                    />
                  </div>
                </div>

                {formData.protocol === "tcp" && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <h2 className="col-span-full text-xs font-medium uppercase tracking-wide text-slate-500">TCP transport</h2>
                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between transition-all">
                      <div className="flex items-center gap-2.5">
                        <div className="h-7 w-7 rounded-md bg-brand-100 text-brand-700 flex items-center justify-center shrink-0">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-7H2v7a2 2 0 002 2zM10 11V7a2 2 0 012-2h2a2 2 0 012 2v4m-6 0h6m-6 0l1.5-1.5" />
                          </svg>
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-semibold text-slate-800">Enable TLS / SSL</p>
                            <span className="text-xs font-mono text-brand-700 bg-emerald-100/80 px-1 py-0.2 rounded font-medium">
                              Encrypted
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Connect to AxioDB TCP TLS server (no client certificate required)
                          </p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer ml-3">
                        <input
                          id="connection-tls"
                          type="checkbox"
                          name="tls"
                          checked={formData.tls}
                          onChange={handleChange}
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
                      </label>
                    </div>

                    <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 flex items-center justify-between transition-all">
                      <div className="flex items-center gap-2.5">
                        <div className="h-7 w-7 rounded-md bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 11V7a4 4 0 118 0m-4 8v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2z" />
                          </svg>
                        </div>
                        <div>
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-semibold text-slate-800">No Authentication</p>
                            <span className="text-xs font-mono text-amber-800 bg-amber-100 px-1 py-0.2 rounded font-medium">
                              No Auth
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Connect without credentials when AxioDB TCP server has no-auth mode enabled
                          </p>
                        </div>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer ml-3">
                        <input
                          id="connection-no-auth"
                          type="checkbox"
                          name="noAuth"
                          checked={formData.noAuth}
                          onChange={handleChange}
                          className="sr-only peer"
                        />
                        <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-amber-600"></div>
                      </label>
                    </div>
                  </div>
                )}

                {!(formData.protocol === "tcp" && formData.noAuth) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <h2 className="col-span-full text-xs font-medium uppercase tracking-wide text-slate-500">Credentials</h2>
                    <div>
                      <label htmlFor="connection-username" className="block text-sm font-medium text-slate-700 mb-1.5">Username</label>
                      <input
                        id="connection-username"
                        type="text"
                        name="username"
                        value={formData.username}
                        onChange={handleChange}
                        placeholder="admin"
                        required
                        className="w-full px-3.5 py-2.5 rounded-lg bg-white border border-slate-300 text-slate-900 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                      />
                    </div>
                    <div>
                      <label htmlFor="connection-password" className="block text-sm font-medium text-slate-700 mb-1.5">Password</label>
                      <div className="relative">
                        <input
                          id="connection-password"
                          type={showPassword ? "text" : "password"}
                          name="password"
                          value={formData.password}
                          onChange={handleChange}
                          placeholder="••••••••"
                          required
                          className="w-full px-3.5 py-2.5 pr-8 rounded-lg bg-white border border-slate-300 text-slate-900 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(!showPassword)}
                          className="absolute right-2 top-2.5 rounded p-1 text-slate-400 hover:text-slate-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          aria-pressed={showPassword}
                        >
                          {showPassword ? (
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                            </svg>
                          ) : (
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                            </svg>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="pt-1">
                  <label className="flex items-center gap-2 text-sm text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      name="saveToFavorites"
                      checked={formData.saveToFavorites}
                      onChange={handleChange}
                      className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
                    />
                    <span>Save this connection for future sessions</span>
                  </label>
                </div>

                {testResult && (
                  <div
                    className={`p-3 rounded-lg text-sm leading-6 flex items-center gap-2 border ${
                      testResult.success
                        ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                        : "bg-red-50 border-red-200 text-red-700"
                    }`}
                  >
                    <span className={`h-2 w-2 rounded-full ${testResult.success ? "bg-emerald-500" : "bg-red-500"}`} />
                    <span className="truncate">{testResult.message}</span>
                  </div>
                )}

                {connectionError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 text-sm leading-relaxed">
                    {connectionError}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => void handleTestConnection()}
                  disabled={isTesting || isConnecting}
                  className="min-h-11 px-5 py-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-[0.98] border border-slate-200 text-slate-700 text-sm font-semibold transition-all disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isTesting ? (
                    <>
                      <svg className="w-3.5 h-3.5 animate-spin text-emerald-600" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                      </svg>
                      Testing...
                    </>
                  ) : (
                    "Test Connection"
                  )}
                </button>

                <button
                  type="submit"
                  disabled={isConnecting}
                  className="min-h-11 rounded-lg bg-brand-600 px-8 py-2.5 text-white text-sm font-semibold shadow-sm transition-colors hover:bg-brand-700 flex items-center justify-center gap-2"
                >
                  <span>Connect</span>
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14 5l7 7m0 0l-7 7m7-7H3" />
                  </svg>
                </button>
              </div>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
};

export default ConnectionHub;
