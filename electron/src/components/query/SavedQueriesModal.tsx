import { useEffect, useState, type FormEvent } from "react";
import { TrashIcon } from "@heroicons/react/outline";
import Button from "../ui/Button";
import { EmptyState } from "../ui/Feedback";
import { Input } from "../ui/Field";
import Modal from "../ui/Modal";
import type { QuerySnippet } from "../../types/electron";

export interface SavedQueriesModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentQuery: string;
  onSelectQuery: (query: string) => void;
  currentCollection?: string;
  currentDatabase?: string;
}

const SavedQueriesModal = ({
  isOpen,
  onClose,
  currentQuery,
  onSelectQuery,
  currentCollection,
  currentDatabase,
}: SavedQueriesModalProps) => {
  const [saved, setSaved] = useState<QuerySnippet[]>([]);
  const [snippetName, setSnippetName] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadSaved = async () => {
    if (!window.electronAPI?.store?.getSavedQueries) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const items = await window.electronAPI.store.getSavedQueries();
      setSaved(items || []);
    } catch (err) {
      console.error("Failed to load saved queries:", err);
      setSaved([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      void loadSaved();
      setSnippetName("");
    }
  }, [isOpen]);

  const handleSaveCurrent = async (e: FormEvent) => {
    e.preventDefault();
    if (!snippetName.trim() || !currentQuery.trim() || !window.electronAPI?.store?.saveQuerySnippet) return;
    setIsSaving(true);
    try {
      await window.electronAPI.store.saveQuerySnippet({
        name: snippetName.trim(),
        query: currentQuery.trim(),
        collection: currentCollection,
        database: currentDatabase,
      });
      setSnippetName("");
      await loadSaved();
    } catch (err) {
      console.error("Failed to save snippet:", err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (id?: string) => {
    if (!id || !window.electronAPI?.store?.deleteSavedQuery) return;
    try {
      await window.electronAPI.store.deleteSavedQuery(id);
      setSaved((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      console.error("Failed to delete snippet:", err);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Saved Queries"
      size="lg"
      footer={<Button type="button" size="sm" variant="secondary" onClick={onClose}>Done</Button>}
    >
      <div className="space-y-4">
        <form onSubmit={handleSaveCurrent} className="space-y-3 rounded-card border border-ink-200 bg-ink-100 p-4">
          <header className="flex flex-wrap items-center justify-between gap-1.5">
            <h3 className="text-sm font-semibold text-ink-900">Save current query</h3>
            {currentCollection && (
              <span className="max-w-full truncate text-xs text-ink-500" title={currentCollection}>{currentCollection}</span>
            )}
          </header>
          <div className="flex flex-wrap items-end gap-2">
            <Input
              type="text"
              className="min-w-0 flex-[1_1_12rem]"
              label="Query name"
              value={snippetName}
              onChange={(event) => setSnippetName(event.target.value)}
              placeholder="Find active customers"
            />
            <Button type="submit" loading={isSaving} disabled={!snippetName.trim() || !currentQuery.trim()}>
              {isSaving ? "Saving…" : "Save Query"}
            </Button>
          </div>
        </form>

        {loading ? (
          <p role="status" className="py-6 text-center text-sm text-ink-500">Loading saved queries…</p>
        ) : saved.length === 0 ? (
          <EmptyState title="No saved queries yet" />
        ) : (
          <ul className="space-y-2.5">
            {saved.map((item, idx) => (
              <li key={item.id || `${item.name}-${idx}`} className="min-w-0 space-y-2 rounded-lg border border-ink-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0 flex-[1_1_8rem]">
                    <h3 className="truncate text-sm font-semibold text-ink-900" title={item.name}>{item.name}</h3>
                    {item.collection && <p className="truncate text-xs text-ink-500" title={item.collection}>{item.collection}</p>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        onSelectQuery(item.query);
                        onClose();
                      }}
                    >
                      Load Query
                    </Button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item.id)}
                      className="grid h-8 w-8 place-items-center rounded-md text-ink-500 transition-colors hover:bg-danger-50 hover:text-danger-700"
                      title="Delete saved query"
                      aria-label={`Delete saved query ${item.name}`}
                    >
                      <TrashIcon className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <pre className="whitespace-pre-wrap rounded-md bg-ink-100 px-3 py-2 font-mono text-[13px] leading-5 break-words text-ink-800">
                  {item.query}
                </pre>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  );
};

export default SavedQueriesModal;
