import fs from 'fs';
import path from 'path';
import os from 'os';
import { AxioDB } from '../../../Services/Indexation.operation';
import { TCPResponse, TCPRequest } from '../../types/protocol.types';
import { StatusCode, SuccessMessage } from '../../config/keys';
import DatabaseController from '../../../server/controller/Database/Databse.controller';
import StatsController from '../../../server/controller/Stats.controller';
import { getSystemInfo } from '../../../Helper/SystemInfo.helper';
import { AxioHttpRequest } from '../../../Helper/http/HttpTypes';
import SafeErrorMessage from '../../../Helper/SafeErrorMessage.helper';
import { tarGzFolder, unzipFile } from '../../../utility/ZipUnzip.utils';
import {
  claimImport,
  ImportConflictError,
  MAX_IMPORT_FILE_SIZE,
  readExportedDatabaseName,
  releaseImport,
  discardImportedTransactionState,
} from '../../../server/helper/databaseImport.helper';
import { isReservedDatabaseName } from '../../../config/Keys/Permissions';
import PathSanitizer from '../../../Helper/PathSanitizer.helper';
import Logger from '../../../Helper/Logger.helper';

type Params = TCPRequest['params'];

export interface ActiveExportEntry {
  filePath: string;
  totalSize: number;
  totalChunks: number;
  chunkSize: number;
  createdAt: number;
}

export interface ActiveImportEntry {
  workDir: string;
  archivePath: string;
  stagingDir: string;
  totalChunks: number;
  expectedChunkIndex: number;
  receivedBytes: number;
  createdAt: number;
}

export default class DBHandler {
  private static latestInstance: DBHandler | null = null;
  private controller: DatabaseController;
  private axioDB: AxioDB;
  private activeExports = new Map<string, ActiveExportEntry>();
  private activeImports = new Map<string, ActiveImportEntry>();
  private importLocks = new Map<string, Promise<void>>();
  private closedConnections = new Set<string>();
  private cleanupInterval: NodeJS.Timeout | null = null;
  private readonly transferTimeoutMs: number = 60000;

  constructor(axioDB: AxioDB) {
    this.axioDB = axioDB;
    this.controller = new DatabaseController(axioDB);
    DBHandler.latestInstance = this;
  }

  public static getLatestInstance(): DBHandler | null {
    return DBHandler.latestInstance;
  }

  startCleanupSweep(intervalMs: number = 10000, timeoutMs: number = 60000): void {
    if (this.cleanupInterval) return;
    this.cleanupInterval = setInterval(() => {
      this.cleanupExpired(timeoutMs).catch((err: unknown) => {
        Logger.error('[DBHandler] Cleanup sweep error:', err);
      });
    }, intervalMs);
    if (typeof this.cleanupInterval.unref === 'function') {
      this.cleanupInterval.unref();
    }
  }

  stopCleanupSweep(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
  }

  async cleanupExpired(timeoutMs: number = 60000): Promise<number> {
    const now = Date.now();
    let cleaned = 0;

    for (const [key, entry] of this.activeExports) {
      if (now - entry.createdAt > timeoutMs) {
        this.activeExports.delete(key);
        await fs.promises.unlink(entry.filePath).catch(() => {});
        cleaned++;
      }
    }

    for (const [key, entry] of this.activeImports) {
      if (now - entry.createdAt > timeoutMs) {
        this.activeImports.delete(key);
        await fs.promises.rm(entry.workDir, { recursive: true, force: true }).catch(() => {});
        cleaned++;
      }
    }

    return cleaned;
  }

  getActiveExports(): ReadonlyMap<string, ActiveExportEntry> {
    return this.activeExports;
  }

  getActiveImports(): ReadonlyMap<string, ActiveImportEntry> {
    return this.activeImports;
  }

