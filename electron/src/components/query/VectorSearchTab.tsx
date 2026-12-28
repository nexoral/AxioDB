import { useState } from "react";
import axios from "axios";
import { AdjustmentsIcon, SearchIcon, XIcon } from "@heroicons/react/outline";
import { vectorSearch } from "../../api/client";
import ObjectView from "./ObjectView";
import Button from "../ui/Button";
import { Alert, EmptyState } from "../ui/Feedback";
import { Input, Textarea } from "../ui/Field";

type Metric = "cosine" | "dot" | "euclidean";

interface VectorSearchDoc {
  documentId?: string;
  _score?: number;
  [key: string]: unknown;
}

const METRICS: Array<{ id: Metric; label: string }> = [
  { id: "cosine", label: "Cosine" },
  { id: "dot", label: "Dot" },
  { id: "euclidean", label: "Euclidean" },
];

export interface VectorSearchTabProps {
  selectedDatabase: string;
  selectedCollection: string;
}

const VectorSearchTab = ({ selectedDatabase, selectedCollection }: VectorSearchTabProps) => {
  const [field, setField] = useState("embedding");
  const [metric, setMetric] = useState<Metric>("cosine");
  const [topK, setTopK] = useState("5");
  const [minScore, setMinScore] = useState("");
  const [vectorInput, setVectorInput] = useState("[0.12, 0.85, -0.44, 0.31, 0.05]");
  const [preFilterInput, setPreFilterInput] = useState("");
  const [showPreFilter, setShowPreFilter] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<VectorSearchDoc[] | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);

  const handleRunSearch = async () => {
    if (!selectedDatabase || !selectedCollection) {
      setError("Please select a database and collection first.");
      return;
    }

    let parsedVector: number[];
    try {
      const raw: unknown = JSON.parse(vectorInput);
      if (!Array.isArray(raw) || raw.length === 0) {
        throw new Error("Vector must be a non-empty array of numbers");
      }
      for (let i = 0; i < raw.length; i++) {
        if (typeof raw[i] !== "number" || !Number.isFinite(raw[i])) {
          throw new Error(`Element at index ${i} is not a valid finite number`);
        }
      }
      parsedVector = raw as number[];
    } catch (err) {
      setError(`Vector parsing error: ${err instanceof Error ? err.message : String(err)}`);
      return;
    }

    let parsedQuery: Record<string, unknown> | undefined;
    if (showPreFilter && preFilterInput.trim()) {
      try {
        parsedQuery = JSON.parse(preFilterInput) as Record<string, unknown>;
      } catch (err) {
        setError(`Pre-filter JSON parsing error: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
    }

    setError(null);
    setLoading(true);
    const start = performance.now();

    try {
      const options: Record<string, unknown> = {
        topK: Number(topK) || 5,
        metric,
      };
      if (minScore !== "" && !isNaN(Number(minScore))) {
        options.minScore = Number(minScore);
      }

      const res = await vectorSearch(selectedDatabase, selectedCollection, {
        field: field.trim() || "embedding",
        vector: parsedVector,
        options,
        query: parsedQuery,
      });

      const end = performance.now();
      setLatencyMs(Math.round(end - start));

      const resObj = res && typeof res === "object" ? (res as { data?: unknown }) : null;
      const nestedData =
        resObj?.data && typeof resObj.data === "object" && "data" in resObj.data
          ? (resObj.data as { data?: unknown }).data
          : undefined;
      const docs = Array.isArray(resObj?.data)
        ? (resObj.data as VectorSearchDoc[])
        : Array.isArray(nestedData)
        ? (nestedData as VectorSearchDoc[])
        : Array.isArray(res)
        ? (res as VectorSearchDoc[])
        : [];
      setResults(docs);
    } catch (err) {
      const msg =
        axios.isAxiosError<{ message?: string }>(err) && err.response?.data?.message
          ? err.response.data.message
          : err instanceof Error
          ? err.message
          : "Vector search failed";
      setError(msg);
      setResults(null);
    } finally {
      setLoading(false);
    }
  };

  const getScoreBadge = (score: unknown) => {
    if (typeof score !== "number") return null;

    if (metric === "euclidean") {
      return (
        <span className="shrink-0 rounded-md bg-brand-50 px-2 py-1 text-xs font-medium tabular-nums text-brand-800">
          Distance {score.toFixed(4)}
        </span>
      );
    }

    const pct = Math.max(0, Math.min(100, Math.round(score * 100)));
    let colorClass = "bg-emerald-50 text-emerald-800";
    if (score < 0.70) {
      colorClass = "bg-ink-100 text-ink-700";
    } else if (score < 0.85) {
      colorClass = "bg-warn-50 text-warn-700";
    }

    return (
      <span className={`shrink-0 rounded-md px-2 py-1 text-xs font-medium tabular-nums ${colorClass}`}>
        {pct}% match ({score.toFixed(4)})
      </span>
    );
  };

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain bg-ink-100">
      <div className="mx-auto w-full max-w-6xl space-y-4 p-4 sm:p-5">
        <section className="rounded-card border border-ink-200 bg-white shadow-card" aria-labelledby="vector-configuration-heading">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-200 px-4 py-3 sm:px-5">
            <h2 id="vector-configuration-heading" className="text-base font-semibold text-ink-900">Vector Search</h2>
            <Button
              type="button"
              size="sm"
              onClick={() => void handleRunSearch()}
              loading={loading}
              icon={<SearchIcon className="h-4 w-4" />}
            >
              {loading ? "Searching…" : "Run Vector Search"}
            </Button>
          </header>

          <div className="space-y-4 p-4 sm:p-5">
            <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
              <Input
                className="min-w-36 flex-[1_1_10rem]"
                label="Vector field"
                value={field}
                onChange={(event) => setField(event.target.value)}
                placeholder="embedding"
                mono
              />

              <div className="min-w-0">
                <p id="vector-metric-label" className="mb-1.5 text-sm font-medium text-ink-700">Metric</p>
                <div role="group" aria-labelledby="vector-metric-label" className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg border border-ink-200 bg-ink-100 p-0.5">
                  {METRICS.map(({ id, label }) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={metric === id}
                      onClick={() => setMetric(id)}
                      className={`rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors ${
                        metric === id ? "bg-white text-brand-700 shadow-sm" : "text-ink-600 hover:text-ink-900"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <Input
                className="min-w-24 flex-[1_1_6rem]"
                type="number"
                min="1"
                max="100"
                label="Top K"
                value={topK}
                onChange={(event) => setTopK(event.target.value)}
              />

              <Input
                className="min-w-28 flex-[1_1_7rem]"
                type="number"
                step="0.05"
                label="Minimum score"
                placeholder="Optional"
                value={minScore}
                onChange={(event) => setMinScore(event.target.value)}
              />
            </div>

            <Textarea
              label="Query vector (JSON array)"
              rows={3}
              value={vectorInput}
              onChange={(event) => setVectorInput(event.target.value)}
              placeholder="[0.12, 0.45, -0.67, ...]"
            />

            <div>
              <Button
                type="button"
                variant={showPreFilter ? "secondary" : "ghost"}
                size="sm"
                icon={<AdjustmentsIcon className="h-4 w-4" />}
                onClick={() => setShowPreFilter(!showPreFilter)}
                aria-expanded={showPreFilter}
              >
                {showPreFilter ? "Hide pre-filter" : "Add pre-filter"}
              </Button>

              {showPreFilter && (
                <Input
                  className="mt-3"
                  label="Metadata pre-filter (JSON)"
                  value={preFilterInput}
                  onChange={(event) => setPreFilterInput(event.target.value)}
                  placeholder='{"category": "ai", "status": "active"}'
                  mono
                />
              )}
            </div>
          </div>
        </section>

        {error && (
          <Alert tone="danger">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0 break-words">{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="shrink-0 rounded p-0.5 hover:bg-danger-200"
                aria-label="Dismiss vector search error"
              >
                <XIcon className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </Alert>
        )}

        <section aria-labelledby="vector-results-heading" aria-busy={loading} className="space-y-3">
          <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1">
            <h3 id="vector-results-heading" className="text-base font-semibold text-ink-900">Results</h3>
            {results !== null && (
              <p className="text-[13px] tabular-nums text-ink-500">
                {results.length} {results.length === 1 ? "ranked match" : "ranked matches"}
                {latencyMs !== null && <> · {latencyMs} ms</>}
              </p>
            )}
          </header>

          {results === null && !loading && !error && (
            <EmptyState
              className="rounded-card border border-ink-200 bg-white"
              icon={<SearchIcon className="h-6 w-6" aria-hidden="true" />}
              title="No search run yet"
              description="Enter a query vector and run a search to see matching documents."
            />
          )}

          {results?.length === 0 && (
            <EmptyState
              className="rounded-card border border-ink-200 bg-white"
              title="No matching documents"
              description="Try lowering the minimum score or checking the vector field name."
            />
          )}

          {results?.map((doc, index) => (
            <article key={doc.documentId || index} className="min-w-0 overflow-hidden rounded-card border border-ink-200 bg-white shadow-card">
              <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-ink-200 px-4 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="shrink-0 text-xs font-medium tabular-nums text-ink-500" title="Match rank">#{index + 1}</span>
                  <span className="truncate font-mono text-[13px] text-ink-800" title={doc.documentId}>{doc.documentId}</span>
                </div>
                {getScoreBadge(doc._score)}
              </header>
              <div className="p-3">
                <ObjectView value={doc} maxHeight={250} />
              </div>
            </article>
          ))}
        </section>
      </div>
    </div>
  );
};

export default VectorSearchTab;
