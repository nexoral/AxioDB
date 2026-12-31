import * as fs from 'fs';
import * as path from 'path';
import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import { AxioDB } from '../../axiodb.js';
import { General } from '../../lib/config/Keys/Keys.js';
import Transaction from '../../lib/Services/Transaction/Transaction.service.js';
import TransactionRegistry from '../../lib/Services/Transaction/TransactionRegistry.service.js';
import WriteAheadLog from '../../lib/Services/Transaction/WriteAheadLog.service.js';
import TransactionController from '../../lib/server/controller/Transaction/Transaction.controller.js';
import LockManager from '../../lib/Services/Transaction/LockManager.service.js';
import type { WALEntry } from '../../lib/config/Interfaces/Transaction/transaction.interface.js';

type DatabaseInstance = Awaited<ReturnType<AxioDB['createDB']>>;
type CollectionInstance = Awaited<ReturnType<DatabaseInstance['createCollection']>>;

interface DocRecord extends Record<string, unknown> {
  documentId?: string;
  name?: string;
  email?: string;
  age?: number;
  status?: string;
  profile?: {
    title?: string;
    department?: string;
    skills?: string[];
  };
  settings?: {
    theme?: string;
    notifications?: boolean;
  };
}

interface QueryData {
  documents: DocRecord[];
}

interface TotalData {
  total: number;
}

interface ApiResult<T = unknown> {
  status: boolean;
  statusCode?: number;
  message?: string;
  data: T;
}

interface TestTransactionInternals {
  WAL: {
    appendLogBatch: (entries: unknown[]) => Promise<{ status: boolean; message?: string }>;
  };
  FileManager: {
    WriteFile: (filePath: string, data: unknown) => Promise<{ status: boolean; message?: string }>;
  };
}

interface CollectionWithPath {
  path: string;
}

class TransactionTests extends TestRunner {
  private testDir: string;
  private dbInstance: AxioDB | null;
  private testDB: DatabaseInstance | null;
  private collection: CollectionInstance | null;

  constructor() {
    super('Transaction Test Suite');
    this.testDir = './Test/TestTransaction';
    this.dbInstance = null;
    this.testDB = null;
    this.collection = null;
  }

  async setUp(): Promise<void> {
    this.log('Setting up test environment...', 'info');

    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }

    this.dbInstance = new AxioDB({ RootName: 'TransactionTestDB', CustomPath: this.testDir });
    this.testDB = await this.dbInstance.createDB('TestDB');
    this.collection = await this.testDB.createCollection('Users');
    await this.collection.newIndex('email', 'age', 'name');

