import * as net from 'net';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import { MessageFramer, MessageBuffer } from '../../../lib/tcp/config/protocol';
import { CommandType } from '../../../lib/tcp/types/command.types';

interface TcpResponseData {
  transactionId?: string;
  documentIds?: string[];
  documents?: Array<Record<string, unknown>>;
  data?: {
    documents?: Array<Record<string, unknown>>;
  };
  status?: string;
}

interface TcpResponseMessage {
  id: string;
  statusCode: number;
  message?: string;
  error?: string;
  data?: TcpResponseData;
}

interface DatabaseInstance {
  createCollection(name: string): Promise<unknown>;
}

interface AxioDBInstance {
  createDB(name: string): Promise<DatabaseInstance>;
}

interface AxioDBModule {
  AxioDB: new (options: {
    TCP: boolean;
    TCPAuth: boolean;
    RootName: string;
    CustomPath: string;
  }) => AxioDBInstance;
  CoreDBMS: {
    TransactionManager: {
      getInstance(): {
        cleanupExpired(timeoutMs: number): Promise<number>;
      };
    };
  };
}

const { AxioDB, CoreDBMS } = require('../../../axiodb.js') as AxioDBModule;
const { TransactionManager } = CoreDBMS;

const TCP_HOST = '127.0.0.1';
const TCP_PORT = 27019;

class RawTcpClient {
  private socket: net.Socket | null;
  private buffer: MessageBuffer;
  private pending: Map<string, (response: TcpResponseMessage) => void>;

  constructor() {
    this.socket = null;
    this.buffer = new MessageBuffer();
    this.pending = new Map();
  }

  connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.socket = net.createConnection(TCP_PORT, TCP_HOST, () => resolve());
      this.socket.once('error', reject);
      this.socket.on('data', (chunk: Buffer) => {
        const messages = this.buffer.addChunk(chunk) as unknown as TcpResponseMessage[];
        for (const message of messages) {
          const pending = this.pending.get(message.id);
          if (pending) {
            this.pending.delete(message.id);
            pending(message);
          }
        }
      });
    });
  }

  send(command: CommandType, params: Record<string, unknown> = {}): Promise<TcpResponseMessage> {
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      this.pending.set(id, resolve);
      if (!this.socket) {
        throw new Error('TCP socket is not connected');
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

function getDocs(response: TcpResponseMessage): Array<Record<string, unknown>> {
  return response?.data?.documents ?? response?.data?.data?.documents ?? [];
}

class TcpTransactionTests extends TestRunner {
  private testDir: string;
  private dbInstance: AxioDBInstance | null;

  constructor() {
    super('TCP Transaction Test Suite');
    this.testDir = './Test/TestTcpTransaction';
    this.dbInstance = null;
  }

  async setUp(): Promise<void> {
    this.log('Setting up test environment...', 'info');

    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }

    this.dbInstance = new AxioDB({ TCP: true, TCPAuth: false, RootName: 'TcpTxnTestDB', CustomPath: this.testDir });

    const setupCollections: Array<[string, string]> = [
      ['TxnDb1', 'Col1'],
      ['TxnDb2', 'Col2'],
      ['TxnRollback1', 'Col1'],
      ['TxnCrud1', 'Users'],
      ['TxnCrud2', 'Items'],
      ['TxnCrud3', 'Users'],
      ['TxnCrud4', 'Items'],
      ['TxnSp1', 'Col'],
      ['TxnSp2', 'Col'],
      ['TxnSp3', 'Col'],
      ['TxnCross', 'Col'],
      ['TxnIso', 'Col'],
      ['TxnDisconnect', 'Col'],
      ['TxnRead', 'Items'],
      ['TxnReadAgg', 'Items'],
      ['TxnIdle', 'Col'],
    ];
    for (const [db, col] of setupCollections) {
      const dbInstance = await this.dbInstance.createDB(db);
      await dbInstance.createCollection(col);
    }

    await this.waitForServerReady();
    this.log('Test environment ready', 'success');
  }

  async tearDown(): Promise<void> {
    this.log('Cleaning up...', 'info');
    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }
    this.log('Cleanup complete', 'success');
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

  async runTests(): Promise<void> {
    await this.describe('Transaction BEGIN / COMMIT', async () => {
      await this.test('BEGIN_TRANSACTION returns transactionId', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const res = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnDb1', collectionName: 'Col1' });
        assert.equal(res.statusCode, 200);
        assert.ok(res.data, 'Response should have data');
        assert.ok(res.data?.transactionId, 'Should return transactionId');
        assert.ok(typeof res.data?.transactionId === 'string' && res.data.transactionId.length > 0);
        await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: res.data?.transactionId });
        client.close();
      });

      await this.test('COMMIT with no operations returns error', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const begin = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnDb2', collectionName: 'Col2' });
        const commit = await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: begin.data?.transactionId });
        assert.equal(commit.statusCode >= 400, true);
        client.close();
      });

      await this.test('COMMIT with invalid transactionId returns error', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const commit = await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: 'nonexistent' });
        assert.equal(commit.statusCode >= 400, true);
        client.close();
      });
    });

    await this.describe('Transaction ROLLBACK', async () => {
      await this.test('ROLLBACK discards all buffered operations', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const begin = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnRollback1', collectionName: 'Col1' });
        const txnId = begin.data?.transactionId;

        await client.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnRollback1',
          collectionName: 'Col1',
          data: { name: 'RollbackMe', value: 1 },
          transactionId: txnId,
        });

        const rollback = await client.send(CommandType.ROLLBACK_TRANSACTION, { transactionId: txnId });
        assert.equal(rollback.statusCode, 200);

        const query = await client.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnRollback1',
          collectionName: 'Col1',
          query: {},
        });
        assert.equal(query.statusCode, 200);
        assert.equal(getDocs(query).length, 0);

        client.close();
      });

      await this.test('ROLLBACK with invalid transactionId returns error', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const rollback = await client.send(CommandType.ROLLBACK_TRANSACTION, { transactionId: 'fakeid' });
        assert.equal(rollback.statusCode >= 400, true);
        client.close();
      });
    });

    await this.describe('CRUD within Transactions', async () => {
      await this.test('INSERT + COMMIT persists documents', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const begin = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnCrud1', collectionName: 'Users' });
        const txnId = begin.data?.transactionId;

        await client.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnCrud1', collectionName: 'Users',
          data: { name: 'TxUser1', age: 25 },
          transactionId: txnId,
        });
        await client.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnCrud1', collectionName: 'Users',
          data: { name: 'TxUser2', age: 30 },
          transactionId: txnId,
        });

        const commit = await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId });
        assert.equal(commit.statusCode, 200);

        const query = await client.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnCrud1', collectionName: 'Users', query: {},
        });
        assert.equal(query.statusCode, 200);
        assert.equal(getDocs(query).length, 2);

        client.close();
      });

      await this.test('INSERT_MANY within transaction', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const begin = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnCrud2', collectionName: 'Items' });
        const txnId = begin.data?.transactionId;

        await client.send(CommandType.INSERT_MANY_DOCUMENTS, {
          dbName: 'TxnCrud2', collectionName: 'Items',
          documents: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
          transactionId: txnId,
        });

        const commit = await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId });
        assert.equal(commit.statusCode, 200);

        const query = await client.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnCrud2', collectionName: 'Items', query: {},
        });
        assert.equal(getDocs(query).length, 3);

        client.close();
      });

      await this.test('UPDATE_BY_ID + COMMIT modifies documents', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const begin1 = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnCrud3', collectionName: 'Users' });
        const txnId1 = begin1.data?.transactionId;
        await client.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnCrud3', collectionName: 'Users',
          data: { name: 'UpdateMe', age: 20 },
          transactionId: txnId1,
        });
        const commit1 = await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId1 });
        const insertedId = commit1.data?.documentIds?.[0];

        const begin2 = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnCrud3', collectionName: 'Users' });
        const txnId2 = begin2.data?.transactionId;
        await client.send(CommandType.UPDATE_DOCUMENT_BY_ID, {
          dbName: 'TxnCrud3', collectionName: 'Users',
          id: insertedId, updateData: { age: 21 },
          transactionId: txnId2,
        });
        const commit = await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId2 });
        assert.equal(commit.statusCode, 200);

        const query = await client.send(CommandType.QUERY_BY_ID, {
          dbName: 'TxnCrud3', collectionName: 'Users', id: insertedId,
        });
        assert.equal(query.statusCode, 200);

        client.close();
      });

      await this.test('DELETE_BY_ID + COMMIT removes documents', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const begin1 = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnCrud4', collectionName: 'Items' });
        const txnId1 = begin1.data?.transactionId;
        await client.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnCrud4', collectionName: 'Items',
          data: { name: 'DeleteMe' },
          transactionId: txnId1,
        });
        const commit1 = await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId1 });
        const insertedId = commit1.data?.documentIds?.[0];

        const begin2 = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnCrud4', collectionName: 'Items' });
        const txnId2 = begin2.data?.transactionId;
        await client.send(CommandType.DELETE_DOCUMENT_BY_ID, {
          dbName: 'TxnCrud4', collectionName: 'Items',
          id: insertedId,
          transactionId: txnId2,
        });
        const commit = await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId2 });
        assert.equal(commit.statusCode, 200);

        const query = await client.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnCrud4', collectionName: 'Items', query: {},
        });
        assert.equal(getDocs(query).length, 0);

        client.close();
      });
    });

    await this.describe('Savepoints', async () => {
      await this.test('SAVEPOINT + ROLLBACK_TO_SAVEPOINT reverts partial ops', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const begin = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnSp1', collectionName: 'Col' });
        const txnId = begin.data?.transactionId;

        await client.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnSp1', collectionName: 'Col',
          data: { name: 'KeepMe' },
          transactionId: txnId,
        });

        const sp = await client.send(CommandType.SAVEPOINT, { transactionId: txnId, savepointName: 'sp1' });
        assert.equal(sp.statusCode, 200);

        await client.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnSp1', collectionName: 'Col',
          data: { name: 'RevertMe' },
          transactionId: txnId,
        });

        const rbSp = await client.send(CommandType.ROLLBACK_TO_SAVEPOINT, { transactionId: txnId, savepointName: 'sp1' });
        assert.equal(rbSp.statusCode, 200);

        await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId });

        const query = await client.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnSp1', collectionName: 'Col', query: {},
        });
        assert.equal(getDocs(query).length, 1);
        assert.equal(getDocs(query)[0].name, 'KeepMe');

        client.close();
      });

      await this.test('RELEASE_SAVEPOINT removes savepoint', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const begin = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnSp2', collectionName: 'Col' });
        const txnId = begin.data?.transactionId;

        await client.send(CommandType.SAVEPOINT, { transactionId: txnId, savepointName: 'spA' });
        const release = await client.send(CommandType.RELEASE_SAVEPOINT, { transactionId: txnId, savepointName: 'spA' });
        assert.equal(release.statusCode, 200);

        const rbSp = await client.send(CommandType.ROLLBACK_TO_SAVEPOINT, { transactionId: txnId, savepointName: 'spA' });
        assert.equal(rbSp.statusCode >= 400, true);

        await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId });
        client.close();
      });

      await this.test('Duplicate savepoint name returns error', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const begin = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnSp3', collectionName: 'Col' });
        const txnId = begin.data?.transactionId;

        await client.send(CommandType.SAVEPOINT, { transactionId: txnId, savepointName: 'dup' });
        const dup = await client.send(CommandType.SAVEPOINT, { transactionId: txnId, savepointName: 'dup' });
        assert.equal(dup.statusCode >= 400, true);

        await client.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId });
        client.close();
      });
    });

    await this.describe('Validation & Edge Cases', async () => {
      await this.test('BEGIN with non-existent database returns 404 and does not create folder (SEC-17)', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const fakeDb = 'NonExistentDbTxnSec17';
        const res = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: fakeDb, collectionName: 'Col1' });
        assert.equal(res.statusCode, 404);
        assert.equal(res.message, 'Database not found');

        const fakeDbPath = path.join(this.testDir, 'TcpTxnTestDB', fakeDb);
        assert.ok(!fs.existsSync(fakeDbPath), 'Non-existent DB folder should NOT be created');
        client.close();
      });

      await this.test('BEGIN with non-existent collection returns 404 and does not create folder (SEC-17)', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const fakeCol = 'NonExistentColTxnSec17';
        const res = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnDb1', collectionName: fakeCol });
        assert.equal(res.statusCode, 404);
        assert.equal(res.message, 'Collection not found');

        const fakeColPath = path.join(this.testDir, 'TcpTxnTestDB', 'TxnDb1', fakeCol);
        assert.ok(!fs.existsSync(fakeColPath), 'Non-existent collection folder should NOT be created');
        client.close();
      });

      await this.test('BEGIN without dbName returns error', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const res = await client.send(CommandType.BEGIN_TRANSACTION, { collectionName: 'X' });
        assert.equal(res.statusCode >= 400, true);
        client.close();
      });

      await this.test('BEGIN without collectionName returns error', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const res = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'X' });
        assert.equal(res.statusCode >= 400, true);
        client.close();
      });

      await this.test('COMMIT without transactionId returns error', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const res = await client.send(CommandType.COMMIT_TRANSACTION, {});
        assert.equal(res.statusCode >= 400, true);
        client.close();
      });

      await this.test('INSERT with transactionId on wrong connection fails', async () => {
        const client1 = new RawTcpClient();
        const client2 = new RawTcpClient();
        await client1.connect();
        await client2.connect();

        const begin = await client1.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnCross', collectionName: 'Col' });
        const txnId = begin.data?.transactionId;

        const insert = await client2.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnCross', collectionName: 'Col',
          data: { name: 'Bad' },
          transactionId: txnId,
        });
        assert.equal(insert.statusCode >= 400, true);

        await client1.send(CommandType.ROLLBACK_TRANSACTION, { transactionId: txnId });
        client1.close();
        client2.close();
      });

      await this.test('SAVEPOINT without transactionId returns error', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const res = await client.send(CommandType.SAVEPOINT, { savepointName: 'sp' });
        assert.equal(res.statusCode >= 400, true);
        client.close();
      });

      await this.test('SAVEPOINT without savepointName returns error', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const res = await client.send(CommandType.SAVEPOINT, { transactionId: 'x' });
        assert.equal(res.statusCode >= 400, true);
        client.close();
      });
    });

    await this.describe('Transactional Isolation', async () => {
      await this.test('Uncommitted inserts not visible to other connections', async () => {
        const client1 = new RawTcpClient();
        const client2 = new RawTcpClient();
        await client1.connect();
        await client2.connect();

        const begin = await client1.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnIso', collectionName: 'Col' });
        const txnId = begin.data?.transactionId;

        await client1.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnIso', collectionName: 'Col',
          data: { name: 'Hidden' },
          transactionId: txnId,
        });

        const query = await client2.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnIso', collectionName: 'Col', query: {},
        });
        assert.equal(query.statusCode, 200);
        assert.equal(getDocs(query).length, 0);

        await client1.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId });

        const query2 = await client2.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnIso', collectionName: 'Col', query: {},
        });
        assert.equal(getDocs(query2).length, 1);
        assert.equal(getDocs(query2)[0].name, 'Hidden');

        client1.close();
        client2.close();
      });
    });

    await this.describe('Connection Disconnect Cleanup', async () => {
      await this.test('Disconnect during transaction triggers auto-rollback', async () => {
        const client = new RawTcpClient();
        await client.connect();

        const begin = await client.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnDisconnect', collectionName: 'Col' });
        const txnId = begin.data?.transactionId;

        await client.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnDisconnect', collectionName: 'Col',
          data: { name: 'ShouldVanish' },
          transactionId: txnId,
        });

        client.close();
        await new Promise<void>((resolve) => setTimeout(resolve, 500));

        const client2 = new RawTcpClient();
        await client2.connect();
        const query = await client2.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnDisconnect', collectionName: 'Col', query: {},
        });
        assert.equal(query.statusCode, 200);
        assert.equal(getDocs(query).length, 0);

        client2.close();
      });
    });

    await this.describe('Idle Transaction Cleanup', async () => {
      await this.test('Idle transaction exceeding timeout is automatically rolled back and frees resources', async () => {
        const client1 = new RawTcpClient();
        await client1.connect();

        const begin1 = await client1.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnIdle', collectionName: 'Col' });
        assert.equal(begin1.statusCode, 200);
        const txnId1 = begin1.data?.transactionId;

        await client1.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnIdle', collectionName: 'Col',
          data: { name: 'ExpiredTxnData' },
          transactionId: txnId1,
        });

        // Small delay to ensure elapsed time > 1ms
        await new Promise<void>((resolve) => setTimeout(resolve, 10));

        // Trigger cleanup of idle transactions exceeding 1ms
        const rolledBack = await TransactionManager.getInstance().cleanupExpired(1);
        assert.ok(rolledBack >= 1, 'Expected at least 1 idle transaction to be rolled back');

        // Subsequent operation with expired transaction ID should fail
        const commitExpired = await client1.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId1 });
        assert.ok(commitExpired.statusCode !== 200, 'Expired transaction commit should fail');

        // Verify data was not committed
        const client2 = new RawTcpClient();
        await client2.connect();
        const query = await client2.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnIdle', collectionName: 'Col', query: {},
        });
        assert.equal(query.statusCode, 200);
        assert.equal(getDocs(query).length, 0);

        // Verify another transaction can now begin and commit operations cleanly on the collection
        const begin2 = await client2.send(CommandType.BEGIN_TRANSACTION, { dbName: 'TxnIdle', collectionName: 'Col' });
        assert.equal(begin2.statusCode, 200);
        const txnId2 = begin2.data?.transactionId;

        await client2.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'TxnIdle', collectionName: 'Col',
          data: { name: 'NewTxnData' },
          transactionId: txnId2,
        });

        const commit2 = await client2.send(CommandType.COMMIT_TRANSACTION, { transactionId: txnId2 });
        assert.equal(commit2.statusCode, 200);

        const queryAfter = await client2.send(CommandType.QUERY_DOCUMENTS, {
          dbName: 'TxnIdle', collectionName: 'Col', query: {},
        });
        assert.equal(queryAfter.statusCode, 200);
        assert.equal(getDocs(queryAfter).length, 1);
        assert.equal(getDocs(queryAfter)[0].name, 'NewTxnData');

        client1.close();
        client2.close();
      });
    });

    await this.describe('TCP Read and system operations', async () => {
      await this.test('QUERY_DOCUMENTS honors an index hint', async () => {
        const client = new RawTcpClient();
        await client.connect();
        await client.send(CommandType.INSERT_DOCUMENT, { dbName: 'TxnRead', collectionName: 'Items', data: { category: 'a', value: 1 } });
        await client.send(CommandType.INSERT_DOCUMENT, { dbName: 'TxnRead', collectionName: 'Items', data: { category: 'b', value: 2 } });
        const index = await client.send(CommandType.CREATE_INDEX, { dbName: 'TxnRead', collectionName: 'Items', fieldNames: ['category'] });
        assert.ok(index.statusCode >= 200 && index.statusCode < 300);
        const query = await client.send(CommandType.QUERY_DOCUMENTS, { dbName: 'TxnRead', collectionName: 'Items', query: { category: 'a' }, hint: 'category' });
        assert.equal(query.statusCode, 200);
        assert.equal(getDocs(query).length, 1);
        client.close();
      });

      await this.test('AGGREGATE and GET_INSTANCE_INFO are available over TCP', async () => {
        const client = new RawTcpClient();
        await client.connect();
        await client.send(CommandType.INSERT_DOCUMENT, { dbName: 'TxnReadAgg', collectionName: 'Items', data: { value: 1 } });
        const aggregate = await client.send(CommandType.AGGREGATE, { dbName: 'TxnReadAgg', collectionName: 'Items', pipeline: [{ $count: 'total' }] });
        assert.equal(aggregate.statusCode, 200);
        const info = await client.send(CommandType.GET_INSTANCE_INFO, {});
        assert.equal(info.statusCode, 200);
        const health = await client.send(CommandType.HEALTH, {});
        assert.equal(health.statusCode, 200);
        assert.equal(health.data?.status, 'ok');
        client.close();
      });
    });
  }
}

export = TcpTransactionTests;