  /**
   * Handle CREATE_DB command
   * Note: This is idempotent - returns database whether it exists or not
   */
  async handleCreateDB(requestId: string, params: Params): Promise<TCPResponse> {
    const { dbName } = params;

    try {
      // Use AxioDB instance directly for idempotent behavior
      await this.axioDB.createDB(dbName!);

      return {
        id: requestId,
        statusCode: StatusCode.OK,
        message: SuccessMessage.DB_CREATED,
        data: { Database_Name: dbName },
      };
    } catch (error) {
      return {
        id: requestId,
        statusCode: StatusCode.INTERNAL_SERVER_ERROR,
        message: SafeErrorMessage.sanitize(error),
        error: SafeErrorMessage.sanitize(error),
      };
    }
  }

  /**
   * Handle DELETE_DB command
   */
  async handleDeleteDB(requestId: string, params: Params): Promise<TCPResponse> {
    const { dbName } = params;

    const mockRequest = {
      query: { dbName: dbName! },
    };

    const result = await this.controller.deleteDatabase(mockRequest as unknown as AxioHttpRequest);

    return {
      id: requestId,
      statusCode: result.statusCode,
      message: result.message,
      data: result.data,
    };
  }

  /**
   * Handle DB_EXISTS command
   */
  async handleDBExists(requestId: string, params: Params): Promise<TCPResponse> {
    const { dbName } = params;

    try {
      const exists = await this.axioDB.isDatabaseExists(dbName!);

      return {
        id: requestId,
        statusCode: StatusCode.OK,
        message: exists ? 'Database exists' : 'Database does not exist',
        data: { exists },
      };
    } catch (error) {
      return {
        id: requestId,
        statusCode: StatusCode.INTERNAL_SERVER_ERROR,
        message: SafeErrorMessage.sanitize(error),
        error: SafeErrorMessage.sanitize(error),
      };
    }
  }

  /**
   * Handle GET_INSTANCE_INFO command
   */
  async handleGetInstanceInfo(requestId: string): Promise<TCPResponse> {
    const result = await this.controller.getDatabases();

    return {
      id: requestId,
      statusCode: result.statusCode,
      message: result.message,
      data: result.data,
    };
  }

  /**
   * Handle GET_SYSTEM_INFO command
   */
  async handleGetSystemInfo(requestId: string): Promise<TCPResponse> {
    try {
      const data = await getSystemInfo(this.axioDB);
      return {
        id: requestId,
        statusCode: StatusCode.OK,
        message: 'System information',
        data,
      };
    } catch (error) {
      return {
        id: requestId,
        statusCode: StatusCode.INTERNAL_SERVER_ERROR,
        message: SafeErrorMessage.sanitize(error),
        error: SafeErrorMessage.sanitize(error),
      };
    }
  }

  /**
   * Handle GET_DASHBOARD_STATS command
   */
  async handleGetDashboardStats(requestId: string): Promise<TCPResponse> {
    try {
      const result = await new StatsController(this.axioDB).getDashBoardStat() as { statusCode?: number; message?: string; data?: unknown };
      return {
        id: requestId,
        statusCode: result.statusCode || StatusCode.OK,
        message: result.message || 'Dashboard stats fetched successfully',
        data: result.data,
      };
    } catch (error) {
      return {
        id: requestId,
        statusCode: StatusCode.INTERNAL_SERVER_ERROR,
        message: SafeErrorMessage.sanitize(error),
        error: SafeErrorMessage.sanitize(error),
      };
    }
  }