    this.log('Test environment ready', 'success');
  }

  async tearDown(): Promise<void> {
    this.log('Cleaning up...', 'info');
    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }
    this.log('Cleanup complete', 'success');
  }

  async runTests(): Promise<void> {
    const collection = this.collection!;
    const dbInstance = this.dbInstance!;
    const collectionPath = (collection as unknown as CollectionWithPath).path;

    // Basic Transaction Tests
    await this.describe('Basic Transaction Operations', async () => {
      await this.test('Transaction - Insert operations', async () => {
        const txn = collection.beginTransaction();
        await txn
          .insert({ name: 'TxAlice', email: 'txalice@test.com', age: 25 })
          .insert({ name: 'TxBob', email: 'txbob@test.com', age: 30 })
          .commit();

        const users = (await collection.query({}).exec()) as ApiResult<QueryData>;
        assert.isSuccess(users);
        assert.equal(users.data.documents.length, 2);
      });

      await this.test('Transaction - Update operations', async () => {
        const txn = collection.beginTransaction();
        await txn
          .update({ name: 'TxAlice' }, { age: 26 })
          .commit();

        const user = (await collection.query({ name: 'TxAlice' }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(user);
        assert.equal(user.data.documents[0].age, 26);
      });

      await this.test('Transaction - Update nested properties preserves sibling properties', async () => {
        await collection.insert({
          name: 'TxNested',
          email: 'nested@test.com',
          age: 28,
          profile: {
            title: 'Engineer',
            department: 'Core',
            skills: ['TypeScript'],
          },
          settings: {
            theme: 'dark',
            notifications: true,
          },
        });

        const txn = collection.beginTransaction();
        await txn
          .update(
            { name: 'TxNested' },
            {
              profile: { department: 'Platform' },
              settings: { theme: 'light' },
            }
          )
          .commit();

        const user = (await collection.query({ name: 'TxNested' }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(user);
        assert.equal(user.data.documents.length, 1);
        const doc = user.data.documents[0];
        assert.equal(doc.profile?.title, 'Engineer');
        assert.equal(doc.profile?.department, 'Platform');
        assert.deepEqual(doc.profile?.skills, ['TypeScript']);
        assert.equal(doc.settings?.theme, 'light');
        assert.equal(doc.settings?.notifications, true);
        assert.equal(doc.age, 28);
      });

      await this.test('Transaction - Delete operations', async () => {
        // Add a user to delete
        await collection.insert({ name: 'TxDelete', email: 'delete@test.com', age: 40 });

        const beforeCount = (await collection.totalDocuments()) as ApiResult<TotalData>;
        const txn = collection.beginTransaction();
        await txn.delete({ name: 'TxDelete' }).commit();

        const afterCount = (await collection.totalDocuments()) as ApiResult<TotalData>;
        assert.isBelow(afterCount.data.total, beforeCount.data.total);
      });

      await this.test('Transaction - Mixed operations', async () => {
        await collection.insert({ name: 'TxMixed', email: 'mixed@test.com', age: 35 });

        const txn = collection.beginTransaction();
        await txn
          .insert({ name: 'TxNew', email: 'new@test.com', age: 22 })
          .update({ name: 'TxMixed' }, { status: 'active' })
          .commit();

        const mixed = (await collection.query({ name: 'TxMixed' }).exec()) as ApiResult<QueryData>;
        const newUser = (await collection.query({ name: 'TxNew' }).exec()) as ApiResult<QueryData>;

        assert.equal(mixed.data.documents[0].status, 'active');
        assert.equal(newUser.data.documents.length, 1);
      });
    });

    // Rollback Tests
    await this.describe('Transaction Rollback', async () => {
      await this.test('Rollback prevents insert', async () => {
        const beforeCount = (await collection.totalDocuments()) as ApiResult<TotalData>;

        const txn = collection.beginTransaction();
        txn.insert({ name: 'RollbackUser', email: 'rollback@test.com', age: 50 });
        await txn.rollback();

        const afterCount = (await collection.totalDocuments()) as ApiResult<TotalData>;
        assert.equal(afterCount.data.total, beforeCount.data.total);

        // Stronger than a count check: the specific document must not be findable
        // by any of its indexed fields either - a rollback that undid the file but
        // left a stale index entry would still "work" by count but corrupt lookups.
        const byName = (await collection.query({ name: 'RollbackUser' }).exec()) as ApiResult<QueryData>;
        assert.equal(byName.data.documents.length, 0, 'Rolled-back document must not be findable by name');
        const byEmail = (await collection.query({ email: 'rollback@test.com' }).exec()) as ApiResult<QueryData>;
        assert.equal(byEmail.data.documents.length, 0, 'Rolled-back document must not be findable by its indexed email either');
      });

      await this.test('Rollback on a mixed insert+update+delete transaction undoes all three', async () => {
        // The classic atomicity check: several different operation types in one
        // transaction, rolled back instead of committed - every single one of them
        // must revert, not just the last one or the first one.
        await collection.insert({ name: 'RB_ToUpdate', email: 'rb-update@test.com', age: 60, status: 'original' });
        await collection.insert({ name: 'RB_ToDelete', email: 'rb-delete@test.com', age: 61 });

        const txn = collection.beginTransaction();
        txn
          .insert({ name: 'RB_NewInsert', email: 'rb-new@test.com', age: 62 })
          .update({ name: 'RB_ToUpdate' }, { status: 'changed' })
          .delete({ name: 'RB_ToDelete' });
        await txn.rollback();

        const newInsert = (await collection.query({ name: 'RB_NewInsert' }).exec()) as ApiResult<QueryData>;
        assert.equal(newInsert.data.documents.length, 0, 'Rolled-back insert must not exist');

        const updated = (await collection.query({ name: 'RB_ToUpdate' }).exec()) as ApiResult<QueryData>;
        assert.equal(updated.data.documents.length, 1, 'Document targeted by rolled-back update must still exist');
        assert.equal(updated.data.documents[0].status, 'original', 'Rolled-back update must restore the original field value, not the attempted new one');

        const deleted = (await collection.query({ name: 'RB_ToDelete' }).exec()) as ApiResult<QueryData>;
        assert.equal(deleted.data.documents.length, 1, 'Document targeted by rolled-back delete must still exist');
      });

      await this.test('WAL append failure aborts the commit and rolls back', async () => {
        // The WAL entry is the durable record of intent: if appendLog() fails
        // (disk full, EIO) the commit must NOT proceed to mutate documents, and
        // must leave no orphaned .tmp staging files behind.
        await collection.insert({ name: 'WAL_Existing', email: 'wal-existing@test.com', age: 70, status: 'original' });

        const txn = collection.beginTransaction();
        txn
          .insert({ name: 'WAL_NewInsert', email: 'wal-new@test.com', age: 71 })
          .update({ name: 'WAL_Existing' }, { status: 'changed' });

        // Inject a WAL write failure - appendLogBatch returns an error result (it does
        // not throw), exactly like a real disk failure would.
        (txn as unknown as TestTransactionInternals).WAL.appendLogBatch = async () => ({
          status: false,
          message: 'injected WAL failure',
        });

        const result = await txn.commit();
        assert.isError(result);

        // Query WAL_NewInsert (the rolled-back insert) under the spy: this is the query
        // that resolves the phantom index entry staged in the shared in-memory cache and
        // points at the never-written file, so it must produce no "Failed to read file".
        const originalError = console.error;
        let phantomRead = false;
        console.error = (...args: unknown[]) => {
          if (args.some((a) => String(a).includes('Failed to read file'))) phantomRead = true;
        };
        let newInsert: ApiResult<QueryData>;
        let existing: ApiResult<QueryData>;
        try {
          newInsert = (await collection.query({ name: 'WAL_NewInsert' }).exec()) as ApiResult<QueryData>;
          existing = (await collection.query({ name: 'WAL_Existing' }).exec()) as ApiResult<QueryData>;
        } finally {
          console.error = originalError;
        }
        assert.equal(newInsert.data.documents.length, 0, 'Insert must not be applied when the WAL write failed');
        assert.equal(existing.data.documents.length, 1, 'Update target must still exist');
        assert.equal(existing.data.documents[0].status, 'original', 'Update must not be applied when the WAL write failed');
        assert.equal(phantomRead, false, 'Rollback must clean the in-memory index so no phantom (never-written) file is read');

        // No orphaned .tmp staging file may remain anywhere in the data dir.
        const findTmp = (dir: string): boolean => {
          let found = false;
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = `${dir}/${entry.name}`;
            if (entry.isDirectory()) {
              found = findTmp(full) || found;
            } else if (entry.name.includes('.tmp-')) {
              found = true;
            }
          }
          return found;
        };
        assert.equal(findTmp(this.testDir), false, 'A failed commit must not leak .tmp staging files');
      });

      await this.test('Staging (.tmp) write failure aborts the commit and cleans orphaned .tmp files', async () => {
        // Fix #2 + #3: if a .tmp staging write fails partway through a multi-op
        // transaction, the commit must abort AND rollback must remove the .tmp file
        // that the earlier, already-staged op left behind.
        const txn = collection.beginTransaction();
        txn
          .insert({ name: 'STAGE_First', email: 'stage-first@test.com', age: 80 })
          .insert({ name: 'STAGE_Second', email: 'stage-second@test.com', age: 81 });

        // Let the WAL append succeed (real), but fail the SECOND .tmp staging write,
        // so the first op's .tmp is a genuine orphan that rollback must clean up.
        let stageCalls = 0;
        const txnInternal = txn as unknown as TestTransactionInternals;
        const originalWriteFile = txnInternal.FileManager.WriteFile.bind(txnInternal.FileManager);
        txnInternal.FileManager.WriteFile = async (filePath: string, data: unknown) => {
          if (String(filePath).includes('.tmp-')) {
            stageCalls++;
            if (stageCalls >= 2) {
              return { status: false, message: 'injected staging failure on 2nd op' };
            }
          }
          return originalWriteFile(filePath, data);
        };

        const result = await txn.commit();
        assert.isError(result);
        assert.ok(stageCalls >= 2, 'The second staging write should have been attempted');

        const originalError = console.error;
        let phantomRead = false;
        console.error = (...args: unknown[]) => {
          if (args.some((a) => String(a).includes('Failed to read file'))) phantomRead = true;
        };
        let first: ApiResult<QueryData>;
        let second: ApiResult<QueryData>;
        try {
          first = (await collection.query({ name: 'STAGE_First' }).exec()) as ApiResult<QueryData>;
          second = (await collection.query({ name: 'STAGE_Second' }).exec()) as ApiResult<QueryData>;
        } finally {
          console.error = originalError;
        }
        assert.equal(first.data.documents.length, 0, 'First op must not be applied when a later staging write failed');
        assert.equal(second.data.documents.length, 0, 'Second op must not be applied when its staging write failed');
        assert.equal(phantomRead, false, 'Rollback must clean the in-memory index so no phantom (never-written) file is read');

        // The first op DID write a .tmp file before the second failed - rollback must have removed it.
        const findTmp = (dir: string): boolean => {
          for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = `${dir}/${entry.name}`;
            if (entry.isDirectory()) {
              if (findTmp(full)) return true;
            } else if (entry.name.includes('.tmp-')) {
              return true;
            }
          }
          return false;
        };
        assert.equal(findTmp(this.testDir), false, 'Rollback must clean the orphaned .tmp file from the already-staged op');
      });

      await this.test('Recovery sweeps orphaned WAL files that have no registry entry', async () => {
        // A crash between createWAL() and registerTransaction() leaves a .wal with no
        // registry entry. The registry-driven recovery loop never sees it, so without
        // an explicit sweep it survives forever (the flaky crash-recovery failure).
        // This reproduces that state deterministically - no SIGKILL timing needed.
        const txnDir = `${collectionPath}/.transactions`;
        fs.mkdirSync(txnDir, { recursive: true });

        const orphanWal = `${txnDir}/ORPHANTXNNOREG01${General.WAL_File_EXT}`;
        fs.writeFileSync(orphanWal, ''); // empty, exactly like a crash-before-register orphan
        assert.equal(fs.existsSync(orphanWal), true, 'Precondition: orphan WAL exists');

        await Transaction.recoverTransactions(collectionPath);

        assert.equal(fs.existsSync(orphanWal), false, 'Recovery must sweep an orphan WAL with no registry entry');
      });

      await this.test('Empty transaction throws error', async () => {
        const txn = collection.beginTransaction();
        const result = (await txn.commit()) as ApiResult;
        // Empty transaction returns error response rather than throwing
        assert.isError(result);
        assert.ok(result.message && result.message.includes('No operations'), 'Should mention no operations');
      });
    });

    // Savepoint Tests
    await this.describe('Savepoint Operations', async () => {
      await this.test('Create and rollback to savepoint', async () => {
        const txn = collection.beginTransaction();

        txn.insert({ name: 'SP_User1', email: 'sp1@test.com', age: 20 });
        txn.savepoint('sp1');
        txn.insert({ name: 'SP_User2', email: 'sp2@test.com', age: 21 });
        txn.rollbackTo('sp1');

        await txn.commit();

        const user1 = (await collection.query({ name: 'SP_User1' }).exec()) as ApiResult<QueryData>;
        const user2 = (await collection.query({ name: 'SP_User2' }).exec()) as ApiResult<QueryData>;

        assert.equal(user1.data.documents.length, 1, 'SP_User1 should exist');
        assert.equal(user2.data.documents.length, 0, 'SP_User2 should not exist (rolled back)');
      });

      await this.test('Multiple savepoints', async () => {
        const txn = collection.beginTransaction();

        txn.insert({ name: 'Multi_SP1', email: 'multi1@test.com', age: 30 });
        txn.savepoint('first');
        txn.insert({ name: 'Multi_SP2', email: 'multi2@test.com', age: 31 });
        txn.savepoint('second');
        txn.insert({ name: 'Multi_SP3', email: 'multi3@test.com', age: 32 });

        // Rollback to first savepoint (should remove SP2 and SP3)
        txn.rollbackTo('first');
        await txn.commit();

        const sp1 = (await collection.query({ name: 'Multi_SP1' }).exec()) as ApiResult<QueryData>;
        const sp2 = (await collection.query({ name: 'Multi_SP2' }).exec()) as ApiResult<QueryData>;
        const sp3 = (await collection.query({ name: 'Multi_SP3' }).exec()) as ApiResult<QueryData>;

        assert.equal(sp1.data.documents.length, 1);
        assert.equal(sp2.data.documents.length, 0);
        assert.equal(sp3.data.documents.length, 0);
      });

      await this.test('Release savepoint', async () => {
        const txn = collection.beginTransaction();

        txn.insert({ name: 'Release_SP', email: 'release@test.com', age: 40 });
        txn.savepoint('toRelease');
        txn.releaseSavepoint('toRelease');

        // Trying to rollback to released savepoint should fail
        try {
          txn.rollbackTo('toRelease');
          throw new Error('Should have thrown error');
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error);
          assert.ok(message.includes('not found'));
        }
      });

      await this.test('Duplicate savepoint name throws error', async () => {
        const txn = collection.beginTransaction();

        txn.savepoint('duplicate');
        try {
          txn.savepoint('duplicate');
          throw new Error('Should have thrown error for duplicate savepoint');
        } catch (error: unknown) {
          const message = error instanceof Error ? error.message : String(error);
          assert.ok(message.includes('already exists'));
        }
      });
    });

    // Session Tests
    await this.describe('Session-based Transactions', async () => {
      await this.test('startSession creates session', async () => {
        const session = collection.startSession();
        assert.exists(session);
        assert.exists(session.getSessionId());
        await session.endSession();
      });

      await this.test('withTransaction - auto commit on success', async () => {
        const session = collection.startSession();

        const result = await session.withTransaction(async (txn) => {
          txn.insert({ name: 'SessionUser', email: 'session@test.com', age: 28 });
        });

        assert.isSuccess(result);

        const user = (await collection.query({ name: 'SessionUser' }).exec()) as ApiResult<QueryData>;
        assert.equal(user.data.documents.length, 1);

        await session.endSession();
      });

      await this.test('withTransaction - auto rollback on error', async () => {
        const session = collection.startSession({ maxRetries: 1 });
        const beforeCount = (await collection.totalDocuments()) as ApiResult<TotalData>;

        const result = await session.withTransaction(async (txn) => {
          txn.insert({ name: 'FailUser', email: 'fail@test.com', age: 30 });
          throw new Error('Intentional failure');
        });

        assert.isError(result);

        const afterCount = (await collection.totalDocuments()) as ApiResult<TotalData>;
        assert.equal(afterCount.data.total, beforeCount.data.total, 'Should rollback on error');

        await session.endSession();
      });

      await this.test('Session options - custom timeout', async () => {
        const session = collection.startSession({
          defaultTimeout: 5000,
          maxRetries: 2
        });

        assert.ok(session.isSessionActive());
        await session.endSession();
        assert.ok(!session.isSessionActive());
      });
    });

    // Index Consistency Tests
    await this.describe('Transaction Index Consistency', async () => {
      await this.test('Index updated after transaction commit', async () => {
        const txn = collection.beginTransaction();
        await txn
          .insert({ name: 'IndexTest', email: 'indextest@test.com', age: 45 })
          .commit();

        // Query using indexed field
        const byEmail = (await collection.query({ email: 'indextest@test.com' }).exec()) as ApiResult<QueryData>;
        const byName = (await collection.query({ name: 'IndexTest' }).exec()) as ApiResult<QueryData>;

        assert.equal(byEmail.data.documents.length, 1);
        assert.equal(byName.data.documents.length, 1);
      });
    });

    // JSONL on-disk format. The registry and WAL only exist while commit() is running, so
    // these drive the services directly rather than through the collection API.
    await this.describe('Transaction registry & WAL JSONL format', async () => {
      const registryPath = (): string =>
        `${collectionPath}/.transactions/${General.Transaction_Registry_File}`;
      const metadataFor = (transactionId: string) => ({
        transactionId,
        collectionPath,
        status: 'ACTIVE' as const,
        startTime: new Date().toISOString(),
        lockedDocuments: [] as string[],
        isolationLevel: 'READ_COMMITTED' as const,
      });

      await this.test('WAL replay rejects file paths outside the collection', async () => {
        const outsidePath = path.resolve(collectionPath, '..', 'outside.axiodb');
        fs.writeFileSync(outsidePath, 'unchanged');
        const wal = new WriteAheadLog(collectionPath, 'MALICIOUS');
        await wal.createWAL();
        const entry: WALEntry = {
          transactionId: 'MALICIOUS',
          timestamp: new Date().toISOString(),
          operationType: 'UPDATE',
          documentId: 'target',
          fileName: '../outside.axiodb',
          beforeData: 'original',
          afterData: 'attacker-controlled',
          checksum: '',
        };
        await wal.appendLog(entry);

        const result = await wal.redo();
        assert.isError(result);
        assert.equal(fs.readFileSync(outsidePath, 'utf-8'), 'unchanged');
      });

      await this.test('Registry is JSONL - one parseable JSON object per line', async () => {
        const registry = new TransactionRegistry(collectionPath);
        await registry.registerTransaction(metadataFor('JSONLSHAPETXN0001'));
        await registry.registerTransaction(metadataFor('JSONLSHAPETXN0002'));

        const lines = fs
          .readFileSync(registryPath(), 'utf-8')
          .split('\n')
          .filter((line) => line.trim().length > 0);

        assert.equal(lines.length, 2, 'One line per registered transaction');
        for (const line of lines) {
          // Throws if the registry is still a single pretty JSON array.
          const parsed = JSON.parse(line) as { transactionId?: string };
          assert.ok(parsed.transactionId, 'Every line is one transaction record');
        }

        await registry.removeTransaction('JSONLSHAPETXN0001');
        await registry.removeTransaction('JSONLSHAPETXN0002');
      });

      await this.test('A status change appends and leaves earlier bytes untouched', async () => {
        const registry = new TransactionRegistry(collectionPath);
        await registry.registerTransaction(metadataFor('APPENDONLYTXN0001'));
        const afterRegister = fs.readFileSync(registryPath(), 'utf-8');

        await registry.updateTransactionStatus('APPENDONLYTXN0001', 'COMMITTED');
        const afterStatus = fs.readFileSync(registryPath(), 'utf-8');

        assert.equal(
          afterStatus.startsWith(afterRegister),
          true,
          'Existing records must be left byte-identical - append, never rewrite'
        );
        assert.isAbove(afterStatus.length, afterRegister.length);

        // Replay still resolves to the newest record for that transaction.
        const active = await registry.getActiveTransactions();
        assert.equal(active.length, 1);
        assert.equal(active[0].status, 'COMMITTED');

        await registry.removeTransaction('APPENDONLYTXN0001');
      });

      await this.test('Registry is truncated once no transaction is left in flight', async () => {
        const registry = new TransactionRegistry(collectionPath);
        await registry.registerTransaction(metadataFor('TRUNCATETXN000001'));
        await registry.removeTransaction('TRUNCATETXN000001');

        assert.equal(
          fs.readFileSync(registryPath(), 'utf-8').trim(),
          '',
          'An append-only log must reset to empty when nothing is in flight'
        );
        assert.equal((await registry.getActiveTransactions()).length, 0);
      });

      await this.test('WAL files are JSONL and cannot collide with the registry', async () => {
        assert.equal(General.WAL_File_EXT, '.wal.jsonl');

        const wal = new WriteAheadLog(collectionPath, 'WALEXTTXN00000001');
        await wal.createWAL();

        const txnDir = `${collectionPath}/.transactions`;
        const walFiles = fs
          .readdirSync(txnDir)
          .filter((f) => f.endsWith(General.WAL_File_EXT));
        assert.includes(walFiles, `WALEXTTXN00000001${General.WAL_File_EXT}`);

        // Recovery scans .transactions/ by this suffix - the registry must not match it,
        // or it would be replayed as if it were a transaction's WAL.
        assert.ok(
          !General.Transaction_Registry_File.endsWith(General.WAL_File_EXT),
          'Registry filename must not match the WAL suffix filter'
        );

        await wal.deleteWAL();
      });
    });

    await this.describe('Transaction HTTP Validation (SEC-17)', async () => {
      await this.test('HTTP POST /api/transaction/begin - non-existent database returns 404 and does not create folder', async () => {
        const controller = new TransactionController(
          dbInstance as unknown as ConstructorParameters<typeof TransactionController>[0]
        );
        let statusCode = 200;
        const mockReply = { code: (c: number) => { statusCode = c; return mockReply; } };
        const mockRequest = { body: { dbName: 'NonExistentDbTxnSec17', collectionName: 'Users' } };
        const res = (await controller.beginTransaction(
          mockRequest as unknown as Parameters<TransactionController['beginTransaction']>[0],
          mockReply as unknown as Parameters<TransactionController['beginTransaction']>[1]
        )) as ApiResult;
        assert.equal(statusCode, 404);
        assert.equal(res.statusCode, 404);
        assert.equal(res.message, 'Database not found');
        const fakeDbPath = `${this.testDir}/TransactionTestDB/NonExistentDbTxnSec17`;
        assert.ok(!fs.existsSync(fakeDbPath), 'Non-existent DB folder should NOT be created');
      });

      await this.test('HTTP POST /api/transaction/begin - non-existent collection returns 404 and does not create folder', async () => {
        const controller = new TransactionController(
          dbInstance as unknown as ConstructorParameters<typeof TransactionController>[0]
        );
        let statusCode = 200;
        const mockReply = { code: (c: number) => { statusCode = c; return mockReply; } };
        const mockRequest = { body: { dbName: 'TestDB', collectionName: 'NonExistentColTxnSec17' } };
        const res = (await controller.beginTransaction(
          mockRequest as unknown as Parameters<TransactionController['beginTransaction']>[0],
          mockReply as unknown as Parameters<TransactionController['beginTransaction']>[1]
        )) as ApiResult;
        assert.equal(statusCode, 404);
        assert.equal(res.statusCode, 404);
        assert.equal(res.message, 'Collection not found');
        const fakeColPath = `${this.testDir}/TransactionTestDB/TestDB/NonExistentColTxnSec17`;
        assert.ok(!fs.existsSync(fakeColPath), 'Non-existent collection folder should NOT be created');
      });
    });

    await this.describe('Transaction Lock Path Traversal Sanitization (SEC-23)', async () => {
      await this.test('Transaction lock operations targeting a documentId with path traversal are sanitized and stay within lock directory', async () => {
        const lockManager = LockManager.getInstance(collectionPath);

        const maliciousDocId = '../../evil_lock';
        const lockDir = `${collectionPath}/.transactions/locks`;
        const outsideLockFile1 = `${collectionPath}/evil_lock.lock`;
        const outsideLockFile2 = `${this.testDir}/evil_lock.lock`;

        // 1. Acquire lock with traversal documentId
        const acquireResult = await lockManager.acquireLock(maliciousDocId, 'TXN_SEC23_TEST', Date.now());
        assert.isSuccess(acquireResult);

        // 2. Verify no lock file escaped outside the locks directory
        assert.ok(!fs.existsSync(outsideLockFile1), 'Lock file must not be created in collection root');
        assert.ok(!fs.existsSync(outsideLockFile2), 'Lock file must not be created in test root');

        // 3. Verify lock file was placed inside designated lockDir with sanitized filename
        const expectedSanitizedLockFile = `${lockDir}/____evil_lock.lock`;
        assert.ok(fs.existsSync(expectedSanitizedLockFile), 'Lock file must exist in designated lockDir with sanitized filename');

        // 4. Verify isLocked and getLockOwner query the sanitized lock
        const isLocked = await lockManager.isLocked(maliciousDocId);
        assert.equal(isLocked, true, 'isLocked must recognize sanitized lock');

        const owner = await lockManager.getLockOwner(maliciousDocId);
        assert.ok(owner !== null, 'Lock owner should be returned');
        assert.equal(owner!.transactionId, 'TXN_SEC23_TEST');
        assert.equal(owner!.documentId, maliciousDocId);

        // 5. Verify releaseLock removes the sanitized lock file
        const releaseResult = await lockManager.releaseLock(maliciousDocId);
        assert.isSuccess(releaseResult);
        assert.ok(!fs.existsSync(expectedSanitizedLockFile), 'Sanitized lock file should be deleted upon release');

        const isLockedAfter = await lockManager.isLocked(maliciousDocId);
        assert.equal(isLockedAfter, false, 'isLocked must return false after release');
      });
    });
  }
}

export = TransactionTests;
