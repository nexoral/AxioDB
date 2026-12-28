import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { useConnectionStore } from "../store/connectionStore";
import { useAuthStore } from "../store/authStore";
import type { UpdateCheckResult } from "../types/electron";
import axioLogo from "../assets/AXioDB.png";

export interface TitlebarProps {
  updateInfo?: UpdateCheckResult | null;
}

const Titlebar = ({ updateInfo = null }: TitlebarProps) => {
  const [isMaximized, setIsMaximized] = useState(false);
  const { isConnected, protocol, host, port, tls, noAuth, pingLatency, disconnect } = useConnectionStore();
  const { clearSession } = useAuthStore();
  const isMac = window.electronAPI?.platform === "darwin";

  useEffect(() => {
    if (window.electronAPI?.isMaximized) {
      void window.electronAPI.isMaximized().then(setIsMaximized);
    }
    if (window.electronAPI?.onMaximizeChange) {
      return window.electronAPI.onMaximizeChange(setIsMaximized);
    }
    return undefined;
  }, []);

  const handleDisconnect = () => {
    clearSession();
    disconnect();
  };

  return (
    <header className={`app-titlebar drag-region relative z-50 flex h-12 w-full shrink-0 select-none items-center justify-between border-b border-slate-200/80 bg-white/90 px-3 ${isMac ? "pl-[78px]" : ""}`}>
      <div className="flex min-w-0 items-center gap-2.5">
        <img src={axioLogo} alt="AxioDB" className="no-drag h-5 w-5 shrink-0 rounded-md" />
        <span className="truncate text-[13px] font-semibold tracking-tight text-slate-900">
          AxioDB <span className="font-medium text-slate-500">Control</span>
        </span>

        <span className="mx-1 h-4 w-px shrink-0 bg-slate-200" aria-hidden="true" />
        {isConnected ? (
          <div className="no-drag flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1" aria-label={`Connected to ${host}:${port}`}>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${pingLatency !== null ? "bg-emerald-500" : "bg-amber-500"}`} aria-hidden="true" />
            <span className="max-w-[220px] truncate text-xs font-medium text-slate-700" title={`${host}:${port}`}>{host}:{port}</span>
            <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600">
              {protocol === "tcp" ? (tls ? "TCP · TLS" : "TCP") : "HTTP"}
            </span>
            {noAuth && <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-700">No auth</span>}
            <span className="shrink-0 text-[10px] tabular-nums text-slate-500" aria-live="polite">
              {pingLatency !== null ? `${pingLatency} ms` : "Unreachable"}
            </span>
          </div>
        ) : (
          <span className="no-drag rounded-md bg-slate-100 px-2 py-1 text-[10px] font-medium text-slate-500">Disconnected</span>
        )}
      </div>

      <div className="no-drag ml-3 flex shrink-0 items-center gap-1">
        {updateInfo?.available && updateInfo.releaseUrl && (
          <motion.button
            type="button"
            onClick={() => void window.electronAPI?.openExternal(updateInfo.releaseUrl as string)}
            aria-label={`Update AxioDB Control to version ${updateInfo.latestVersion}`}
            title={`Update available: v${updateInfo.latestVersion}`}
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            whileHover={{ y: -1, scale: 1.02 }}
            whileTap={{ scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
            className="mr-1 flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-brand-200 bg-brand-50 px-3 text-xs font-semibold text-brand-700 shadow-card transition-colors hover:border-brand-300 hover:bg-brand-100 hover:text-brand-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2"
          >
            <svg className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 16V4m0 0L7.5 8.5M12 4l4.5 4.5M5 14v4a2 2 0 002 2h10a2 2 0 002-2v-4" />
            </svg>
            <span>Update available</span>
          </motion.button>
        )}
        {isConnected && (
          <button
            type="button"
            onClick={handleDisconnect}
            aria-label="Disconnect from server"
            title="Disconnect from server"
            className="mr-1 flex h-8 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-slate-600 transition-colors hover:bg-red-50 hover:text-red-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            <span>Disconnect</span>
          </button>
        )}
        {!isMac && (
          <>
            <button type="button" onClick={() => void window.electronAPI?.minimize()} aria-label="Minimize window" title="Minimize" className="flex h-8 w-9 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M5 12h14" /></svg>
            </button>
            <button type="button" onClick={() => void window.electronAPI?.maximize()} aria-label={isMaximized ? "Restore window" : "Maximize window"} title={isMaximized ? "Restore" : "Maximize"} className="flex h-8 w-9 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
              {isMaximized ? <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2" strokeWidth={1.8} /></svg> : <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" strokeWidth={1.8} /></svg>}
            </button>
            <button type="button" onClick={() => void window.electronAPI?.close()} aria-label="Close window" title="Close" className="flex h-8 w-9 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-red-600 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500">
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M6 6l12 12M18 6L6 18" /></svg>
            </button>
          </>
        )}
      </div>
    </header>
  );
};

export default Titlebar;