  async handleExportDatabase(requestId: string, params: Params, connectionId: string): Promise<TCPResponse> {
    const dbName = typeof params.dbName === 'string' ? params.dbName.trim() : '';
    const chunkIndex = typeof params.chunkIndex === 'number' ? params.chunkIndex : 0;
    const requestedChunkSize = typeof params.chunkSize === 'number' && params.chunkSize > 0 ? params.chunkSize : 2 * 1024 * 1024;

    if (!dbName) {
      return { id: requestId, statusCode: StatusCode.BAD_REQUEST, message: 'dbName is required', error: 'dbName is required' };
    }
    if (isReservedDatabaseName(dbName)) {
      return { id: requestId, statusCode: StatusCode.FORBIDDEN, message: 'This is a reserved system database', error: 'This is a reserved system database' };
    }

    const exportKey = `${connectionId}:${dbName}`;

    try {
      let exportEntry = this.activeExports.get(exportKey);

      if (chunkIndex === 0 || !exportEntry) {
        const exists = await this.axioDB.isDatabaseExists(dbName);
        if (!exists) {
          return { id: requestId, statusCode: StatusCode.NOT_FOUND, message: 'Database not found', error: 'Database not found' };
        }

        const sanitizedDbName = PathSanitizer.sanitizePathComponent(dbName);
        const currDatabasePathData = PathSanitizer.safePath(this.axioDB.GetPath, sanitizedDbName);
        const tempArchive = path.join(os.tmpdir(), `axiodb-export-${Date.now()}-${Math.random().toString(36).slice(2)}.tar.gz`);

        await tarGzFolder(currDatabasePathData, tempArchive);
        const stats = await fs.promises.stat(tempArchive);

        if (stats.size === 0) {
          await fs.promises.unlink(tempArchive).catch(() => {});
          return { id: requestId, statusCode: StatusCode.INTERNAL_SERVER_ERROR, message: 'Generated export file is empty', error: 'Generated export file is empty' };
        }

        const totalChunks = Math.ceil(stats.size / requestedChunkSize) || 1;
        exportEntry = {
          filePath: tempArchive,
          totalSize: stats.size,
          totalChunks,
          chunkSize: requestedChunkSize,
          createdAt: Date.now(),
        };
        this.activeExports.set(exportKey, exportEntry);
      }

      const { filePath, totalSize, totalChunks, chunkSize } = exportEntry;
      if (chunkIndex < 0 || chunkIndex >= totalChunks) {
        return { id: requestId, statusCode: StatusCode.BAD_REQUEST, message: `Invalid chunkIndex ${chunkIndex}. Total chunks: ${totalChunks}`, error: 'Invalid chunkIndex' };
      }

      const start = chunkIndex * chunkSize;
      const end = Math.min(start + chunkSize, totalSize);
      const length = end - start;

      const fd = await fs.promises.open(filePath, 'r');
      const buffer = Buffer.alloc(length);
      await fd.read(buffer, 0, length, start);
      await fd.close();

      const chunkBase64 = buffer.toString('base64');
      const isLast = chunkIndex === totalChunks - 1;

      if (isLast) {
        this.activeExports.delete(exportKey);
        await fs.promises.unlink(filePath).catch(() => {});
      }

      return {
        id: requestId,
        statusCode: StatusCode.OK,
        message: isLast ? 'Export completed' : 'Export chunk retrieved',
        data: {
          dbName,
          chunkIndex,
          totalChunks,
          totalSize,
          data: chunkBase64,
          isLast,
        },
      };
    } catch (error) {
      const exportEntry = this.activeExports.get(exportKey);
      if (exportEntry) {
        this.activeExports.delete(exportKey);
        await fs.promises.unlink(exportEntry.filePath).catch(() => {});
      }
      const safeError = SafeErrorMessage.sanitize(error);
      return { id: requestId, statusCode: StatusCode.INTERNAL_SERVER_ERROR, message: safeError, error: safeError };
    }
  }

