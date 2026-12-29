import * as net from 'net';
import * as crypto from 'crypto';
import * as fs from 'fs';
import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import { MessageFramer, MessageBuffer } from '../../../lib/tcp/config/protocol';
import { CommandType } from '../../../lib/tcp/types/command.types';
import {
  MAX_BUFFER_SIZE,
  ErrorMessage,
  MAX_CONNECTIONS_PER_IP,
  CONNECTION_RATE_LIMIT_MAX_ATTEMPTS,
} from '../../../lib/tcp/config/keys';

interface TcpResponseMessage {
  id: string;
  statusCode: number;
  message?: string;
  error?: string;
  data?: unknown;
}

interface ActiveExportEntry {
  filePath: string;
}

interface ActiveImportEntry {
  workDir: string;
}

interface DBHandlerInstance {
  getActiveExports(): Map<string, ActiveExportEntry>;
  getActiveImports(): Map<string, ActiveImportEntry>;
  cleanupExpired(timeoutMs: number): Promise<number>;
  startCleanupSweep(intervalMs: number, timeoutMs: number): void;
  stopCleanupSweep(): void;
}

interface DBHandlerConstructor {
  new (dbInstance: unknown): DBHandlerInstance;
  getLatestInstance(): DBHandlerInstance | null;
}

interface AxioDBModule {
  AxioDB: new (options: { TCP: boolean; TCPAuth: boolean; RootName: string; CustomPath: string }) => unknown;
  CoreDBMS: {
    ConnectionRateLimiter: { clearAll(): void };
    DBHandler: DBHandlerConstructor;
  };
}

interface QueryPayload {
  data?: {
    documents: Array<Record<string, unknown>>;
  };
}

interface VectorSearchPayload {
  documents?: Array<{ name?: string; _score?: number }>;
}

interface ExportPayload {
  totalChunks?: number;
  data?: string;
  isLast?: boolean;
}

interface ImportPayload {
  database?: string;
  isLast?: boolean;
}

const { AxioDB, CoreDBMS } = require('../../../axiodb.js') as AxioDBModule;

const TCP_HOST = '127.0.0.1';
const TCP_PORT = 27019;

/**
 * Regression suite: `TCP: true` with `TCPAuth` omitted (defaults to false) must behave
 * exactly like AxioDBCloud did before authentication support was added - no login
 * required, every command works immediately after connect. Runs in its own process
 * (separate from tcp-auth.test.ts) since AxioDB is a hard singleton and this
 * scenario needs a differently-configured instance (TCPAuth: false vs true).
 */
class RawTcpClient {
  public socket: net.Socket | null;
  private buffer: MessageBuffer;
  private pending: Map<string, {
    resolve: (response: TcpResponseMessage) => void;
    reject: (error: Error) => void;
  }>;

  constructor() {
    this.socket = null;
    this.buffer = new MessageBuffer();
    this.pending = new Map();
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket = net.createConnection(TCP_PORT, TCP_HOST, () => resolve());
      this.socket.once('error', reject);
      this.socket.on('close', () => {
        for (const [id, pending] of this.pending.entries()) {
          pending.reject(new Error(`Socket closed before response received for request ${id}`));
        }
        this.pending.clear();
      });
      this.socket.on('data', (chunk: Buffer) => {
        const messages = this.buffer.addChunk(chunk) as unknown as TcpResponseMessage[];
        for (const message of messages) {
          const pending = this.pending.get(message.id);
          if (pending) {
            this.pending.delete(message.id);
            pending.resolve(message);
          }
        }
      });
    });
  }

  send(command: CommandType, params: Record<string, unknown> = {}): Promise<TcpResponseMessage> {
    return new Promise((resolve, reject) => {
      const id = crypto.randomUUID();
      this.pending.set(id, { resolve, reject });
      if (!this.socket) {
        reject(new Error('TCP socket is not connected'));
        return;
      }
      this.socket.write(MessageFramer.encode({ id, command, params }));
    });
  }

  close(): void {
    if (this.socket && !this.socket.destroyed) {
      this.socket.destroy();
    }
  }
}

class TcpNoAuthTests extends TestRunner {
  private testDir: string;
  private dbInstance: unknown;

  constructor() {
    super('TCP (AxioDBCloud) Backward-Compatibility Test Suite');
    this.testDir = './Test/TestTcpNoAuth';
    this.dbInstance = null;
  }

  async setUp(): Promise<void> {
    this.log('Setting up test environment...', 'info');

    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }

