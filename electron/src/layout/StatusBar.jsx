import React from "react";
import { useConnectionStore } from "../store/connectionStore";
import { useAuthStore } from "../store/authStore";
import { useDbStore } from "../store/dbStore";

const StatusBar = () => {
  const { protocol, host, port, tls, pingLatency, isConnected } = useConnectionStore();
  const { role } = useAuthStore();
  const { selectedDatabase, selectedCollection } = useDbStore();
  const isPingAlive = pingLatency !== null;
  const displayProtocol = protocol === "tcp" && tls ? "tcp+tls" : protocol;

  return (
    <footer className="app-statusbar flex h-7 w-full shrink-0 items-center justify-between border-t border-slate-200/80 bg-slate-50/90 px-3 font-sans text-[11px] text-slate-600 select-none">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex items-center gap-1.5">
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              isConnected
                ? isPingAlive
                  ? "bg-emerald-500"
                  : "bg-amber-500"
                : "bg-slate-400"
            }`}
            aria-hidden="true"
          />
          <span className="max-w-[260px] truncate font-medium text-slate-700" title={isConnected ? `${displayProtocol}://${host}:${port}` : "Offline"}>
            {isConnected
              ? isPingAlive
                ? `${displayProtocol}://${host}:${port}`
                : `${displayProtocol}://${host}:${port} (Unreachable)`
              : "Offline"}
          </span>
        </div>

        {isConnected && pingLatency !== null && isPingAlive && (
          <>
            <span className="text-slate-300">|</span>
            <span className="tabular-nums text-slate-500">
              {pingLatency} ms
            </span>
          </>
        )}

        {selectedDatabase && (
          <>
            <span className="text-slate-300">|</span>
            <span>
              db: <span className="text-slate-900 font-semibold">{selectedDatabase}</span>
              {selectedCollection && (
                <> / coll: <span className="text-brand-700 font-semibold">{selectedCollection}</span></>
              )}
            </span>
          </>
        )}
      </div>

      <div className="ml-3 flex shrink-0 items-center gap-3">
        {role && (
          <>
            <span>role: <span className="text-slate-800 font-semibold capitalize">{role}</span></span>
            <span className="text-slate-300">|</span>
          </>
        )}
        <span className="text-slate-400 font-sans">AxioDB Control v29.60.10</span>
      </div>
    </footer>
  );
};

export default StatusBar;
