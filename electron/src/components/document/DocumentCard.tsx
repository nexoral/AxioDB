import { useState, type MouseEvent, type Ref } from "react";
import {
  CheckIcon,
  ChevronRightIcon,
  ClipboardCopyIcon,
  DocumentDuplicateIcon,
  PencilIcon,
  TrashIcon,
} from "@heroicons/react/outline";

export type DocumentRecord = Record<string, unknown> & {
  _id?: string;
  documentId?: string;
  updatedAt?: string;
};

export interface DocumentCardProps {
  doc: DocumentRecord;
  idx: number;
  isSelected?: boolean;
  onInspect: (doc: DocumentRecord) => void;
  onEdit: (doc: DocumentRecord) => void;
  onDelete: (doc: DocumentRecord) => void;
  copyToClipboard: (doc: DocumentRecord) => void;
  lastDocRef?: Ref<HTMLElement>;
}

const FIELD_LIMIT = 10;
const ACTION_CLASS = "grid h-8 w-8 shrink-0 place-items-center rounded-md text-ink-500 transition-colors hover:bg-ink-200 hover:text-ink-900";

const formatFieldValue = (value: unknown): string => {
  if (value === null) return "null";
  if (value === undefined) return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
};

const getDisplayFields = (doc: DocumentRecord): [string, unknown][] => {
  if (!doc || typeof doc !== "object") return [];
  return Object.entries(doc).filter(
    ([key]) => key !== "_id" && key !== "documentId" && key !== "updatedAt",
  );
};

const fieldColor = (value: unknown): string => {
  if (typeof value === "number") return "text-warn-700";
  if (typeof value === "boolean") return "text-brand-700";
  if (typeof value === "object" && value !== null) return "text-violet-700";
  return "text-ink-800";
};

const DocumentCard = ({
  doc,
  idx,
  isSelected,
  onInspect,
  onEdit,
  onDelete,
  copyToClipboard,
  lastDocRef,
}: DocumentCardProps) => {
  const [expanded, setExpanded] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const displayFields = getDisplayFields(doc);
  const shownFields = expanded ? displayFields : displayFields.slice(0, FIELD_LIMIT);
  const hiddenFieldCount = displayFields.length - FIELD_LIMIT;
  const docId = doc._id || doc.documentId || `doc-${idx}`;

  const handleCopyId = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(String(doc.documentId || doc._id || docId));
      setCopyStatus("ID copied");
    } catch {
      setCopyStatus("Could not copy ID");
    }
  };

  const copyLabel = copyStatus || "Copy ID";

  return (
    <article
      ref={lastDocRef}
      onClick={() => {
        if (!window.getSelection()?.toString()) onInspect(doc);
      }}
      className={`group mb-3 min-w-0 cursor-pointer overflow-hidden rounded-card border bg-white shadow-card transition-colors ${
        isSelected ? "border-brand-400" : "border-ink-200 hover:border-ink-300"
      }`}
    >
      <div className={`flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-ink-200 px-3 py-1.5 ${isSelected ? "bg-brand-50" : "bg-ink-100"}`}>
        <button
          type="button"
          aria-pressed={Boolean(isSelected)}
          onClick={(event) => {
            event.stopPropagation();
            onInspect(doc);
          }}
          className="flex min-w-0 flex-[1_1_9rem] items-center gap-2 rounded-md text-left text-brand-800 hover:text-brand-600 focus-visible:outline-offset-0"
          title={String(docId)}
        >
          <ChevronRightIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate font-mono text-[13px] font-medium">{docId}</span>
        </button>
        <div role="group" aria-label="Document actions" className="ml-auto flex shrink-0 items-center">
          <button type="button" onClick={handleCopyId} onBlur={() => setCopyStatus(null)} className={ACTION_CLASS} title={copyLabel} aria-label={copyLabel}>
            {copyStatus === "ID copied"
              ? <CheckIcon className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              : <ClipboardCopyIcon className="h-4 w-4" aria-hidden="true" />}
          </button>
          <span className="sr-only" role="status">{copyStatus}</span>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); copyToClipboard(doc); }}
            className={ACTION_CLASS}
            title="Copy JSON"
            aria-label="Copy JSON"
          >
            <DocumentDuplicateIcon className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); onEdit(doc); }}
            className={ACTION_CLASS}
            title="Edit document"
            aria-label="Edit document"
          >
            <PencilIcon className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); onDelete(doc); }}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-ink-500 transition-colors hover:bg-danger-50 hover:text-danger-700"
            title="Delete document"
            aria-label="Delete document"
          >
            <TrashIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <dl className="divide-y divide-ink-100 px-4 py-1.5 font-mono text-[13px] leading-5">
        {shownFields.map(([key, value]) => {
          const displayValue = formatFieldValue(value);
          return (
            <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3 py-1.5">
              <dt className="truncate font-medium text-ink-600" title={key}>{key}</dt>
              <dd className={`truncate ${fieldColor(value)}`} title={displayValue}>{displayValue}</dd>
            </div>
          );
        })}
      </dl>

      {hiddenFieldCount > 0 && (
        <div className="border-t border-ink-200 px-3 py-1.5">
          <button
            type="button"
            aria-expanded={expanded}
            onClick={(event) => { event.stopPropagation(); setExpanded(!expanded); }}
            className="rounded-md px-2 py-1 text-[13px] font-medium text-brand-700 transition-colors hover:bg-brand-50"
          >
            {expanded ? "Show fewer fields" : `Show ${hiddenFieldCount} more ${hiddenFieldCount === 1 ? "field" : "fields"}`}
          </button>
        </div>
      )}
    </article>
  );
};

export default DocumentCard;