    // TCPAuth explicitly disabled to test unauthenticated mode.
    this.dbInstance = new AxioDB({ TCP: true, TCPAuth: false, RootName: 'TcpNoAuthTestDB', CustomPath: this.testDir });
    await this.waitForServerReady();

    this.log('Test environment ready', 'success');
  }

  async waitForServerReady(retries = 50, delayMs = 200): Promise<void> {
    for (let i = 0; i < retries; i++) {
      const client = new RawTcpClient();
      try {
        await client.connect();
        const response = await client.send(CommandType.PING);
        client.close();
        if (response.statusCode === 200) return;
      } catch {
        // server not listening yet
      }
      client.close();
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
    throw new Error('TCP server did not become ready in time');
  }

  async tearDown(): Promise<void> {
    this.log('Cleaning up...', 'info');
    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }
    this.log('Cleanup complete', 'success');
  }

  async runTests(): Promise<void> {
    await this.describe('Zero-auth backward compatibility', async () => {
      await this.test('CREATE_DB works without any AUTHENTICATE call', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const response = await client.send(CommandType.CREATE_DB, { dbName: 'NoAuthDB' });
        assert.equal(response.statusCode, 200);

        client.close();
      });

      await this.test('Full CRUD works without authentication', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const createCollection = await client.send(CommandType.CREATE_COLLECTION, {
          dbName: 'NoAuthDB',
          collectionName: 'Items',
        });
        assert.equal(createCollection.statusCode, 200);

        const insert = await client.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'NoAuthDB',
          collectionName: 'Items',
          data: { name: 'Widget' },
        });
        assert.equal(insert.statusCode, 201);

        const query = await client.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'NoAuthDB',
          collectionName: 'Items',
          query: {},
        });
        assert.equal(query.statusCode, 200);
        assert.equal((query.data as QueryPayload | undefined)?.data?.documents.length, 1);

        client.close();
      });

      await this.test('VECTOR_SEARCH command works over TCP', async () => {
        const client = new RawTcpClient();
        await client.connect();

        try {
          await client.send(CommandType.CREATE_COLLECTION, {
            dbName: 'NoAuthDB',
            collectionName: 'VecItems',
          });

          await client.send(CommandType.INSERT_DOCUMENT, {
            dbName: 'NoAuthDB',
            collectionName: 'VecItems',
            data: { name: 'Alpha', vec: [1, 0, 0] },
          });

          await client.send(CommandType.INSERT_DOCUMENT, {
            dbName: 'NoAuthDB',
            collectionName: 'VecItems',
            data: { name: 'Beta', vec: [0, 1, 0] },
          });

          const vecRes = await client.send(CommandType.VECTOR_SEARCH, {
            dbName: 'NoAuthDB',
            collectionName: 'VecItems',
            field: 'vec',
            vector: [1, 0, 0],
            options: { topK: 1 },
          });

          const payload = vecRes.data as VectorSearchPayload | undefined;
          assert.equal(vecRes.statusCode, 200);
          assert.ok(Array.isArray(payload?.documents));
          assert.equal(payload?.documents?.length, 1);
          assert.equal(payload?.documents?.[0].name, 'Alpha');
          assert.ok(typeof payload?.documents?.[0]._score === 'number');
        } finally {
          client.close();
        }
      });

      await this.test('The reserved config database is still protected even with TCPAuth off', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const response = await client.send(CommandType.QUERY_DOCUMENTS, { dbName: 'config', collectionName: 'users' });
        assert.equal(response.statusCode, 403);

        client.close();
      });
    });

    await this.describe('Per-IP connection limit (MAX_CONNECTIONS_PER_IP)', async () => {
      await this.test('a single IP is rejected once it exceeds MAX_CONNECTIONS_PER_IP concurrent sockets', async () => {
        // All connect from 127.0.0.1 (this test process), so this alone should be
        // enough to hit the per-IP cap without needing MAX_CONNECTIONS (global, 1000).
        const sockets: net.Socket[] = [];
        try {
          for (let i = 0; i < MAX_CONNECTIONS_PER_IP; i += 1) {
            const socket = net.createConnection(TCP_PORT, TCP_HOST);
            sockets.push(socket);
          }
          await Promise.all(
            sockets.map(
              (socket) => new Promise<void>((resolve, reject) => {
                socket.once('connect', () => resolve());
                socket.once('error', reject);
              }),
            ),
          );

          // One more than the cap - server should accept the TCP handshake (can't refuse
          // at that layer) but immediately send a rejection and close it.
          const rejected = await new Promise<TcpResponseMessage>((resolve, reject) => {
            const socket = net.createConnection(TCP_PORT, TCP_HOST);
            const buffer = new MessageBuffer();
            socket.once('error', reject);
            socket.on('data', (chunk: Buffer) => {
              const messages = buffer.addChunk(chunk) as unknown as TcpResponseMessage[];
              if (messages.length > 0) resolve(messages[0]);
            });
          });

          assert.equal(rejected.statusCode, 429, 'The (N+1)th connection from one IP should be rejected with 429');
          assert.equal(rejected.error, 'Too many concurrent connections from this IP address');
        } finally {
          for (const socket of sockets) {
            if (!socket.destroyed) socket.destroy();
          }
        }
      });
    });

    await this.describe('Connection-attempt rate limiting (CONNECTION_RATE_LIMIT_MAX_ATTEMPTS)', async () => {
      await this.test('a burst of connection attempts from one IP triggers a temporary rate-limit lockout, independent of MAX_CONNECTIONS_PER_IP', async () => {
        const { ConnectionRateLimiter } = CoreDBMS;

        try {
          // Every attempt counts towards the limiter regardless of outcome (accepted or
          // rejected by MAX_CONNECTIONS_PER_IP), so connect-then-immediately-destroy is
          // enough to rack up attempts without needing to hold sockets open.
          const attempts = Array.from({ length: CONNECTION_RATE_LIMIT_MAX_ATTEMPTS }, () => new Promise<void>((resolve) => {
            const socket = net.createConnection(TCP_PORT, TCP_HOST);
            const finish = (): void => {
              if (!socket.destroyed) socket.destroy();
              resolve();
            };
            socket.once('connect', finish);
            socket.once('error', finish);
          }));
          await Promise.all(attempts);

          // The next attempt should be rejected purely on attempt-rate grounds, even
          // though there are no lingering concurrent connections from this IP right now.
          const rejected = await new Promise<TcpResponseMessage>((resolve, reject) => {
            const socket = net.createConnection(TCP_PORT, TCP_HOST);
            const buffer = new MessageBuffer();
            socket.once('error', reject);
            socket.on('data', (chunk: Buffer) => {
              const messages = buffer.addChunk(chunk) as unknown as TcpResponseMessage[];
              if (messages.length > 0) resolve(messages[0]);
            });
          });

          assert.equal(rejected.statusCode, 429, 'A connection attempt during the rate-limit cooldown should be rejected with 429');
          assert.equal(rejected.error, 'Too many connection attempts from this IP address. Try again later.');
        } finally {
          ConnectionRateLimiter.clearAll();
        }
      });
    });

    await this.describe('Chunked Database Export & Import over TCP', async () => {
      await this.test('Export and re-import database in chunks', async () => {
        const { ConnectionRateLimiter } = CoreDBMS;
        await new Promise<void>((r) => setTimeout(r, 100));
        ConnectionRateLimiter.clearAll();

        const client = new RawTcpClient();
        await client.connect();

        try {
          await client.send(CommandType.CREATE_DB, { dbName: 'TcpBackupDB' });
          await client.send(CommandType.CREATE_COLLECTION, { dbName: 'TcpBackupDB', collectionName: 'Items' });
          await client.send(CommandType.INSERT_DOCUMENT, {
            dbName: 'TcpBackupDB',
            collectionName: 'Items',
            data: { name: 'BackupItem', value: 42 },
          });

          // Export chunk 0 with small chunkSize to test multiple chunks
          const chunkSize = 2048;
          const expRes0 = await client.send(CommandType.EXPORT_DATABASE, {
            dbName: 'TcpBackupDB',
            chunkIndex: 0,
            chunkSize,
          });
          const expPayload0 = expRes0.data as ExportPayload | undefined;
          assert.equal(expRes0.statusCode, 200);
          assert.exists(expPayload0?.totalChunks);
          assert.exists(expPayload0?.data);

          const totalChunks = expPayload0?.totalChunks ?? 0;
          const chunks: string[] = [expPayload0?.data ?? ''];

          for (let i = 1; i < totalChunks; i++) {
            const expRes = await client.send(CommandType.EXPORT_DATABASE, {
              dbName: 'TcpBackupDB',
              chunkIndex: i,
              chunkSize,
            });
            assert.equal(expRes.statusCode, 200);
            chunks.push((expRes.data as ExportPayload | undefined)?.data ?? '');
          }

          // Delete original database so we can test importing
          await client.send(CommandType.DELETE_DB, { dbName: 'TcpBackupDB' });

          // Import chunks
          const transferId = 'test-transfer-' + Date.now();
          for (let i = 0; i < totalChunks; i++) {
            const impRes = await client.send(CommandType.IMPORT_DATABASE, {
              chunkIndex: i,
              totalChunks,
              data: chunks[i],
              transferId,
            });
            assert.equal(impRes.statusCode, 200);
            if (i === totalChunks - 1) {
              assert.equal((impRes.data as ImportPayload | undefined)?.database, 'TcpBackupDB');
            }
          }

          // Verify imported database has data
          const queryRes = await client.send(CommandType.QUERY_DOCUMENTS, {
            dbName: 'TcpBackupDB',
            collectionName: 'Items',
            query: { name: 'BackupItem' },
          });
          assert.equal(queryRes.statusCode, 200);
          assert.equal((queryRes.data as QueryPayload | undefined)?.data?.documents[0]?.value, 42);
        } finally {
          client.close();
        }
      });
    });

    await this.describe('SEC-18: MessageBuffer Memory and Size Protection', async () => {
      await this.test('MessageBuffer rejects single chunk exceeding MAX_BUFFER_SIZE', async () => {
        const msgBuffer = new MessageBuffer();
        const oversizedChunk = Buffer.alloc(MAX_BUFFER_SIZE + 1);

        await assert.throws(
          () => msgBuffer.addChunk(oversizedChunk),
          ErrorMessage.MESSAGE_TOO_LARGE,
          'Should reject chunk exceeding MAX_BUFFER_SIZE'
        );

        assert.equal(msgBuffer.size, 0, 'Buffer should be cleared to 0 after rejection');
      });

      await this.test('MessageBuffer rejects accumulated chunks exceeding MAX_BUFFER_SIZE', async () => {
        const msgBuffer = new MessageBuffer();
        const initialChunk = Buffer.alloc(1024);
        initialChunk.writeUInt32BE(2048, 0);
        msgBuffer.addChunk(initialChunk);
        assert.equal(msgBuffer.size, 1024);

        const overflowChunk = Buffer.alloc(MAX_BUFFER_SIZE - 500);

        await assert.throws(
          () => msgBuffer.addChunk(overflowChunk),
          ErrorMessage.MESSAGE_TOO_LARGE,
          'Should reject accumulation exceeding MAX_BUFFER_SIZE'
        );

        assert.equal(msgBuffer.size, 0, 'Buffer should be cleared to 0 after accumulation overflow');
      });
    });

    await this.describe('SEC-25: Multi-chunk Transfer Idle Cleanup & Leak Protection', async () => {
      await this.test('cleanupExpired cleanly removes expired export and import entries and removes temp files from disk without waiting for socket disconnect', async () => {
        const { DBHandler } = CoreDBMS;
        const dbHandler = DBHandler.getLatestInstance() || new DBHandler(this.dbInstance);

        const client = new RawTcpClient();
        await client.connect();

        try {
          await client.send(CommandType.CREATE_DB, { dbName: 'TcpCleanupDB' });
          await client.send(CommandType.CREATE_COLLECTION, { dbName: 'TcpCleanupDB', collectionName: 'Items' });
          for (let i = 0; i < 10; i++) {
            await client.send(CommandType.INSERT_DOCUMENT, {
              dbName: 'TcpCleanupDB',
              collectionName: 'Items',
              data: { name: `Item_${i}`, payload: 'x'.repeat(200) },
            });
          }

          // Request chunk 0 of an export with small chunkSize so totalChunks > 1 and export remains active
          const expRes0 = await client.send(CommandType.EXPORT_DATABASE, {
            dbName: 'TcpCleanupDB',
            chunkIndex: 0,
            chunkSize: 64,
          });
          assert.equal(expRes0.statusCode, 200);
          assert.equal((expRes0.data as ExportPayload | undefined)?.isLast, false);

          // Start a multi-chunk import (chunk 0 of 2)
          const transferId = 'abandoned-transfer-' + Date.now();
          const impRes0 = await client.send(CommandType.IMPORT_DATABASE, {
            chunkIndex: 0,
            totalChunks: 2,
            data: Buffer.from('partial-archive-chunk').toString('base64'),
            transferId,
          });
          assert.equal(impRes0.statusCode, 200);
          assert.equal((impRes0.data as ImportPayload | undefined)?.isLast, false);

          // Verify entries exist in dbHandler
          const activeExports = dbHandler.getActiveExports();
          const activeImports = dbHandler.getActiveImports();
          assert.ok(activeExports.size >= 1, 'Active export entry should exist');
          assert.ok(activeImports.size >= 1, 'Active import entry should exist');

          // Grab the temporary paths from the entries
          const exportFiles = Array.from(activeExports.values()).map((e) => e.filePath);
          const importDirs = Array.from(activeImports.values()).map((e) => e.workDir);

          for (const filePath of exportFiles) {
            assert.ok(fs.existsSync(filePath), `Export temp file ${filePath} should exist on disk`);
          }
          for (const workDir of importDirs) {
            assert.ok(fs.existsSync(workDir), `Import temp workDir ${workDir} should exist on disk`);
          }

          // The client socket is STILL connected and alive (no disconnect)
          assert.ok(client.socket && !client.socket.destroyed, 'Client socket should still be connected');

          // Delay slightly so elapsed time > 10ms
          await new Promise<void>((r) => setTimeout(r, 20));

          // Run cleanupExpired with a 10ms timeout threshold
          const cleanedCount = await dbHandler.cleanupExpired(10);
          assert.ok(cleanedCount >= 2, `Expected at least 2 entries cleaned, got ${cleanedCount}`);

          // Verify files and directories are completely removed from disk
          for (const filePath of exportFiles) {
            assert.equal(fs.existsSync(filePath), false, `Export temp file ${filePath} should have been deleted`);
          }
          for (const workDir of importDirs) {
            assert.equal(fs.existsSync(workDir), false, `Import temp workDir ${workDir} should have been deleted`);
          }

          // Verify calling cleanupExpired again cleans 0 entries
          const cleanedAgain = await dbHandler.cleanupExpired(10);
          assert.equal(cleanedAgain, 0, 'No more expired entries should remain');
        } finally {
          client.close();
        }
      });

      await this.test('startCleanupSweep and stopCleanupSweep manage interval lifecycle', async () => {
        const { DBHandler } = CoreDBMS;
        const dbHandler = new DBHandler(this.dbInstance);
        dbHandler.startCleanupSweep(50, 100);
        // Repeated start is idempotent
        dbHandler.startCleanupSweep(50, 100);
        dbHandler.stopCleanupSweep();
        // Repeated stop is safe
        dbHandler.stopCleanupSweep();
      });
    });

    await this.describe('Slowloris and Idle Socket Timeout Protection', async () => {
      await this.test('idle socket exceeding inactivity timeout is closed cleanly by server without hanging', async () => {
        process.env.AXIODB_TCP_IDLE_TIMEOUT = '150';
        const socket = net.createConnection(TCP_PORT, TCP_HOST);

        try {
          await new Promise<void>((resolve, reject) => {
            socket.once('connect', () => resolve());
            socket.once('error', reject);
          });

          const closed = await new Promise<boolean>((resolve) => {
            socket.once('close', () => resolve(true));
            socket.once('error', () => resolve(true));
            setTimeout(() => resolve(false), 2000);
          });

          assert.equal(closed, true, 'Idle socket exceeding timeout should be disconnected by server');

          const client = new RawTcpClient();
          await client.connect();
          const response = await client.send(CommandType.PING);
          assert.equal(response.statusCode, 200, 'Server should remain responsive after idle socket disconnect');
          client.close();
        } finally {
          delete process.env.AXIODB_TCP_IDLE_TIMEOUT;
          if (!socket.destroyed) socket.destroy();
        }
      });

      await this.test('incoming data resets idle timeout timer so active socket remains connected', async () => {
        process.env.AXIODB_TCP_IDLE_TIMEOUT = '200';
        const client = new RawTcpClient();
        await client.connect();

        try {
          for (let i = 0; i < 3; i++) {
            await new Promise<void>((resolve) => setTimeout(resolve, 80));
            const pingRes = await client.send(CommandType.PING);
            assert.equal(pingRes.statusCode, 200);
          }

          assert.equal(client.socket?.destroyed, false, 'Socket should remain open while data continues to arrive');

          const closed = await new Promise<boolean>((resolve) => {
            client.socket?.once('close', () => resolve(true));
            client.socket?.once('error', () => resolve(true));
            setTimeout(() => resolve(false), 2000);
          });

          assert.equal(closed, true, 'Socket should disconnect once it becomes idle longer than timeout');
        } finally {
          delete process.env.AXIODB_TCP_IDLE_TIMEOUT;
          client.close();
        }
      });
    });
  }
}

export = TcpNoAuthTests;
