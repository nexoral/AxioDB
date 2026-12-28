import { useEffect, useState } from "react";
import Button from "../ui/Button";
import { EmptyState } from "../ui/Feedback";
import Modal from "../ui/Modal";
import type { QueryHistoryEntry } from "../../types/electron";

export interface QueryHistoryModalProps {
  isOpen: boolean
  onClose: () => void
  onSelectQuery: (query: string) => void
}

const QueryHistoryModal = ({ isOpen, onClose, onSelectQuery }: QueryHistoryModalProps) => {
  const [history, setHistory] = useState<QueryHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);

  const loadHistory = async () => {
    if (!window.electronAPI?.store?.getQueryHistory) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const items = await window.electronAPI.store.getQueryHistory(50);
      setHistory(items || []);
    } catch (err) {
      console.error("Failed to load query history:", err);
      setHistory([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void loadHistory();
    }
  }, [isOpen]);

  const handleClear = async () => {
    if (window.electronAPI?.store?.clearQueryHistory) {
      await window.electronAPI.store.clearQueryHistory();
      setHistory([]);
    }
  };

  const formatTime = (ts?: string): string => {
    if (!ts) return "";
    const d = new Date(ts);
    return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Query History"
      size="lg"
      footer={
        <div className="flex w-full items-center justify-between gap-3">
          <Button type="button" size="sm" variant="dangerGhost" onClick={() => void handleClear()} disabled={history.length === 0}>
            Clear History
          </Button>
          <Button type="button" size="sm" variant="secondary" onClick={onClose}>Close</Button>
        </div>
      }
    >
      {loading ? (
        <p role="status" className="py-8 text-center text-sm text-ink-500">Loading history…</p>
      ) : history.length === 0 ? (
        <EmptyState title="No query history yet" description="Run a query from the console to see it here." />
      ) : (
        <ul className="space-y-2.5">
          {history.map((item, idx) => (
            <li key={item.id || `${item.timestamp}-${idx}`} className="min-w-0 space-y-2 rounded-lg border border-ink-200 bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-ink-500">
                  <span className={`shrink-0 rounded-md px-2 py-1 font-medium capitalize ${
                    item.status === "error" ? "bg-danger-50 text-danger-700" : "bg-emerald-50 text-emerald-800"
                  }`}>
                    {item.status || "success"}
                  </span>
                  {item.collection && (
                    <span className="min-w-0 max-w-full truncate font-medium text-ink-700" title={item.collection}>{item.collection}</span>
                  )}
                  {item.durationMs !== undefined && <span className="tabular-nums">{item.durationMs} ms</span>}
                  {item.timestamp && <span className="tabular-nums">{formatTime(item.timestamp)}</span>}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    onSelectQuery(item.query);
                    onClose();
                  }}
                >
                  Load Query
                </Button>
              </div>
              <pre className="whitespace-pre-wrap rounded-md bg-ink-100 px-3 py-2 font-mono text-[13px] leading-5 break-words text-ink-800">
                {item.query}
              </pre>
              {item.error && <p className="break-words text-[13px] text-danger-700">{item.error}</p>}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
};

export default QueryHistoryModal;
