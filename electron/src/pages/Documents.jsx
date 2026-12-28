import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { useDbStore } from "../store/dbStore";
import apiClient from "../api/client";
import ObjectView from "../components/query/ObjectView";
import QueryEditor from "../components/query/QueryEditor";
import { parseExpression, parseLiteral, validate } from "../components/query/queryLanguage";
import InsertDocumentModal from "../components/document/InsertDocumentModal";
import UpdateDocumentModal from "../components/document/UpdateDocumentModal";
import DeleteDocumentModal from "../components/document/DeleteDocumentModal";
import CreateCollectionModal from "../components/collection/CreateCollectionModal";
import DeleteCollectionModal from "../components/collection/DeleteCollectionModal";
import DocumentCard from "../components/document/DocumentCard";
import { Skeleton } from "../components/ui/Feedback";
import QueryHistoryModal from "../components/query/QueryHistoryModal";
import SavedQueriesModal from "../components/query/SavedQueriesModal";
import VectorSearchTab from "../components/query/VectorSearchTab";

const Documents = () => {
  const {
    databases,
    collectionsMap,
    loadingCollections,
    pinnedCollections,
    togglePinCollection,
    selectedDatabase,
    selectedCollection,
    activeTab,
    setSelectedDatabase,
    setSelectedCollection,
    setActiveTab,
    fetchCollections,
    fetchDatabases,
    addCollectionLocally,
    removeCollectionLocally,
  } = useDbStore();

  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showSavedModal, setShowSavedModal] = useState(false);

  // Documents & Query state
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [totalDocs, setTotalDocs] = useState(0);
  const [queryLatency, setQueryLatency] = useState(null);
  const [activeFilterQuery, setActiveFilterQuery] = useState(null);

  const observer = useRef();
  const inspectorRef = useRef(null);
  const inspectorTriggerRef = useRef(null);
  const reducedMotion = useReducedMotion();
  const shortcutModifier = window.electronAPI?.platform === "darwin" ? "⌘" : "Ctrl";

  // Compass-style Filter Bar inputs (accepts relaxed JS object literals)
  const [filterStr, setFilterStr] = useState("");
  const [docIdInput, setDocIdInput] = useState("");
  const [sortStr, setSortStr] = useState("");
  const [projectStr, setProjectStr] = useState("");
  const [skipStr, setSkipStr] = useState("0");

  // Query Console state
  const [consoleQuery, setConsoleQuery] = useState("");
  const [consoleResults, setConsoleResults] = useState(null);
  const [consoleRunning, setConsoleRunning] = useState(false);
  const [consoleError, setConsoleError] = useState(null);

  // Modals state
  const [showInsertModal, setShowInsertModal] = useState(false);
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState(null);
  const [inspectorDoc, setInspectorDoc] = useState(null); // Side Drawer
  const [copiedInspectorId, setCopiedInspectorId] = useState(false);
  const [showCreateColl, setShowCreateColl] = useState(false);
  const [collToDelete, setCollToDelete] = useState(null);

  const inspectDocument = (document) => {
    inspectorTriggerRef.current = window.document.activeElement;
    setInspectorDoc(document);
    setCopiedInspectorId(false);
  };

  const closeInspector = () => {
    setInspectorDoc(null);
    inspectorTriggerRef.current?.focus();
  };

  useEffect(() => {
    if (inspectorDoc) inspectorRef.current?.focus();
  }, [inspectorDoc]);

  useEffect(() => {
    setInspectorDoc(null);
    setCopiedInspectorId(false);
  }, [selectedDatabase, selectedCollection]);

  // Sync console query when selected collection changes
  useEffect(() => {
    if (selectedCollection) {
      setConsoleQuery(`${selectedCollection}.query({}).exec()`);
      setConsoleResults(null);
      setConsoleError(null);
    }
  }, [selectedCollection]);

  // Extract known field keys from loaded documents to power autocomplete suggestions
  const collectionFields = useMemo(() => {
    const keySet = new Set([
      "name", "title", "email", "phone", "city", "state", "country", "address",
      "status", "role", "type", "description", "age", "price"
    ]);
    if (documents && documents.length > 0) {
      for (const doc of documents) {
        if (doc && typeof doc === "object") {
          Object.keys(doc).forEach((k) => {
            if (k !== "_id" && k !== "documentId" && k !== "updatedAt") {
              keySet.add(k);
            }
          });
        }
      }
    }
    return Array.from(keySet);
  }, [documents]);

  // Query Console diagnostics
  const consoleDiagnostics = useMemo(() => {
    if (!consoleQuery.trim() || !selectedCollection) return [];
    return validate(consoleQuery, selectedCollection);
  }, [consoleQuery, selectedCollection]);

  // Quick query examples for the Query Console
  const queryExamples = useMemo(() => {
    const col = selectedCollection || "collection";
    return [
      { label: "All documents", code: `${col}.query({}).exec()` },
      { label: "Exact match", code: `${col}.query({ status: 'active' }).exec()` },
      { label: "Comparison", code: `${col}.query({ age: { $gte: 18 } }).exec()` },
      { label: "Any of", code: `${col}.query({ status: { $in: ['active', 'pending'] } }).exec()` },
      { label: "Pattern", code: `${col}.query({ name: { $regex: '^a', $options: 'i' } }).exec()` },
      { label: "Aggregate", code: `${col}.aggregate([{ $match: {} }, { $group: { _id: '$status', total: { $sum: 1 } } }]).exec()` },
    ];
  }, [selectedCollection]);

  // Load documents with infinite scroll support
  const fetchDocuments = useCallback(async (pageNum = 1, append = false, queryFilter = activeFilterQuery) => {
    if (!selectedDatabase || !selectedCollection) return;
    if (append) {
      setLoadingMore(true);
    } else {
      setLoading(true);
      setError(null);
    }
    const start = performance.now();

    try {
      let res;
      if (queryFilter && Object.keys(queryFilter).length > 0) {
        res = await apiClient.post(
          `/api/operation/all/by-query/?dbName=${encodeURIComponent(selectedDatabase)}&collectionName=${encodeURIComponent(selectedCollection)}&page=${pageNum}&limit=25`,
          { query: queryFilter }
        );
      } else {
        res = await apiClient.get(
          `/api/operation/all/?dbName=${encodeURIComponent(selectedDatabase)}&collectionName=${encodeURIComponent(selectedCollection)}&page=${pageNum}&limit=25`
        );
      }

      const latency = Math.round(performance.now() - start);
      setQueryLatency(latency);

      const payload = res.data?.data?.data || res.data?.data || {};
      const fetchedDocs = Array.isArray(payload.documents)
        ? payload.documents
        : (Array.isArray(payload) ? payload : []);

      if (append) {
        setDocuments((prev) => [...prev, ...fetchedDocs]);
      } else {
        setDocuments(fetchedDocs);
      }

      const totalCount = payload.totalDocuments ?? (append ? documents.length + fetchedDocs.length : fetchedDocs.length);
      setTotalDocs(totalCount);

      // If we received fewer than 25 documents, we have reached the end
      setHasMore(fetchedDocs.length === 25);
    } catch (err) {
      console.error("Failed to load documents:", err);
      setError(err.response?.data?.message || err.message || "Failed to load documents");
      if (!append) {
        setDocuments([]);
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, [selectedDatabase, selectedCollection, activeFilterQuery, documents.length]);

  // Reset and fetch initial batch whenever selected collection or database changes
  useEffect(() => {
    if (selectedDatabase && selectedCollection) {
      setPage(1);
      setHasMore(true);
      setActiveFilterQuery(null);
      setFilterStr("");
      setSortStr("");
      setProjectStr("");
      setSkipStr("0");
      fetchDocuments(1, false, null);
    }
  }, [selectedDatabase, selectedCollection]);

  // Infinite scroll intersection observer attached to the last document element
  const loadDocuments = () => fetchDocuments(1, false);

  const lastDocumentElementRef = useCallback((node) => {
    if (loading || loadingMore) return;
    if (observer.current) observer.current.disconnect();

    observer.current = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && hasMore) {
        setPage((prevPage) => {
          const nextPage = prevPage + 1;
          fetchDocuments(nextPage, true, activeFilterQuery);
          return nextPage;
        });
      }
    });

    if (node) observer.current.observe(node);
  }, [loading, loadingMore, hasMore, fetchDocuments, activeFilterQuery]);

  // Apply Compass-style filter: parses relaxed JavaScript object syntax (no JSON required)
  const handleApplyFilter = async () => {
    if (!selectedDatabase || !selectedCollection) return;
    setError(null);

    let parsedFilter = {};
    if (filterStr.trim()) {
      let clean = filterStr.trim();
      if (!clean.startsWith("{") && !clean.startsWith("[")) {
        clean = `{ ${clean} }`;
      }
      try {
        parsedFilter = parseLiteral(clean);
      } catch {
        try {
          parsedFilter = JSON.parse(clean);
        } catch {
          // eslint-disable-next-line no-new-func
          parsedFilter = new Function(`return (${clean})`)();
        }
      }
    }

    if (docIdInput.trim()) {
      parsedFilter.documentId = docIdInput.trim();
    }

    setPage(1);
    setActiveFilterQuery(parsedFilter);
    fetchDocuments(1, false, parsedFilter);
  };

  const handleResetFilter = () => {
    setFilterStr("");
    setDocIdInput("");
    setSortStr("");
    setProjectStr("");
    setSkipStr("0");
    setPage(1);
    setActiveFilterQuery(null);
    fetchDocuments(1, false, null);
  };

  // Run Query in Console tab (supports query, aggregate, update, delete with full chaining)
  const handleRunConsoleQuery = async () => {
    if (!consoleQuery.trim() || !selectedDatabase || !selectedCollection) return;
    setConsoleRunning(true);
    setConsoleError(null);
    const start = performance.now();
    const trimmed = consoleQuery.trim();

    const recordSuccess = (latency, count, data, customAction = null) => {
      setConsoleResults({
        executionTime: `${latency}ms`,
        count,
        data,
      });
      window.electronAPI?.store?.saveQueryHistory?.({
        query: trimmed,
        collection: selectedCollection,
        database: selectedDatabase,
        durationMs: latency,
        status: "success",
      });
      if (customAction) {
        window.electronAPI?.store?.logActivity?.({
          action: customAction,
          database: selectedDatabase,
          collection: selectedCollection,
          details: trimmed,
        });
      }
    };

    try {
      const parsed = parseExpression(trimmed);

      if (parsed) {
        const rootMethod = parsed.rootMethod || parsed.method;

        if (rootMethod === "aggregate") {
          const payload = parseLiteral(parsed.args || "[]");
          const res = await apiClient.post(
            `/api/operation/aggregate/?dbName=${encodeURIComponent(selectedDatabase)}&collectionName=${encodeURIComponent(selectedCollection)}`,
            { aggregation: payload }
          );
          const docs = res.data?.data?.documents || res.data?.data || [];
          const latency = Math.round(performance.now() - start);
          recordSuccess(latency, docs.length, docs);
          return;
        }

        if (rootMethod === "update") {
          const filter = parseLiteral(parsed.args || "{}");
          const updateCall = parsed.chain.find((c) => c.name === "UpdateOne" || c.name === "UpdateMany");
          const updateData = updateCall ? parseLiteral(updateCall.args || "{}") : {};
          const isMany = updateCall?.name === "UpdateMany";

          const res = await apiClient.put(
            `/api/operation/update/by-query/?dbName=${encodeURIComponent(selectedDatabase)}&collectionName=${encodeURIComponent(selectedCollection)}&isMany=${isMany}`,
            { query: filter, update: updateData }
          );

          const latency = Math.round(performance.now() - start);
          const count = res.data?.data?.count ?? (res.data?.data?.matchedCount || 1);
          recordSuccess(latency, count, res.data?.data || res.data, "query_update");
          return;
        }

        if (rootMethod === "delete") {
          const filter = parseLiteral(parsed.args || "{}");
          const deleteCall = parsed.chain.find((c) => c.name === "deleteOne" || c.name === "deleteMany");
          const isMany = deleteCall?.name === "deleteMany";

          const res = await apiClient.delete(
            `/api/operation/delete/by-query/?dbName=${encodeURIComponent(selectedDatabase)}&collectionName=${encodeURIComponent(selectedCollection)}&isMany=${isMany}`,
            { data: { query: filter } }
          );

          const latency = Math.round(performance.now() - start);
          const count = res.data?.data?.count ?? (isMany ? "all matching" : 1);
          recordSuccess(latency, count, res.data?.data || res.data, "query_delete");
          return;
        }

        // Method is query - extract any chained .Limit(), .Skip(), .Sort(), .project()
        const filter = parseLiteral(parsed.args || "{}");
        let limitVal = 25;
        let skipVal = 0;
        let sortVal = undefined;

        for (const call of parsed.chain) {
          if (call.name === "Limit") {
            const num = Number(call.args.trim());
            if (!isNaN(num) && num > 0) limitVal = num;
          } else if (call.name === "Skip") {
            const num = Number(call.args.trim());
            if (!isNaN(num) && num >= 0) skipVal = num;
          } else if (call.name === "Sort") {
            try {
              sortVal = parseLiteral(call.args);
            } catch {
              // ignore
            }
          }
        }

        const res = await apiClient.post(
          `/api/operation/all/by-query/?dbName=${encodeURIComponent(selectedDatabase)}&collectionName=${encodeURIComponent(selectedCollection)}&page=1&limit=${limitVal}&skip=${skipVal}`,
          { query: filter, limit: limitVal, skip: skipVal, sort: sortVal }
        );

        const payloadData = res.data?.data?.data || res.data?.data || {};
        const docs = Array.isArray(payloadData.documents) ? payloadData.documents : (Array.isArray(payloadData) ? payloadData : []);
        const latency = Math.round(performance.now() - start);
        recordSuccess(latency, docs.length, docs);
        return;
      }

      // If not a method expression, treat as direct object literal: { status: 'active' }
      let cleanObj = trimmed;
      if (!cleanObj.startsWith("{") && !cleanObj.startsWith("[")) {
        cleanObj = `{ ${cleanObj} }`;
      }
      const rawFilter = parseLiteral(cleanObj);
      const res = await apiClient.post(
        `/api/operation/all/by-query/?dbName=${encodeURIComponent(selectedDatabase)}&collectionName=${encodeURIComponent(selectedCollection)}&page=1&limit=25`,
        { query: rawFilter }
      );
      const payloadData = res.data?.data?.data || res.data?.data || {};
      const docs = Array.isArray(payloadData.documents) ? payloadData.documents : (Array.isArray(payloadData) ? payloadData : []);
      const latency = Math.round(performance.now() - start);
      recordSuccess(latency, docs.length, docs);
    } catch (err) {
      console.error("Query console error:", err);
      const latency = Math.round(performance.now() - start);
      const errorMsg = err.response?.data?.message || err.message || "Failed to execute query";
      setConsoleError(errorMsg);
      setConsoleResults(null);
      window.electronAPI?.store?.saveQueryHistory?.({
        query: trimmed,
        collection: selectedCollection,
        database: selectedDatabase,
        durationMs: latency,
        status: "error",
        error: errorMsg,
      });
    } finally {
      setConsoleRunning(false);
    }
  };

  const copyToClipboard = (val) => {
    const text = typeof val === "object" ? JSON.stringify(val, null, 2) : String(val);
    navigator.clipboard.writeText(text);
  };

  // ==========================================
  // VIEW 1: No Database Selected Placeholder
  // ==========================================
  if (!selectedDatabase) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 text-center bg-slate-50">
        <div className="h-16 w-16 rounded-2xl bg-brand-100 text-brand-700 flex items-center justify-center mb-4 border border-brand-200 shadow-xs">
          <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <ellipse cx="12" cy="6" rx="8" ry="3" strokeWidth={1.8} />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6" />
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
          </svg>
        </div>
        <h2 className="text-xl font-semibold text-slate-800 mb-1">Select a Database to Explore</h2>
        <p className="text-sm text-slate-500 max-w-md mb-6">
          Choose an existing database from the left explorer tree or create a new database to start managing collections and documents.
        </p>
      </div>
    );
  }

  // ==========================================
  // VIEW 2: Database Overview (No collection selected)
  // ==========================================
  if (!selectedCollection) {
    const colls = collectionsMap[selectedDatabase] || [];
    const isCollLoading = !collectionsMap[selectedDatabase] && !!loadingCollections?.[selectedDatabase];

    return (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-slate-50">
        {/* Database Header */}
        <div className="min-h-16 border-b border-slate-200 bg-white px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-lg bg-brand-100 text-brand-700 flex items-center justify-center border border-brand-200 font-semibold">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <ellipse cx="12" cy="6" rx="8" ry="3" strokeWidth={1.8} />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6" />
              </svg>
            </div>
            <div>
              <h1 className="truncate text-lg font-semibold text-slate-900" title={selectedDatabase}>{selectedDatabase}</h1>
              {isCollLoading ? (
                <Skeleton className="h-3 w-20 mt-1" />
              ) : (
                <p className="text-xs text-slate-500 font-mono">
                  {colls.length} {colls.length === 1 ? "Collection" : "Collections"}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowCreateColl(true)}
              className="px-3 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              New Collection
            </button>
          </div>
        </div>

        {/* Collections Grid */}
        <div className="flex-1 overflow-y-auto p-6">
          <div className="max-w-6xl mx-auto space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium text-slate-600 break-all">
                Collections in {selectedDatabase}
              </h2>
            </div>

            {isCollLoading ? (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-4">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs space-y-3">
                    <div className="flex items-center justify-between">
                      <Skeleton className="h-8 w-8 rounded-lg" />
                      <Skeleton className="h-4 w-12 rounded-full" />
                    </div>
                    <Skeleton className="h-5 w-3/4 rounded" />
                    <Skeleton className="h-3 w-1/2 rounded" />
                  </div>
                ))}
              </div>
            ) : colls.length === 0 ? (
              <div className="bg-white border border-slate-200 rounded-xl p-12 text-center shadow-xs">
                <div className="h-12 w-12 rounded-xl bg-slate-100 text-slate-400 flex items-center justify-center mx-auto mb-3">
                  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                  </svg>
                </div>
                <h3 className="text-sm font-semibold text-slate-800 mb-1">No Collections Yet</h3>
                <p className="text-xs text-slate-500 mb-4 max-w-sm mx-auto">
                  Create your first collection in this database to begin storing documents.
                </p>
                <button
                  onClick={() => setShowCreateColl(true)}
                  className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold shadow-xs"
                >
                  Create Collection
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,230px),1fr))] gap-4">
                {colls.map((c) => {
                  const name = c.name || c;
                  const docCount = typeof c === "object" && typeof c.count === "number" ? c.count : 0;
                  const isPinned = pinnedCollections?.some((p) => p.dbName === selectedDatabase && p.collName === name);

                  return (
                    <div
                      key={name}
                      onClick={() => setSelectedCollection(selectedDatabase, name)}
                      onKeyDown={(event) => {
                        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                          event.preventDefault();
                          setSelectedCollection(selectedDatabase, name);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      aria-label={`Open ${name}`}
                      className="bg-white border border-slate-200 hover:border-brand-500 rounded-2xl p-5 shadow-card transition-[border-color,box-shadow] cursor-pointer group hover:shadow-raised"
                    >
                      <div className="flex items-center justify-between mb-3">
                        <div className="h-8 w-8 rounded-lg bg-slate-100 group-hover:bg-brand-50 text-slate-600 group-hover:text-brand-700 flex items-center justify-center transition-colors">
                          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                          </svg>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              togglePinCollection(selectedDatabase, name);
                            }}
                            title={isPinned ? "Unpin collection" : "Pin collection"}
                            className={`p-1 rounded-md transition-colors ${
                              isPinned
                                ? "text-amber-500 hover:text-amber-600 bg-amber-50"
                                : "text-slate-300 hover:text-amber-500 hover:bg-slate-100"
                            }`}
                          >
                            <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 20 20">
                              <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                            </svg>
                          </button>
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-mono font-medium bg-slate-100 text-slate-600 group-hover:bg-brand-50 group-hover:text-brand-700 transition-colors">
                            {docCount.toLocaleString()} {docCount === 1 ? "doc" : "docs"}
                          </span>
                        </div>
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 group-hover:text-brand-700 transition-colors truncate">
                        {name}
                      </h3>
                      <p className="text-xs text-slate-400 mt-1 font-mono">
                        {docCount.toLocaleString()} {docCount === 1 ? "document" : "documents"} · Click to open
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <CreateCollectionModal
          isOpen={showCreateColl}
          databaseName={selectedDatabase}
          onClose={() => setShowCreateColl(false)}
          onCollectionCreated={(newCollName) => {
            setShowCreateColl(false);
            addCollectionLocally(selectedDatabase, newCollName);
            setSelectedCollection(selectedDatabase, newCollName);
            window.electronAPI?.store?.logActivity?.({
              action: "create_collection",
              database: selectedDatabase,
              collection: newCollName,
              details: `Created collection ${newCollName}`,
            });
          }}
        />
      </div>
    );
  }

  // ==========================================
  // VIEW 3: Collection Workspace
  // ==========================================
  return (
    <div className="collection-workspace flex-1 min-h-0 flex flex-col overflow-hidden bg-slate-50 font-sans">
      {/* Top Collection Breadcrumb Bar */}
      <div className="border-b border-slate-200 bg-white px-5 py-4 flex flex-col gap-4 shrink-0">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <button
            type="button"
            onClick={() => setSelectedCollection(selectedDatabase, "")}
            title={selectedDatabase}
            className="min-w-0 max-w-[40%] truncate rounded text-slate-500 hover:text-brand-700 transition-colors"
          >
            {selectedDatabase}
          </button>
          <span className="text-slate-300">/</span>
          <span title={selectedCollection} className="min-w-0 truncate text-base font-semibold text-slate-900">
            {selectedCollection}
          </span>
          {(() => {
            const isPinned = pinnedCollections?.some((p) => p.dbName === selectedDatabase && p.collName === selectedCollection);
            return (
              <button
                type="button"
                onClick={() => togglePinCollection(selectedDatabase, selectedCollection)}
                title={isPinned ? "Unpin collection" : "Pin collection"}
                className={`p-1 rounded-md transition-colors ${
                  isPinned
                    ? "text-amber-500 hover:text-amber-600 bg-amber-50"
                    : "text-slate-400 hover:text-amber-500 hover:bg-slate-100"
                }`}
              >
                <svg className="w-3.5 h-3.5 fill-current" viewBox="0 0 20 20">
                  <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                </svg>
              </button>
            );
          })()}
        </div>

        {/* Tab Switcher & Action Buttons (Documents & Query Console only) */}
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Collection view" className="mr-auto flex p-1 bg-slate-100 rounded-[10px] text-xs font-medium text-slate-600">
            <button
              onClick={() => setActiveTab("documents")}
              aria-pressed={activeTab === "documents"}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                activeTab === "documents"
                  ? "bg-white text-brand-700 shadow-xs font-semibold"
                  : "hover:text-slate-900"
              }`}
            >
              Documents
            </button>
            <button
              onClick={() => setActiveTab("query")}
              aria-pressed={activeTab === "query"}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                activeTab === "query"
                  ? "bg-white text-brand-700 shadow-xs font-semibold"
                  : "hover:text-slate-900"
              }`}
            >
              Query Console
            </button>
            <button
              onClick={() => setActiveTab("vector")}
              aria-pressed={activeTab === "vector"}
              className={`px-3 py-1.5 rounded-lg transition-colors flex items-center gap-1.5 ${
                activeTab === "vector"
                  ? "bg-white text-brand-700 shadow-xs font-semibold"
                  : "hover:text-slate-900"
              }`}
            >
              <svg className="w-3.5 h-3.5 text-brand-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9.75 3.104v5.714a2.25 2.25 0 01-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 014.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0112 15a9.065 9.065 0 00-6.23-.693L5 14.5m14.8.8l1.402 1.402c1.232 1.232.65 3.318-1.067 3.611A48.309 48.309 0 0112 21c-2.773 0-5.491-.235-8.135-.687-1.718-.293-2.3-2.379-1.067-3.61L5 14.5" />
              </svg>
              Vector Search
            </button>
          </div>

          {activeTab === "documents" && (
            <button
              onClick={() => setShowInsertModal(true)}
              className="px-3 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Insert Document
            </button>
          )}

          <button
            onClick={() => setCollToDelete(selectedCollection)}
            title="Drop Collection"
            aria-label="Drop collection"
            className="p-1 text-slate-400 hover:text-red-600 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
            </svg>
          </button>
        </div>
      </div>

      {/* ==========================================
          TAB 1: DOCUMENTS (Compass-style Filter & Table)
         ========================================== */}
      {activeTab === "documents" && (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="collection-filters shrink-0 border-b border-slate-200 bg-white px-5 py-3">
            <label className="filter-expression flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-100">
              <span className="shrink-0 text-xs font-medium text-slate-500">Filter</span>
              <input type="text" value={filterStr} onChange={(event) => setFilterStr(event.target.value)} onKeyDown={(event) => event.key === "Enter" && handleApplyFilter()} placeholder="{ status: 'active' }" className="min-w-0 w-full bg-transparent text-xs font-mono text-slate-800 focus:outline-none" />
            </label>
            <label className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-100">
              <span className="shrink-0 text-xs font-medium text-slate-500">ID</span>
              <input type="text" value={docIdInput} onChange={(event) => setDocIdInput(event.target.value)} onKeyDown={(event) => event.key === "Enter" && handleApplyFilter()} placeholder="Document ID" className="min-w-0 w-full bg-transparent text-xs font-mono text-slate-800 focus:outline-none" />
              {docIdInput && <button type="button" onClick={() => setDocIdInput("")} aria-label="Clear document ID" className="text-slate-500 hover:text-slate-900">×</button>}
            </label>
            <label className="flex min-w-0 items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-100">
              <span className="shrink-0 text-xs font-medium text-slate-500">Sort</span>
              <input type="text" value={sortStr} onChange={(event) => setSortStr(event.target.value)} onKeyDown={(event) => event.key === "Enter" && handleApplyFilter()} placeholder="{ _id: -1 }" className="min-w-0 w-full bg-transparent text-xs font-mono text-slate-800 focus:outline-none" />
            </label>
            <div className="filter-actions flex items-center gap-2">
              <button onClick={handleApplyFilter} className="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-brand-700">Find</button>
              <button onClick={handleResetFilter} className="rounded-lg px-3 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100">Reset</button>
            </div>
          </div>
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200/70 px-5 py-2 text-xs text-slate-500">
            <span className="tabular-nums">{documents.length.toLocaleString()} of {totalDocs.toLocaleString()} documents</span>
            {queryLatency !== null && <span className="tabular-nums">{queryLatency} ms</span>}
          </div>

          {/* Error Banner */}
          {error && (
            <div className="px-4 py-2 bg-red-50 border-b border-red-200 text-red-700 text-xs flex items-center justify-between">
              <span>{error}</span>
              <button aria-label="Dismiss error" onClick={() => setError(null)} className="text-red-500 hover:text-red-700">✕</button>
            </div>
          )}

          {/* Content Area: Table / JSON List with Drawer */}
          <div className="relative flex-1 min-h-0 flex overflow-hidden">
            <div className="min-w-0 flex-1 overflow-auto bg-slate-50">
              {loading && documents.length === 0 ? (
                <div className="p-8 text-center text-slate-400 text-xs font-mono">Loading documents...</div>
              ) : documents.length === 0 ? (
                <div className="p-12 text-center text-slate-400 text-xs">
                  <p className="font-semibold text-slate-600 mb-1">No matching documents</p>
                  <p>Try clearing your filter or inserting a new document.</p>
                </div>
              ) : (
                /* Card-based Document View with Infinite Scroll */
                <div className="p-4">
                    {documents.map((doc, idx) => (
                      <DocumentCard
                        key={doc._id || doc.documentId || idx}
                        doc={doc}
                        idx={idx}
                        lastDocRef={idx === documents.length - 1 ? lastDocumentElementRef : null}
                        isSelected={Boolean(inspectorDoc) && (inspectorDoc === doc || Boolean(doc._id || doc.documentId) && (inspectorDoc._id || inspectorDoc.documentId) === (doc._id || doc.documentId))}
                        onInspect={inspectDocument}
                        onEdit={(d) => {
                          setSelectedDoc(d);
                          setShowUpdateModal(true);
                        }}
                        onDelete={(d) => {
                          setSelectedDoc(d);
                          setShowDeleteModal(true);
                        }}
                        copyToClipboard={copyToClipboard}
                      />
                    ))}

                  {/* Loading indicator for infinite scroll */}
                  {loadingMore && (
                    <div className="flex justify-center items-center py-4">
                      <svg
                        className="animate-spin h-5 w-5 text-brand-600"
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                        />
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                        />
                      </svg>
                    </div>
                  )}

                  {/* End of results message */}
                  {!loading && !loadingMore && !hasMore && documents.length > 0 && (
                    <div className="text-center py-4 text-slate-400 text-xs font-mono border-t border-slate-100 mt-4">
                      You&apos;ve reached the end of the results. ({documents.length} document{documents.length !== 1 ? "s" : ""})
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Side Document Inspector Drawer */}
            <AnimatePresence initial={false}>
            {inspectorDoc && (
              <motion.aside
                ref={inspectorRef}
                tabIndex={-1}
                aria-label="Document inspector"
                onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); closeInspector(); } }}
                initial={{ opacity: 0, x: reducedMotion ? 0 : 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: reducedMotion ? 0 : 16 }}
                transition={{ duration: reducedMotion ? 0 : 0.2 }}
                className="document-inspector border-l border-slate-200 bg-white flex flex-col justify-between shrink-0 outline-none"
              >
                <div className="p-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-slate-800">Document Inspector</h3>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <p className="text-xs font-mono text-slate-400 truncate">
                        ID: {inspectorDoc._id || inspectorDoc.documentId}
                      </p>
                      <button
                        type="button"
                        onClick={async () => {
                          const id = String(inspectorDoc._id || inspectorDoc.documentId || "");
                          if (!id) return;
                          try {
                            await navigator.clipboard.writeText(id);
                            setCopiedInspectorId(true);
                          } catch {
                            setError("Could not copy the document ID.");
                          }
                        }}
                        onBlur={() => setCopiedInspectorId(false)}
                        aria-label={copiedInspectorId ? "Document ID copied" : "Copy document ID"}
                        className="p-0.5 rounded text-slate-400 hover:text-brand-700 hover:bg-slate-200 transition-colors shrink-0 cursor-pointer"
                        title={copiedInspectorId ? "Copied!" : "Copy ID"}
                      >
                        {copiedInspectorId ? (
                          <svg className="w-3 h-3 text-brand-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                          </svg>
                        ) : (
                          <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                          </svg>
                        )}
                      </button>
                    </div>
                  </div>
                  <button
                    aria-label="Close document inspector"
                    onClick={closeInspector}
                    className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200 cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                <div className="flex-1 overflow-auto p-3 bg-slate-50">
                  <ObjectView value={(() => {
                    if (!inspectorDoc || typeof inspectorDoc !== "object") return inspectorDoc;
                    const { _id, documentId, updatedAt, ...rest } = inspectorDoc;
                    return rest;
                  })()} maxHeight={600} />
                </div>

                <div className="p-3 border-t border-slate-200 bg-white flex items-center justify-between">
                  <button
                    onClick={() => copyToClipboard(inspectorDoc)}
                    className="px-3 py-1.5 rounded-md text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 transition-colors cursor-pointer"
                  >
                    Copy JSON
                  </button>
                  <button
                    onClick={() => {
                      setSelectedDoc(inspectorDoc);
                      setShowUpdateModal(true);
                    }}
                    className="px-3 py-1.5 rounded-md text-xs font-semibold text-white bg-brand-600 hover:bg-brand-700 transition-colors cursor-pointer"
                  >
                    Edit Document
                  </button>
                </div>
              </motion.aside>
            )}
            </AnimatePresence>
          </div>
        </div>
      )}

      {/* ==========================================
          TAB 2: QUERY CONSOLE
         ========================================== */}
      {activeTab === "query" && (
        <div className="flex-1 min-h-0 flex flex-col overflow-y-auto p-5 bg-slate-50">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div>
              <h2 className="text-sm font-semibold text-slate-800">Interactive Query Console</h2>
              <p className="text-xs text-slate-500">
                Run JavaScript queries or aggregations against <span className="font-mono font-semibold text-brand-700">{selectedCollection}</span>.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSavedModal(true)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-brand-500 hover:text-brand-700 text-slate-700 text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
              >
                <svg className="w-3.5 h-3.5 text-brand-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z" />
                </svg>
                Saved
              </button>
              <button
                type="button"
                onClick={() => setShowHistoryModal(true)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:border-brand-500 hover:text-brand-700 text-slate-700 text-xs font-semibold flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer"
              >
                <svg className="w-3.5 h-3.5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                History
              </button>
              <button
                onClick={handleRunConsoleQuery}
                disabled={consoleRunning}
                className="px-4 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:bg-slate-300 text-white text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M14.752 11.168l-3.197-2.132A1 1 0 0010 9.87v4.263a1 1 0 001.555.832l3.197-2.132a1 1 0 000-1.664z" />
                </svg>
                {consoleRunning ? "Running..." : `Run Query (${shortcutModifier}+Enter)`}
              </button>
            </div>
          </div>

          {/* Quick Example Query Pills */}
          <div className="flex shrink-0 items-center gap-1.5 flex-wrap mb-3">
            <span className="text-xs font-semibold text-slate-500 mr-1">Examples:</span>
            {queryExamples.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => setConsoleQuery(ex.code)}
                title={ex.code}
                className="px-2.5 py-0.5 rounded-full border border-slate-200 bg-white hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 text-slate-600 text-xs font-medium transition-colors cursor-pointer"
              >
                {ex.label}
              </button>
            ))}
          </div>

          {/* QueryEditor with full autocomplete & diagnostics */}
          <div className="mb-2 shrink-0">
            <QueryEditor
              value={consoleQuery}
              onChange={setConsoleQuery}
              collectionName={selectedCollection}
              fields={collectionFields}
              diagnostics={consoleDiagnostics}
              onSubmit={handleRunConsoleQuery}
              minHeight={150}
              maxHeight={220}
            />
          </div>

          {/* Keyboard hints */}
          <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs text-slate-500 mb-3 font-sans">
            <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono text-xs">{shortcutModifier}</kbd>
            <span>+</span>
            <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono text-xs">Space</kbd>
            <span>suggestions</span>
            <span className="mx-1">•</span>
            <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono text-xs">{shortcutModifier}</kbd>
            <span>+</span>
            <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono text-xs">Enter</kbd>
            <span>run query</span>
          </div>

          {/* Query Results */}
          <div className="flex-1 flex flex-col min-h-60 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="px-4 py-2 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-xs text-slate-700 font-medium">
              <span>Query Results</span>
              {consoleResults && (
                <span className="font-mono text-brand-700 font-semibold">
                  {consoleResults.executionTime} • {consoleResults.count} matches
                </span>
              )}
            </div>

            <div className="flex-1 overflow-auto p-3 bg-slate-50">
              {consoleError ? (
                <div className="p-3 bg-red-50 text-red-700 rounded-lg text-xs font-mono">{consoleError}</div>
              ) : consoleResults ? (
                <ObjectView value={consoleResults.data} maxHeight={500} />
              ) : (
                <div className="text-center py-12 text-slate-400 text-xs font-mono">
                  Write a query above and press “Run Query” ({shortcutModifier}+Enter)
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==========================================
          TAB 3: VECTOR SEARCH
         ========================================== */}
      {activeTab === "vector" && (
        <VectorSearchTab
          selectedDatabase={selectedDatabase}
          selectedCollection={selectedCollection}
        />
      )}

      {/* Modals with autocomplete field suggestions */}
      <InsertDocumentModal
        isOpen={showInsertModal}
        databaseName={selectedDatabase}
        collectionName={selectedCollection}
        fields={collectionFields}
        onClose={() => setShowInsertModal(false)}
        onDocumentInserted={() => {
          setShowInsertModal(false);
          loadDocuments();
          window.electronAPI?.store?.logActivity?.({
            action: "document_insert",
            database: selectedDatabase,
            collection: selectedCollection,
            details: "Inserted new document",
          });
        }}
      />

      <UpdateDocumentModal
        isOpen={showUpdateModal}
        databaseName={selectedDatabase}
        collectionName={selectedCollection}
        document={selectedDoc}
        fields={collectionFields}
        onClose={() => {
          setShowUpdateModal(false);
          setSelectedDoc(null);
        }}
        onDocumentUpdated={() => {
          const docId = selectedDoc?._id || selectedDoc?.documentId || "";
          setShowUpdateModal(false);
          setSelectedDoc(null);
          loadDocuments();
          window.electronAPI?.store?.logActivity?.({
            action: "document_update",
            database: selectedDatabase,
            collection: selectedCollection,
            details: `Updated document ${docId}`,
          });
        }}
      />

      <DeleteDocumentModal
        isOpen={showDeleteModal}
        databaseName={selectedDatabase}
        collectionName={selectedCollection}
        documentId={selectedDoc?._id || selectedDoc?.documentId}
        onClose={() => {
          setShowDeleteModal(false);
          setSelectedDoc(null);
        }}
        onDocumentDeleted={() => {
          const docId = selectedDoc?._id || selectedDoc?.documentId || "";
          setShowDeleteModal(false);
          setSelectedDoc(null);
          loadDocuments();
          window.electronAPI?.store?.logActivity?.({
            action: "document_delete",
            database: selectedDatabase,
            collection: selectedCollection,
            details: `Deleted document ${docId}`,
          });
        }}
      />

      <DeleteCollectionModal
        isOpen={!!collToDelete}
        databaseName={selectedDatabase}
        collectionName={collToDelete}
        onClose={() => setCollToDelete(null)}
        onCollectionDeleted={(deletedName) => {
          setCollToDelete(null);
          removeCollectionLocally(selectedDatabase, deletedName);
          setSelectedCollection(selectedDatabase, "");
          window.electronAPI?.store?.logActivity?.({
            action: "drop_collection",
            database: selectedDatabase,
            collection: deletedName,
            details: `Dropped collection ${deletedName}`,
          });
        }}
      />

      <QueryHistoryModal
        isOpen={showHistoryModal}
        onClose={() => setShowHistoryModal(false)}
        onSelectQuery={(q) => setConsoleQuery(q)}
        currentCollection={selectedCollection}
        currentDatabase={selectedDatabase}
      />

      <SavedQueriesModal
        isOpen={showSavedModal}
        onClose={() => setShowSavedModal(false)}
        currentQuery={consoleQuery}
        onSelectQuery={(q) => setConsoleQuery(q)}
        currentCollection={selectedCollection}
        currentDatabase={selectedDatabase}
      />
    </div>
  );
};

export default Documents;
