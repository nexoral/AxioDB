import { useState, useCallback, type ChangeEvent, type DragEvent } from "react";
import axios from "axios";
import { motion, AnimatePresence } from "framer-motion";
import apiClient from "../api/client";
import authApi from "../api/authApi";
import { useConnectionStore } from "../store/connectionStore";
import { useDbStore } from "../store/dbStore";
import { formatBytes } from "../utils/format";
import {
  ArchiveIcon,
  CheckCircleIcon,
  DatabaseIcon,
  DocumentTextIcon,
  DownloadIcon,
  ExclamationCircleIcon,
  FolderOpenIcon,
  InformationCircleIcon,
  UploadIcon,
  XIcon,
} from "@heroicons/react/outline";

interface SelectedArchive {
  name: string;
  size: number;
  filePath?: string | null;
  rawFile?: File;
}

type ElectronFile = File & { path?: string };

const Import = () => {
  const [selectedFile, setSelectedFile] = useState<SelectedArchive | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<"success" | "error" | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  const [exportingDb, setExportingDb] = useState<string | null>(null);
  const [exportStatus, setExportStatus] = useState<"success" | "error" | null>(null);
  const [exportError, setExportError] = useState("");
  const [exportSuccess, setExportSuccess] = useState("");

  const getBaseUrl = useConnectionStore((state) => state.getBaseUrl);
  const fetchDatabases = useDbStore((state) => state.fetchDatabases);
  const databases = useDbStore((state) => state.databases);
  const loadingDatabases = useDbStore((state) => state.loadingTree);

  const validateFile = (name: string): boolean => {
    const allowed = [".zip", ".tar", ".tar.gz", ".tgz"];
    const lower = name.toLowerCase();
    const isValid = allowed.some((ext) => lower.endsWith(ext));
    if (!isValid) {
      setErrorMessage("Please select a valid database backup archive (.zip, .tar, .tar.gz, .tgz)");
      setUploadStatus("error");
      return false;
    }
    return true;
  };

  const handleNativeSelect = async () => {
    try {
      if (window.electronAPI?.selectImportFile) {
        const result = (await window.electronAPI.selectImportFile()) as {
          name?: string;
          fileName?: string;
          size?: number;
          fileSize?: number;
          filePath?: string;
        } | null;
        if (result && result.filePath) {
          setSelectedFile({
            name: result.name || result.fileName || "backup.tar.gz",
            size: result.size ?? result.fileSize ?? 0,
            filePath: result.filePath,
          });
          setUploadStatus(null);
          setErrorMessage("");
        }
      } else {
        document.getElementById("archive-input")?.click();
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to open file picker");
    }
  };

  const handleDrag = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  }, []);

  const handleDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      const dropped = e.dataTransfer.files[0] as ElectronFile;
      if (validateFile(dropped.name)) {
        setSelectedFile({
          name: dropped.name,
          size: dropped.size,
          filePath: dropped.path || null,
          rawFile: dropped,
        });
        setUploadStatus(null);
        setErrorMessage("");
      }
    }
  }, []);

  const handleInputSelect = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] as ElectronFile | undefined;
    if (file && validateFile(file.name)) {
      setSelectedFile({
        name: file.name,
        size: file.size,
        filePath: file.path || null,
        rawFile: file,
      });
      setUploadStatus(null);
      setErrorMessage("");
    }
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      setErrorMessage("Please select a database backup archive to import");
      setUploadStatus("error");
      return;
    }

    setUploading(true);
    setUploadStatus(null);
    setErrorMessage("");
    setSuccessMessage("");

    try {
      const baseUrl = getBaseUrl();
      const targetUrl = `${baseUrl.replace(/\/+$/, "")}/api/db/import-database/`;

      if (selectedFile.filePath && window.electronAPI?.uploadDatabase) {
        const res = await window.electronAPI.uploadDatabase(selectedFile.filePath, targetUrl);
        const dataObj = res.data && typeof res.data === "object" ? (res.data as { message?: string }) : null;
        const msg = dataObj?.message || res.message || "Database imported and initialized successfully!";
        setSuccessMessage(msg);
      } else if (selectedFile.rawFile) {
        const formData = new FormData();
        formData.append("file", selectedFile.rawFile);
        const res = await apiClient.post<{ message?: string }>("/api/db/import-database/", formData, {
          headers: { "Content-Type": "multipart/form-data" },
        });
        const msg = res.data?.message || "Database imported and initialized successfully!";
        setSuccessMessage(msg);
      } else {
        throw new Error("No file path or file payload available for upload");
      }

      setUploadStatus("success");
      setSelectedFile(null);
      void fetchDatabases();
    } catch (err) {
      setUploadStatus("error");
      const msg =
        axios.isAxiosError<{ message?: string }>(err) && err.response?.data?.message
          ? err.response.data.message
          : err instanceof Error
          ? err.message
          : "Failed to import database archive.";
      setErrorMessage(msg);
    } finally {
      setUploading(false);
    }
  };

  const removeFile = () => {
    setSelectedFile(null);
    setUploadStatus(null);
    setErrorMessage("");
    setSuccessMessage("");
  };

  const handleExportDatabase = async (dbName: string) => {
    setExportingDb(dbName);
    setExportStatus(null);
    setExportError("");
    setExportSuccess("");

    try {
      const result = await authApi.exportDatabase(dbName);
      if (result.canceled) return;
      setExportStatus("success");
      setExportSuccess(`${dbName}.tar.gz exported successfully`);
    } catch (err) {
      setExportStatus("error");
      setExportError(
        err instanceof Error ? err.message : "Failed to export database. Please try again."
      );
    } finally {
      setExportingDb(null);
    }
  };

  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-ink-50 px-5 py-6 sm:px-7 xl:px-9">
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22 }}
        className="mx-auto w-full max-w-[120rem]"
      >
        <header className="mb-6 flex items-end justify-between gap-5">
          <div>
            <p className="text-sm font-medium text-brand-700">Data movement</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink-900">Import &amp; export</h1>
            <p className="mt-1 text-sm text-ink-500">Restore an archive or download a database backup.</p>
          </div>
          <div className="hidden items-center gap-2 rounded-lg border border-ink-200 bg-white px-3 py-2 text-xs text-ink-500 sm:flex">
            <ArchiveIcon className="h-4 w-4 text-ink-400" aria-hidden="true" />
            <span>ZIP, TAR, TAR.GZ, TGZ</span>
          </div>
        </header>

        <div className="grid items-start gap-5" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 25rem), 1fr))" }}>
          <section className="overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-card">
            <div className="flex items-start gap-3 border-b border-ink-200 px-5 py-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                <UploadIcon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-ink-900">Import an archive</h2>
                <p className="mt-0.5 text-sm text-ink-500">Choose a backup file to restore on this server.</p>
              </div>
            </div>

            <div className="space-y-4 p-5">
              <input
                type="file"
                id="archive-input"
                className="hidden"
                accept=".zip,.tar,.tar.gz,.tgz"
                onChange={handleInputSelect}
                disabled={uploading}
              />
              <div
                onDragEnter={handleDrag}
                onDragLeave={handleDrag}
                onDragOver={handleDrag}
                onDrop={handleDrop}
                className={`rounded-xl border border-dashed p-5 transition-colors ${
                  dragActive
                    ? "border-brand-500 bg-brand-50/70"
                    : selectedFile
                      ? "border-brand-300 bg-brand-50/30"
                      : "border-ink-300 bg-ink-50/70 hover:border-ink-400"
                }`}
              >
                <AnimatePresence mode="wait">
                  {!selectedFile ? (
                    <motion.div
                      key="prompt"
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="flex min-h-40 flex-col items-center justify-center text-center"
                    >
                      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-brand-700 shadow-sm ring-1 ring-ink-200">
                        <FolderOpenIcon className="h-6 w-6" aria-hidden="true" />
                      </div>
                      <p className="text-sm font-medium text-ink-800">Drop a backup archive here</p>
                      <p className="mt-1 text-xs text-ink-500">or choose a file from your computer</p>
                      <button
                        type="button"
                        onClick={() => void handleNativeSelect()}
                        className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-medium text-white shadow-sm transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2"
                      >
                        <FolderOpenIcon className="h-4 w-4" aria-hidden="true" />
                        Browse files
                      </button>
                    </motion.div>
                  ) : (
                    <motion.div
                      key="selected"
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      className="flex min-h-40 flex-col justify-between gap-5"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                          <DocumentTextIcon className="h-5 w-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="break-all text-sm font-medium text-ink-900">{selectedFile.name}</p>
                          <p className="mt-1 text-xs text-ink-500">Archive · {formatBytes(selectedFile.size)}</p>
                          {selectedFile.filePath && (
                            <p className="mt-1 truncate font-mono text-xs text-ink-400" title={selectedFile.filePath}>
                              {selectedFile.filePath}
                            </p>
                          )}
                        </div>
                        {!uploading && (
                          <button
                            type="button"
                            onClick={removeFile}
                            className="rounded-lg p-2 text-ink-400 transition-colors hover:bg-white hover:text-danger-600 focus:outline-none focus:ring-2 focus:ring-brand-500"
                            title="Remove file"
                            aria-label="Remove selected archive"
                          >
                            <XIcon className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-2 border-t border-ink-200 pt-3 text-xs text-ink-500">
                        <CheckCircleIcon className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
                        <span>File ready to send to AxioDB</span>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
                <span className="font-medium text-ink-600">Accepted formats</span>
                {[".tar.gz", ".tgz", ".tar", ".zip"].map((format) => (
                  <span key={format} className="rounded-md border border-ink-200 bg-white px-2 py-1 font-mono text-ink-600">{format}</span>
                ))}
              </div>

              <AnimatePresence>
                {uploadStatus && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    role={uploadStatus === "error" ? "alert" : "status"}
                    className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm ${uploadStatus === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-danger-200 bg-danger-50 text-danger-700"}`}
                  >
                    {uploadStatus === "success" ? <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" /> : <ExclamationCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-danger-600" aria-hidden="true" />}
                    <div>
                      <p className="font-medium">{uploadStatus === "success" ? "Import complete" : "Import failed"}</p>
                      <p className="mt-0.5 opacity-90">{uploadStatus === "success" ? successMessage : errorMessage}</p>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="flex flex-col gap-3 border-t border-ink-200 pt-4 sm:flex-row sm:items-center sm:justify-between">
                <p className="flex items-start gap-2 text-xs leading-5 text-ink-500">
                  <InformationCircleIcon className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" aria-hidden="true" />
                  <span>Server extracts into its configured data directory; existing database names follow its safety policy. Explorer refreshes when the import finishes.</span>
                </p>
                <button
                  type="button"
                  onClick={() => void handleUpload()}
                  disabled={!selectedFile || uploading}
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-brand-600 px-5 text-sm font-medium text-white shadow-sm transition-colors hover:bg-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-ink-300 disabled:shadow-none"
                >
                  {uploading ? <><span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />Importing archive</> : <><UploadIcon className="h-4 w-4" aria-hidden="true" />Import archive</>}
                </button>
              </div>
            </div>
          </section>

          <section className="overflow-hidden rounded-2xl border border-ink-200 bg-white shadow-card">
            <div className="flex items-start gap-3 border-b border-ink-200 px-5 py-4">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink-100 text-ink-700">
                <DownloadIcon className="h-5 w-5" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-ink-900">Export a database</h2>
                <p className="mt-0.5 text-sm text-ink-500">Create a compressed <span className="font-mono text-ink-700">.tar.gz</span> backup.</p>
              </div>
            </div>

            <div className="p-5">
              <AnimatePresence>
                {exportStatus && (
                  <motion.div
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    role={exportStatus === "error" ? "alert" : "status"}
                    className={`mb-4 flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm ${exportStatus === "success" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-danger-200 bg-danger-50 text-danger-700"}`}
                  >
                    {exportStatus === "success" ? <CheckCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" /> : <ExclamationCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-danger-600" aria-hidden="true" />}
                    <p>{exportStatus === "success" ? exportSuccess : exportError}</p>
                  </motion.div>
                )}
              </AnimatePresence>

              {loadingDatabases ? (
                <div className="space-y-2.5" aria-label="Loading databases">
                  {[0, 1, 2].map((index) => <div key={index} className="h-14 animate-pulse rounded-xl border border-ink-100 bg-ink-50" />)}
                </div>
              ) : databases.length === 0 ? (
                <div className="flex min-h-56 flex-col items-center justify-center rounded-xl border border-dashed border-ink-200 bg-ink-50/60 px-6 text-center">
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-white text-ink-400 ring-1 ring-ink-200">
                    <DatabaseIcon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <p className="text-sm font-medium text-ink-800">No databases to export</p>
                  <p className="mt-1 max-w-xs text-xs leading-5 text-ink-500">Create or connect to a database, then return here to download a backup.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {databases.map((dbName) => (
                    <motion.div
                      key={dbName}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.18 }}
                      className="flex min-w-0 items-center justify-between gap-3 rounded-xl border border-ink-200 px-3.5 py-3 transition-colors hover:border-ink-300 hover:bg-ink-50/70"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-ink-100 text-ink-600">
                          <DatabaseIcon className="h-4 w-4" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink-900" title={dbName}>{dbName}</p>
                          <p className="mt-0.5 text-xs text-ink-500">Database backup</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleExportDatabase(dbName)}
                        disabled={exportingDb === dbName}
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-ink-300 bg-white px-3 text-sm font-medium text-ink-700 shadow-xs transition-colors hover:border-brand-300 hover:bg-brand-50 hover:text-brand-700 focus:outline-none focus:ring-2 focus:ring-brand-500 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {exportingDb === dbName ? <><span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-brand-300 border-t-brand-700" aria-hidden="true" />Exporting</> : <><DownloadIcon className="h-4 w-4" aria-hidden="true" />Export</>}
                      </button>
                    </motion.div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </motion.div>
    </div>
  );
};

export default Import;