  private async withImportLock<T>(importKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.importLocks.get(importKey) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queued = prev.then(() => gate, () => gate);
    this.importLocks.set(importKey, queued);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.importLocks.get(importKey) === queued) {
        this.importLocks.delete(importKey);
      }
    }
  }

  private tcpError(requestId: string, statusCode: number, message: string, error: string): TCPResponse {
    return { id: requestId, statusCode, message, error };
  }

  private async stageImportChunk(
    requestId: string,
    importKey: string,
    chunkIndex: number,
    totalChunks: number,
    chunkBuffer: Buffer,
    maxImportSize: number,
  ): Promise<{ entry: ActiveImportEntry } | { response: TCPResponse }> {
    let importEntry = this.activeImports.get(importKey);

    if (chunkIndex === 0) {
      if (importEntry) {
        this.activeImports.delete(importKey);
        await fs.promises.rm(importEntry.workDir, { recursive: true, force: true }).catch(() => {});
      }
      const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'axiodb-tcp-import-'));
      const archivePath = path.join(workDir, 'archive.tar.gz');
      const stagingDir = path.join(workDir, 'extracted');
      await fs.promises.mkdir(stagingDir, { recursive: true });

      importEntry = {
        workDir,
        archivePath,
        stagingDir,
        totalChunks,
        expectedChunkIndex: 0,
        receivedBytes: 0,
        createdAt: Date.now(),
      };
      this.activeImports.set(importKey, importEntry);
    } else if (!importEntry) {
      return {
        response: this.tcpError(requestId, StatusCode.BAD_REQUEST, 'No active import for transferId; send chunkIndex 0 first', 'Missing active import'),
      };
    } else if (totalChunks !== importEntry.totalChunks || chunkIndex !== importEntry.expectedChunkIndex) {
      return {
        response: this.tcpError(
          requestId,
          StatusCode.BAD_REQUEST,
          `Invalid chunk order: expected chunk ${importEntry.expectedChunkIndex} of ${importEntry.totalChunks}`,
          'Invalid chunk order',
        ),
      };
    }

    if (importEntry.receivedBytes + chunkBuffer.length > maxImportSize) {
      this.activeImports.delete(importKey);
      await fs.promises.rm(importEntry.workDir, { recursive: true, force: true }).catch(() => {});
      return {
        response: this.tcpError(requestId, StatusCode.PAYLOAD_TOO_LARGE, 'Import archive exceeds maximum allowed size', 'Payload too large'),
      };
    }

    await fs.promises.appendFile(importEntry.archivePath, chunkBuffer);
    importEntry.receivedBytes += chunkBuffer.length;
    importEntry.expectedChunkIndex = chunkIndex + 1;
    return { entry: importEntry };
  }

  private async finalizeDatabaseImport(
    requestId: string,
    importEntry: ActiveImportEntry,
    totalChunks: number,
    actorUsername?: string,
  ): Promise<TCPResponse> {
    const { workDir, archivePath, stagingDir } = importEntry;
    let claimed: string | null = null;

    try {
      try {
        await unzipFile(archivePath, stagingDir);
      } catch (err: unknown) {
        return this.tcpError(requestId, StatusCode.BAD_REQUEST, 'Could not read that file as a valid .tar.gz archive', SafeErrorMessage.sanitize(err));
      }

      let databaseName: string;
      try {
        databaseName = readExportedDatabaseName(stagingDir);
      } catch (err: unknown) {
        return this.tcpError(requestId, StatusCode.BAD_REQUEST, 'That archive is not a valid AxioDB database export', SafeErrorMessage.sanitize(err));
      }

      if (isReservedDatabaseName(databaseName)) {
        return this.tcpError(requestId, StatusCode.FORBIDDEN, `"${databaseName}" is a reserved system database`, 'Reserved database');
      }

      try {
        claimImport(databaseName, actorUsername ?? 'another user');
        claimed = databaseName;
      } catch (err: unknown) {
        return this.tcpError(
          requestId,
          StatusCode.CONFLICT,
          err instanceof ImportConflictError ? err.message : 'Database import already in progress',
          'Import conflict',
        );
      }

      const destination = path.join(this.axioDB.GetPath, databaseName);
      if (fs.existsSync(destination)) {
        return this.tcpError(
          requestId,
          StatusCode.CONFLICT,
          `"${databaseName}" already exists on this instance. Delete it first if you want to replace it.`,
          'Database already exists',
        );
      }

      const source = path.join(stagingDir, databaseName);
      await discardImportedTransactionState(source);
      try {
        await fs.promises.rename(source, destination);
      } catch (err: unknown) {
        if ((err as { code?: string })?.code !== 'EXDEV') throw err;
        await fs.promises.cp(source, destination, { recursive: true });
      }

      return {
        id: requestId,
        statusCode: StatusCode.OK,
        message: 'Database imported successfully',
        data: { database: databaseName, totalChunks },
      };
    } finally {
      if (claimed) releaseImport(claimed);
      await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async executeLockedImport(
    requestId: string,
    connectionId: string,
    importKey: string,
    chunkIndex: number,
    totalChunks: number,
    chunkBase64: string,
    maxImportSize: number,
    actorUsername?: string,
  ): Promise<TCPResponse> {
    if (this.closedConnections.has(connectionId)) {
      return this.tcpError(requestId, StatusCode.BAD_REQUEST, 'Connection closed', 'Connection closed');
    }
    try {
      const staged = await this.stageImportChunk(
        requestId,
        importKey,
        chunkIndex,
        totalChunks,
        Buffer.from(chunkBase64, 'base64'),
        maxImportSize,
      );
      if ('response' in staged) {
        return staged.response;
      }

      if (chunkIndex < totalChunks - 1) {
        return {
          id: requestId,
          statusCode: StatusCode.OK,
          message: `Chunk ${chunkIndex + 1}/${totalChunks} received`,
          data: { chunkIndex, totalChunks, isLast: false },
        };
      }

      this.activeImports.delete(importKey);
      return await this.finalizeDatabaseImport(requestId, staged.entry, totalChunks, actorUsername);
    } catch (error) {
      const entry = this.activeImports.get(importKey);
      if (entry) {
        this.activeImports.delete(importKey);
        await fs.promises.rm(entry.workDir, { recursive: true, force: true }).catch(() => {});
      }
      const safeError = SafeErrorMessage.sanitize(error);
      return this.tcpError(requestId, StatusCode.INTERNAL_SERVER_ERROR, safeError, safeError);
    }
  }

  async handleImportDatabase(
    requestId: string,
    params: Params,
    connectionId: string,
    actorUsername?: string,
    maxImportSize: number = MAX_IMPORT_FILE_SIZE,
  ): Promise<TCPResponse> {
    const rawChunkIndex = params.chunkIndex === undefined ? 0 : params.chunkIndex;
    const rawTotalChunks = params.totalChunks === undefined ? 1 : params.totalChunks;
    const chunkBase64 = typeof params.data === 'string' ? params.data : '';
    const transferId = typeof params.transferId === 'string' && params.transferId ? params.transferId : connectionId;
    const importKey = `${connectionId}:${transferId}:import`;

    if (chunkBase64 === '') {
      return this.tcpError(requestId, StatusCode.BAD_REQUEST, 'data is required', 'data is required');
    }
    if (typeof rawTotalChunks !== 'number' || !Number.isInteger(rawTotalChunks) || rawTotalChunks < 1) {
      return this.tcpError(requestId, StatusCode.BAD_REQUEST, 'totalChunks must be a positive integer', 'Invalid totalChunks');
    }
    if (typeof rawChunkIndex !== 'number' || !Number.isInteger(rawChunkIndex) || rawChunkIndex < 0 || rawChunkIndex >= rawTotalChunks) {
      return this.tcpError(requestId, StatusCode.BAD_REQUEST, 'chunkIndex is out of range', 'Invalid chunkIndex');
    }

    return this.withImportLock(importKey, () =>
      this.executeLockedImport(requestId, connectionId, importKey, rawChunkIndex, rawTotalChunks, chunkBase64, maxImportSize, actorUsername),
    );
  }

  cleanupConnection(connectionId: string): void {
    this.closedConnections.add(connectionId);
    if (this.closedConnections.size > 10000) {
      const oldest = this.closedConnections.values().next().value;
      if (oldest) this.closedConnections.delete(oldest);
    }
    for (const [key, entry] of this.activeExports) {
      if (key.startsWith(`${connectionId}:`)) {
        this.activeExports.delete(key);
        fs.promises.unlink(entry.filePath).catch(() => {});
      }
    }
    for (const [key, entry] of this.activeImports) {
      if (key.startsWith(`${connectionId}:`)) {
        this.activeImports.delete(key);
        fs.promises.rm(entry.workDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  }
}
