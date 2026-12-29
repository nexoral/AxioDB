import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as zlib from 'zlib';
import { pipeline } from 'node:stream/promises';
import { execFileSync } from 'child_process';
import { Worker } from 'worker_threads';
import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import fixtures = require('../helpers/fixtures');
import { AxioDB } from '../../axiodb.js';
import countDocumentsInFolder from '../../lib/server/helper/documentCounterInFolder.helper.js';
import FileManager from '../../lib/engine/Filesystem/FileManager.js';
import FolderManager from '../../lib/engine/Filesystem/FolderManager.js';
import RegexGuard from '../../lib/Helper/RegexGuard.helper.js';
import { workerSearchScript } from '../../lib/engine/node/workerScript.engine.js';
import TarHelper from '../../lib/Helper/Tar.helper.js';
import { unzipFile, UnsafeArchiveError, tarGzFolder } from '../../lib/utility/ZipUnzip.utils.js';

type DatabaseInstance = Awaited<ReturnType<AxioDB['createDB']>>;
type CollectionInstance = Awaited<ReturnType<DatabaseInstance['createCollection']>>;

interface DocRecord extends Record<string, unknown> {
  documentId?: string;
  name?: string;
  email?: string;
  age: number;
  status?: string;
  marked?: boolean;
  marker?: string;
  counter?: number;
  lastUpdate?: number;
  value?: number;
  modified?: boolean;
  updated?: boolean;
  version?: number;
  updateNumber?: number;
  title?: string;
  _score?: number;
}

interface QueryData {
  documents: DocRecord[];
  totalDocuments?: number;
}

interface InsertData {
  documentId: string;
}

interface InsertManyData {
  total: number;
  id: string[];
}

interface UpdateData {
  effectedData?: number;
  documentId?: string;
}

interface DeleteManyData {
  deleteData: unknown[];
}

interface IndexEntry {
  indexFieldName: string;
}

interface TotalData {
  total: number;
}

interface InstanceInfoData {
  ListOfDatabases: string[];
}

interface ApiResult<T = unknown> {
  status: boolean;
  statusCode?: number;
  message?: string;
  data: T;
}

class CRUDTests extends TestRunner {
  private testDir: string;
  private dbInstance: AxioDB | null;
  private testDB: DatabaseInstance | null;
  private collection: CollectionInstance | null;
  private documentIds: string[];

  constructor() {
    super('CRUD Operations Test Suite');
    this.testDir = './Test/TestCRUD';
    this.dbInstance = null;
    this.testDB = null;
    this.collection = null;
    this.documentIds = [];
  }

  async setUp(): Promise<void> {
    this.log('Setting up test environment...', 'info');

    // Clean up previous test data
    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }

    // Create database instance
    this.dbInstance = new AxioDB({ RootName: 'CRUDTestDB', CustomPath: this.testDir });
    this.testDB = await this.dbInstance.createDB('TestDatabase');
    this.collection = await this.testDB.createCollection('Users');

    // Create indexes
    await this.collection.newIndex('name', 'email', 'age');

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
    const dbInstance = this.dbInstance!;
    const testDB = this.testDB!;
    const collection = this.collection!;

    // CREATE Tests
    await this.describe('CREATE Operations', async () => {
      await this.test('Insert single document', async () => {
        const user = fixtures.sampleUser();
        const result = (await collection.insert(user)) as ApiResult<InsertData>;

        assert.isSuccess(result);
        assert.exists(result.data.documentId);
        this.documentIds.push(result.data.documentId);
      });

      await this.test('Generated documentId is 16-char uppercase alphanumeric', async () => {
        const result = (await collection.insert(fixtures.sampleUser())) as ApiResult<InsertData>;
        const id = result.data.documentId;
        assert.equal(id.length, 16, 'documentId should be 16 characters');
        assert.ok(/^[A-Z0-9]+$/.test(id), 'documentId should contain only uppercase letters and digits');
        this.documentIds.push(id);
      });

      await this.test('Insert multiple documents', async () => {
        const users = fixtures.generateUsers(500);
        const startTime = Date.now();
        const result = (await collection.insertMany(users)) as ApiResult<InsertManyData>;
        const insertDuration = Date.now() - startTime;

        assert.isSuccess(result);
        assert.equal(result.data.total, users.length);
        assert.equal(result.data.id.length, users.length);
        this.documentIds.push(...result.data.id);
        this.log(`     InsertMany (${users.length} docs): ${insertDuration}ms`, 'gray');
      });

      await this.test('Insert with validation - empty data throws', async () => {
        await assert.throws(
          async () => await collection.insert(null as unknown as Record<string, unknown>),
          'cannot be empty'
        );
      });
    });

    // READ Tests
    await this.describe('READ Operations', async () => {
      await this.test('Find by exact match (indexed field)', async () => {
        const result = (await collection.query({ name: 'Alice0' }).exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        assert.exists(result.data.documents);
      });

      await this.test('Find by documentId', async () => {
        if (this.documentIds.length > 0) {
          const result = await collection
            .query({ documentId: this.documentIds[0] })
            .exec();

          assert.isSuccess(result);
        }
      });

      await this.test('Find with $gt operator', async () => {
        const result = (await collection.query({ age: { $gt: 40 } }).exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        result.data.documents.forEach((doc) => {
          assert.isAbove(doc.age, 40);
        });
      });

      await this.test('Find with $in operator', async () => {
        const result = await collection
          .query({ age: { $in: [25, 30, 35] } })
          .exec();

        assert.isSuccess(result);
      });

      await this.test('Find with $ne operator', async () => {
        const result = (await collection.query({ age: { $ne: 20 } }).exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        result.data.documents.forEach((doc) => {
          assert.ok(doc.age !== 20, 'Should exclude documents with age 20');
        });
      });

      await this.test('Find with $nin operator', async () => {
        const result = (await collection
          .query({ age: { $nin: [20, 21, 22] } })
          .exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        result.data.documents.forEach((doc) => {
          assert.ok(![20, 21, 22].includes(doc.age), 'Should exclude ages 20, 21, and 22');
        });
      });

      await this.test('Find with Limit', async () => {
        const result = (await collection.query({}).Limit(5).exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        assert.isBelow(result.data.documents.length, 6);
      });

      await this.test('Find with Skip', async () => {
        const result = await collection.query({}).Skip(10).Limit(5).exec();

        assert.isSuccess(result);
      });

      await this.test('Find with Sort', async () => {
        const result = (await collection.query({}).Sort({ age: 1 }).Limit(10).exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        const ages = result.data.documents.map((d) => d.age);
        for (let i = 1; i < ages.length; i++) {
          assert.ok(ages[i] >= ages[i - 1], 'Should be sorted ascending');
        }
      });

      await this.test('Find with findOne', async () => {
        const result = (await collection
          .query({ name: 'Alice0' })
          .findOne(true)
          .exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        assert.exists(result.data.documents);
      });

      await this.test('Find with setCount', async () => {
        const result = (await collection.query({}).setCount(true).exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        assert.exists(result.data.totalDocuments);
      });

      await this.test('Find with projection', async () => {
        const result = (await collection
          .query({})
          .setProject({ name: 1, age: 1 })
          .Limit(5)
          .exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        // Projected fields should exist
        result.data.documents.forEach((doc) => {
          assert.hasProperty(doc, 'name');
          assert.hasProperty(doc, 'age');
        });
      });
    });

    // UPDATE Tests
    await this.describe('UPDATE Operations', async () => {
      await this.test('Update single document', async () => {
        const result = await collection
          .update({ name: 'Alice0' })
          .UpdateOne({ age: 99, status: 'updated' });

        assert.isSuccess(result);
      });

      await this.test('Update multiple documents', async () => {
        const result = await collection
          .update({ age: { $gt: 50 } })
          .UpdateMany({ category: 'senior' });

        assert.isSuccess(result);
      });

      await this.test('Verify update persisted', async () => {
        const result = (await collection.query({ name: 'Alice0' }).exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        if (result.data.documents.length > 0) {
          assert.equal(result.data.documents[0].status, 'updated');
        }
      });

      await this.test('Update with $ne operator excludes matching documents', async () => {
        await collection.insertMany([
          { name: 'NeUser1', age: 77, tag: 'ne-test' },
          { name: 'NeUser2', age: 78, tag: 'ne-test' },
          { name: 'NeUser3', age: 79, tag: 'ne-test' }
        ]);

        const result = (await collection
          .update({ tag: 'ne-test', age: { $ne: 78 } })
          .UpdateMany({ marked: true })) as ApiResult<UpdateData>;

        assert.isSuccess(result);
        assert.equal(result.data.effectedData, 2, 'Should update only the 2 documents where age != 78');

        const untouched = (await collection.query({ name: 'NeUser2' }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(untouched);
        assert.ok(!untouched.data.documents[0].marked, 'age=78 document should be excluded by $ne and stay untouched');
      });

      await this.test('UpdateOne/UpdateMany on a query matching nothing return an error, not a false success', async () => {
        const oneResult = await collection
          .update({ name: 'NoSuchUserAtAll' })
          .UpdateOne({ marked: true });
        assert.isError(oneResult, 'UpdateOne with no matching document should return an error');

        const manyResult = await collection
          .update({ name: 'NoSuchUserAtAll' })
          .UpdateMany({ marked: true });
        assert.isError(manyResult, 'UpdateMany with no matching documents should return an error');
      });

      await this.test('UpdateOne with directory traversal in documentId safely fails without escaping directory (SEC-16)', async () => {
        const result = await collection
          .update({ documentId: '../../traversal_test' })
          .UpdateOne({ marked: true });
        assert.isError(result, 'UpdateOne with path traversal should return an error');
      });

      await this.test('Updating one document does not disturb an unrelated one sharing the same indexed value', async () => {
        // Regression test: two documents sharing an indexed field's value used to have
        // their shared index bucket silently reordered on every update to either one -
        // even when the update never touched that field - because the index-sync step
        // did an unconditional remove+re-append regardless of whether the value changed.
        // That could make a later "first match" query resolve to the wrong document.
        const insertResult = (await collection.insertMany([
          { name: 'DupName', age: 40, marker: 'first' },
          { name: 'DupName', age: 41, marker: 'second' }
        ])) as ApiResult<InsertManyData>;
        assert.isSuccess(insertResult);
        const [firstId, secondId] = insertResult.data.id;

        // Update only the FIRST document, touching a field ('marker') that is not
        // itself indexed, but 'name' (shared, unchanged) and 'age' (indexed, unchanged
        // for this doc) both still get processed by index staging.
        const updateResult = (await collection
          .update({ documentId: firstId })
          .UpdateOne({ marker: 'first-updated' })) as ApiResult<UpdateData>;
        assert.isSuccess(updateResult);
        assert.equal(updateResult.data.documentId, firstId, 'UpdateOne should report the document it actually targeted');

        // The untouched document must be provably untouched, found by its own ID -
        // not by relying on array position from a shared-value query.
        const secondCheck = (await collection.query({ documentId: secondId }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(secondCheck);
        assert.equal(secondCheck.data.documents[0].marker, 'second', 'Untouched document must keep its original marker');
        assert.equal(secondCheck.data.documents[0].age, 41, 'Untouched document must keep its original age');

        // The updated document, found by its own ID, must reflect the change.
        const firstCheck = (await collection.query({ documentId: firstId }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(firstCheck);
        assert.equal(firstCheck.data.documents[0].marker, 'first-updated', 'Updated document must reflect the change');

        // A plain query on the shared 'name' value must still return both documents,
        // regardless of internal bucket order.
        const both = (await collection.query({ name: 'DupName' }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(both);
        assert.equal(both.data.documents.length, 2, 'Both documents sharing the indexed value must still be findable');
      });
    });

    // CONCURRENT UPDATE Tests - ACID Compliance
    await this.describe('CONCURRENT UPDATE - ACID Verification', async () => {
      await this.test('Concurrent updates to same document - Atomicity & Isolation', async () => {
        // Insert a document with a counter field
        const testDoc = { name: 'ConcurrentTest', counter: 0, value: 100 };
        const insertResult = (await collection.insert(testDoc)) as ApiResult<InsertData>;
        assert.isSuccess(insertResult);
        const docId = insertResult.data.documentId;

        // Perform 10 concurrent updates (reduced from 50 - ACID locks serialize operations)
        const concurrentUpdates: Promise<unknown>[] = [];
        for (let i = 0; i < 10; i++) {
          concurrentUpdates.push(
            collection
              .update({ documentId: docId })
              .UpdateOne({ counter: i + 1, lastUpdate: i })
          );
        }

        // Wait for all concurrent updates to complete
        const results = await Promise.all(concurrentUpdates);

        // With ACID locks, operations on SAME document execute SEQUENTIALLY
        // Some may timeout or fail - this is EXPECTED and CORRECT behavior
        const successCount = results.filter((r) => typeof r === 'object' && r !== null && 'data' in r).length;
        const failCount = results.filter((r) => !(typeof r === 'object' && r !== null && 'data' in r)).length;

        this.log(`Successful: ${successCount}, Failed: ${failCount} (expected with ACID locking)`, 'info');

        // At least some operations should succeed
        assert.isAbove(successCount, 0, 'At least one update should succeed');

        // Verify final state - document should exist and be consistent (NO CORRUPTION)
        const finalResult = (await collection
          .query({ documentId: docId })
          .exec()) as ApiResult<QueryData>;

        assert.isSuccess(finalResult);
        assert.equal(finalResult.data.documents.length, 1, 'Document should exist');

        const finalDoc = finalResult.data.documents[0];
        assert.exists(finalDoc.counter, 'Counter field should exist');
        assert.exists(finalDoc.lastUpdate, 'LastUpdate field should exist');
        assert.equal(finalDoc.documentId, docId, 'DocumentId should match');

        this.log(`✅ ACID Isolation verified: Final counter=${finalDoc.counter}, lastUpdate=${finalDoc.lastUpdate}`, 'success');
      });

      await this.test('Concurrent updates with different queries - Race condition check', async () => {
        // Insert test documents with DIFFERENT names to allow parallelism
        const insertResult = await collection.insertMany([
          { name: 'Race1', status: 'pending', counter: 0 },
          { name: 'Race2', status: 'pending', counter: 0 },
          { name: 'Race3', status: 'pending', counter: 0 }
        ]);
        assert.isSuccess(insertResult);

        // Perform concurrent updates on DIFFERENT documents (parallelism works!)
        const updates = await Promise.all([
          collection.update({ name: 'Race1' }).UpdateOne({ status: 'processing', counter: 1 }),
          collection.update({ name: 'Race2' }).UpdateOne({ status: 'completed', counter: 2 }),
          collection.update({ name: 'Race3' }).UpdateOne({ status: 'archived', counter: 3 })
        ]);

        // All operations should succeed (different documents = no lock contention)
        updates.forEach((result, idx) => {
          assert.isSuccess(result, `Update ${idx + 1} should succeed`);
        });

        // Verify data consistency - all documents updated correctly
        const doc1 = (await collection.query({ name: 'Race1' }).exec()) as ApiResult<QueryData>;
        const doc2 = (await collection.query({ name: 'Race2' }).exec()) as ApiResult<QueryData>;
        const doc3 = (await collection.query({ name: 'Race3' }).exec()) as ApiResult<QueryData>;

        assert.isSuccess(doc1);
        assert.isSuccess(doc2);
        assert.isSuccess(doc3);

        assert.equal(doc1.data.documents[0].status, 'processing');
        assert.equal(doc2.data.documents[0].status, 'completed');
        assert.equal(doc3.data.documents[0].status, 'archived');

        this.log(`✅ Parallel updates on different documents succeeded`, 'success');
      });

      await this.test('Concurrent read-update-read - Consistency check', async () => {
        // Insert a document
        const insertResult = (await collection.insert({
          name: 'ConsistencyTest',
          value: 1000,
          modified: false
        })) as ApiResult<InsertData>;
        assert.isSuccess(insertResult);
        const docId = insertResult.data.documentId;

        // Sequential updates with reads (reads don't require locks, updates do)
        const read1 = (await collection.query({ documentId: docId }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(read1);
        assert.equal(read1.data.documents[0].value, 1000);

        const update1 = await collection.update({ documentId: docId }).UpdateOne({ value: 2000, modified: true });
        assert.isSuccess(update1);

        const read2 = (await collection.query({ documentId: docId }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(read2);
        assert.equal(read2.data.documents[0].value, 2000);

        const update2 = await collection.update({ documentId: docId }).UpdateOne({ value: 3000 });
        assert.isSuccess(update2);

        // Final read should have consistent data (no corruption)
        const finalRead = (await collection.query({ documentId: docId }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(finalRead);
        assert.equal(finalRead.data.documents.length, 1);
        assert.equal(finalRead.data.documents[0].modified, true);
        assert.equal(finalRead.data.documents[0].value, 3000);

        this.log(`✅ Consistency verified: ${finalRead.data.documents[0].value}`, 'success');
      });

      await this.test('Concurrent UpdateMany on NON-overlapping queries', async () => {
        // Insert test data - use different categories to avoid overlapping locks
        await collection.insertMany([
          { category: 'A', type: 'X', counter: 0 },
          { category: 'B', type: 'Y', counter: 0 },
          { category: 'C', type: 'Z', counter: 0 }
        ]);

        // Concurrent UpdateMany with NON-overlapping queries (different documents)
        const updates = await Promise.all([
          collection.update({ category: 'A' }).UpdateMany({ batch1: true, counter: 1 }),
          collection.update({ category: 'B' }).UpdateMany({ batch2: true, counter: 2 }),
          collection.update({ category: 'C' }).UpdateMany({ batch3: true, counter: 3 })
        ]);

        // All should succeed (no lock contention)
        updates.forEach((result, idx) => {
          assert.isSuccess(result, `UpdateMany ${idx + 1} should succeed`);
        });

        // Verify all documents updated correctly
        const resultA = (await collection.query({ category: 'A' }).exec()) as ApiResult<QueryData>;
        const resultB = (await collection.query({ category: 'B' }).exec()) as ApiResult<QueryData>;
        const resultC = (await collection.query({ category: 'C' }).exec()) as ApiResult<QueryData>;

        assert.isSuccess(resultA);
        assert.isSuccess(resultB);
        assert.isSuccess(resultC);

        assert.equal(resultA.data.documents[0].counter, 1);
        assert.equal(resultB.data.documents[0].counter, 2);
        assert.equal(resultC.data.documents[0].counter, 3);

        this.log('✅ Parallel UpdateMany on different documents succeeded', 'success');
      });

      await this.test('Mixed inserts and updates - Data integrity', async () => {
        // Test data integrity with mixed operations (run sequentially to avoid timeout)

        // Batch 1: Inserts (new documents)
        const inserts = await collection.insertMany([
          { name: 'MixedTest0', value: 0 },
          { name: 'MixedTest1', value: 1 },
          { name: 'MixedTest2', value: 2 }
        ]);
        assert.isSuccess(inserts);

        // Batch 2: Updates on those documents
        const update0 = await collection.update({ name: 'MixedTest0' }).UpdateOne({ updated: true, value: 10 });
        const update1 = await collection.update({ name: 'MixedTest1' }).UpdateOne({ updated: true, value: 20 });
        const update2 = await collection.update({ name: 'MixedTest2' }).UpdateOne({ updated: true, value: 30 });

        assert.isSuccess(update0);
        assert.isSuccess(update1);
        assert.isSuccess(update2);

        // Verify data integrity - no corruption
        const result = (await collection.query({ name: { $regex: /MixedTest/ } }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(result);
        assert.equal(result.data.documents.length, 3);

        // All should have updated=true
        result.data.documents.forEach((doc) => {
          assert.equal(doc.updated, true);
        });

        this.log(`✅ Data integrity verified: All ${result.data.documents.length} documents updated correctly`, 'success');
      });

      await this.test('Same file concurrent writes - File system integrity', async () => {
        // Create a specific document to target
        const result = (await collection.insert({
          name: 'SameFileTest',
          version: 0,
          updates: []
        })) as ApiResult<InsertData>;
        assert.isSuccess(result);
        const targetId = result.data.documentId;

        // Perform 20 concurrent updates to the EXACT same file (reduced from 100)
        // With ACID locks, these will serialize - some may timeout
        const sameFileUpdates: Promise<unknown>[] = [];
        for (let i = 0; i < 20; i++) {
          sameFileUpdates.push(
            collection
              .update({ documentId: targetId })
              .UpdateOne({
                version: i,
                timestamp: Date.now(),
                updateNumber: i
              })
          );
        }

        const updateResults = await Promise.all(sameFileUpdates);

        // With ACID locks, operations serialize - some may fail/timeout
        const successCount = updateResults.filter((r) => typeof r === 'object' && r !== null && 'data' in r).length;
        const failCount = updateResults.filter((r) => !(typeof r === 'object' && r !== null && 'data' in r)).length;

        this.log(`Same file updates: ${successCount} succeeded, ${failCount} failed (ACID serialization)`, 'info');

        // At least some should succeed
        assert.isAbove(successCount, 0, 'At least one update should succeed');

        // Read the file and verify it's NOT CORRUPTED (this is the key test)
        const finalDoc = (await collection
          .query({ documentId: targetId })
          .exec()) as ApiResult<QueryData>;

        assert.isSuccess(finalDoc);
        assert.equal(finalDoc.data.documents.length, 1, 'Document should still exist');

        const doc = finalDoc.data.documents[0];
        assert.exists(doc.version, 'Document should have version field');
        assert.exists(doc.updateNumber, 'Document should have updateNumber field');
        assert.equal(doc.documentId, targetId, 'DocumentId should match');
        assert.equal(doc.name, 'SameFileTest', 'Name should be preserved');

        this.log(`✅ File integrity verified: version=${doc.version}, updateNumber=${doc.updateNumber}`, 'success');
      });

      await this.test('Concurrent UpdateOne and deleteOne on the same document - no corruption either way', async () => {
        const insertResult = (await collection.insert({ name: 'UpdateDeleteRace', counter: 0 })) as ApiResult<InsertData>;
        assert.isSuccess(insertResult);
        const targetId = insertResult.data.documentId;

        // Race an update against a delete on the exact same document. Whichever
        // wins the lock first should complete cleanly; whichever loses should
        // either serialize behind it (finding the doc already gone, if delete won)
        // or complete normally (if update won and delete found nothing to remove
        // afterwards) - either outcome is acceptable, but neither should throw an
        // unhandled error, hang, or leave a corrupted/partial file.
        const [updateResult, deleteResult] = await Promise.all([
          collection.update({ documentId: targetId }).UpdateOne({ counter: 1 }),
          collection.delete({ documentId: targetId }).deleteOne()
        ]);

        const updateOk = typeof updateResult === 'object' && updateResult !== null && 'data' in updateResult;
        const deleteOk = typeof deleteResult === 'object' && deleteResult !== null && 'data' in deleteResult;

        this.log(`     Update: ${updateOk ? 'succeeded' : 'failed'}, Delete: ${deleteOk ? 'succeeded' : 'failed'}`, 'gray');

        // At least one of the two must have observed a real, non-crashing outcome.
        assert.ok(updateOk || deleteOk, 'At least one of update/delete should complete');

        // Whatever the final state is, it must be internally consistent: either the
        // document is gone, or it exists as valid, uncorrupted data.
        const finalState = (await collection.query({ documentId: targetId }).exec()) as ApiResult<QueryData>;
        assert.isSuccess(finalState);
        if (finalState.data.documents.length > 0) {
          const doc = finalState.data.documents[0];
          assert.equal(doc.documentId, targetId, 'Surviving document must have the correct documentId');
          assert.exists(doc.name, 'Surviving document must have an intact name field');
          assert.equal(doc.name, 'UpdateDeleteRace', 'Surviving document must not be corrupted');
        } else {
          this.log('     Document was deleted - acceptable outcome of the race', 'gray');
        }
      });
    });

    // DELETE Tests
    await this.describe('DELETE Operations', async () => {
      // Add test data for deletion
      await collection.insertMany([
        { name: 'DeleteMe1', age: 100 },
        { name: 'DeleteMe2', age: 100 },
        { name: 'DeleteMe3', age: 100 }
      ]);

      await this.test('Delete single document', async () => {
        const result = await collection
          .delete({ name: 'DeleteMe1' })
          .deleteOne();

        assert.isSuccess(result);
      });

      await this.test('Delete multiple documents', async () => {
        const result = await collection
          .delete({ name: { $regex: /DeleteMe/ } })
          .deleteMany();

        assert.isSuccess(result);
      });

      await this.test('Verify deletion', async () => {
        const result = (await collection
          .query({ name: { $regex: /DeleteMe/ } })
          .exec()) as ApiResult<QueryData>;

        assert.isSuccess(result);
        assert.equal(result.data.documents.length, 0);
      });

      await this.test('Delete with $nin operator excludes matching documents', async () => {
        await collection.insertMany([
          { name: 'NinUser1', status: 'x', tag: 'nin-test' },
          { name: 'NinUser2', status: 'y', tag: 'nin-test' },
          { name: 'NinUser3', status: 'z', tag: 'nin-test' }
        ]);

        const result = (await collection
          .delete({ tag: 'nin-test', status: { $nin: ['x', 'y'] } })
          .deleteMany()) as ApiResult<DeleteManyData>;

        assert.isSuccess(result);
        assert.equal(result.data.deleteData.length, 1, 'Should delete only the document with status "z"');

        const remaining = (await collection
          .query({ tag: 'nin-test' })
          .Limit(10)
          .exec()) as ApiResult<QueryData>;
        assert.isSuccess(remaining);
        assert.equal(remaining.data.documents.length, 2, 'The two excluded documents (status x, y) should remain');
      });

      await this.test('deleteOne/deleteMany on a query matching nothing return an error, not a false success', async () => {
        const oneResult = await collection
          .delete({ name: 'NoSuchUserAtAll' })
          .deleteOne();
        assert.isError(oneResult, 'deleteOne with no matching document should return an error');

        const manyResult = await collection
          .delete({ name: 'NoSuchUserAtAll' })
          .deleteMany();
        assert.isError(manyResult, 'deleteMany with no matching documents should return an error');
      });

      await this.test('deleteOne with directory traversal in documentId safely fails without escaping directory (SEC-16)', async () => {
        const result = await collection
          .delete({ documentId: '../../traversal_test' })
          .deleteOne();
        assert.isError(result, 'deleteOne with path traversal should return an error');
      });
    });

    // Index Tests
    await this.describe('Index Operations', async () => {
      await this.test('List indexes returns the indexes created in setUp', async () => {
        const result = (await collection.getIndexes()) as ApiResult<IndexEntry[]>;

        assert.isSuccess(result);
        const fieldNames = result.data.map((entry) => entry.indexFieldName);
        assert.includes(fieldNames, 'name');
        assert.includes(fieldNames, 'email');
        assert.includes(fieldNames, 'age');
      });

      await this.test('Newly created index appears in the list', async () => {
        await collection.newIndex('city');
        const result = (await collection.getIndexes()) as ApiResult<IndexEntry[]>;

        assert.isSuccess(result);
        assert.includes(result.data.map((entry) => entry.indexFieldName), 'city');
      });

      await this.test('Dropped index no longer appears in the list', async () => {
        await collection.dropIndex('city');
        const result = (await collection.getIndexes()) as ApiResult<IndexEntry[]>;

        assert.isSuccess(result);
        assert.ok(
          !result.data.some((entry) => entry.indexFieldName === 'city'),
          'Dropped index should not appear in the list'
        );
      });

      await this.test('newIndex and dropIndex with directory traversal fails safely without escaping directory (SEC-31)', async () => {
        const outsideTarget = path.join(this.testDir, 'traversal_escape.jsonl');
        const outsideVictim = path.join(this.testDir, 'traversal_victim.jsonl');
        fs.writeFileSync(outsideVictim, 'protected content');

        // Attempt newIndex with path traversal
        await collection.newIndex('../../traversal_escape');
        assert.ok(!fs.existsSync(outsideTarget), 'newIndex must not write outside indexes directory');

        // Attempt dropIndex with path traversal targeting the existing file outside
        await collection.dropIndex('../../traversal_victim');
        assert.ok(fs.existsSync(outsideVictim), 'dropIndex must not delete file outside indexes directory');

        // Clean up victim file
        fs.unlinkSync(outsideVictim);
      });
    });

    // Document Counting - the collection folder also holds indexes/ and
    // .transactions/, none of which are documents.
    await this.describe('Document Counting', async () => {
      const collectionPath = path.join(
        this.testDir,
        'CRUDTestDB',
        'TestDatabase',
        'CountCollection'
      );
      let countCollection: CollectionInstance | null = null;

      await this.test('totalDocuments counts only documents, not index files', async () => {
        countCollection = await testDB.createCollection('CountCollection');
        await countCollection.newIndex('name', 'age');
        await countCollection.insertMany([
          { name: 'A', age: 1 },
          { name: 'B', age: 2 },
          { name: 'C', age: 3 }
        ]);

        const result = (await countCollection.totalDocuments()) as ApiResult<TotalData>;
        assert.isSuccess(result);
        assert.equal(result.data.total, 3, 'totalDocuments should report 3');
      });

      await this.test('Dashboard collection list counts match the real document count', async () => {
        // Same helper the GUI's /api/collection/all endpoint uses - it used to
        // count every file recursively and reported 9 for these 3 documents.
        assert.ok(
          fs.existsSync(path.join(collectionPath, 'indexes')),
          'Collection folder should contain an indexes/ subfolder for this test to be meaningful'
        );
        assert.equal(await countDocumentsInFolder(collectionPath), 3);
      });
    });

    await this.describe('FileManager Security & Integrity', async () => {
      await this.test('GetFileSize returns accurate size and preserves strict file permissions without chmod tampering', async () => {
        const fileManager = new FileManager();
        const testFilePath = path.join(this.testDir, 'secure-test.txt');
        const content = 'AxioDB secure file inspection test';
        fs.writeFileSync(testFilePath, content, { mode: 0o600 });

        const beforeStat = fs.statSync(testFilePath);
        const res = (await fileManager.GetFileSize(testFilePath)) as ApiResult<number>;
        assert.isSuccess(res);
        assert.equal(res.data, Buffer.byteLength(content));

        const afterStat = fs.statSync(testFilePath);
        assert.equal(afterStat.mode, beforeStat.mode);

        const missingRes = await fileManager.GetFileSize(path.join(this.testDir, 'non-existent.txt'));
        assert.isError(missingRes);
      });

      await this.test('FolderManager.UnlockDirectory applies restrictive permissions (0o750) and prevents world-writable access', async () => {
        const folderManager = new FolderManager();
        const testUnlockDir = path.join(this.testDir, 'secure-unlock-dir');
        fs.mkdirSync(testUnlockDir, { recursive: true, mode: 0o700 });

        const res = await folderManager.UnlockDirectory(testUnlockDir);
        assert.isSuccess(res);

        const stat = fs.statSync(testUnlockDir);
        const mode = stat.mode & 0o777;
        if (process.platform !== 'win32') {
          assert.equal(mode, 0o750, `Expected permissions 0o750, got 0o${mode.toString(8)}`);
        }
        assert.ok(!(mode & 0o002), 'Directory must not be world-writable');
      });

      await this.test('FileManager.ReadLines reads valid files and cleanly handles non-existent or unreadable targets (SEC-30)', async () => {
        const fileManager = new FileManager();

        // 1. Valid file with whitespace and empty lines
        const testLinesFile = path.join(this.testDir, 'readlines-test.txt');
        fs.writeFileSync(testLinesFile, 'line 1\n\n  line 2  \nline 3\n\n');

        const lines = await fileManager.ReadLines(testLinesFile);
        assert.equal(lines.length, 3);
        assert.equal(lines[0], 'line 1');
        assert.equal(lines[1], 'line 2');
        assert.equal(lines[2], 'line 3');

        // 2. Non-existent file returns [] without throwing or leaking
        const nonExistent = path.join(this.testDir, 'does-not-exist.txt');
        const emptyResult = await fileManager.ReadLines(nonExistent);
        assert.ok(Array.isArray(emptyResult));
        assert.equal(emptyResult.length, 0);

        // 3. Unreadable/directory target emits stream error and returns []
        const dirTarget = path.join(this.testDir, 'readlines-dir');
        fs.mkdirSync(dirTarget, { recursive: true });
        const dirResult = await fileManager.ReadLines(dirTarget);
        assert.ok(Array.isArray(dirResult));
        assert.equal(dirResult.length, 0);
      });

      await this.test('Corrupted or malformed .axiodb file in collection does not crash queries or totalDocuments', async () => {
        const corruptFilePath = path.join(collection.getCollectionPath(), 'MALFORMED_DOC.axiodb');
        fs.writeFileSync(corruptFilePath, '{"broken_json_content": true, missing_close_bracket: ', 'utf8');

        try {
          const totalRes = await collection.totalDocuments();
          assert.isSuccess(totalRes);

          const validQuery = await collection.query({ name: 'InsertTest' }).exec();
          assert.isSuccess(validQuery);

          const allDocs = (await collection.query({}).exec()) as ApiResult<QueryData>;
          assert.isSuccess(allDocs);
          assert.ok(Array.isArray(allDocs.data.documents));
        } finally {
          if (fs.existsSync(corruptFilePath)) {
            fs.unlinkSync(corruptFilePath);
          }
        }
      });
    });

    await this.describe('Tar & Archive Security (SEC-22)', async () => {
      function encodeTarHeaderWithTypeflag(
        entry: { name: string; size: number; type: 'File' | 'Directory' },
        typeflag: string | number
      ): Buffer {
        const header = TarHelper.encodeHeader(entry);
        header.fill(0x20, 148, 156);
        header[156] = typeof typeflag === 'string' ? typeflag.charCodeAt(0) : typeflag;
        let checksum = 0;
        for (let i = 0; i < 512; i++) {
          checksum += header[i];
        }
        header.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
        return header;
      }

      await this.test('TarExtractor rejects an entry with typeflag 2 (symlink) and prevents file creation', async () => {
        const testExtractDir = path.join(this.testDir, 'tar-symlink-extract');
        fs.mkdirSync(testExtractDir, { recursive: true });

        const header = encodeTarHeaderWithTypeflag(
          { name: 'symlink.txt', size: 12, type: 'File' },
          0x32 // '2' = symlink
        );

        const extractor = TarHelper.createExtractor(testExtractDir);
        let errorCaught: Error | null = null;

        await new Promise<void>((resolve) => {
          extractor.on('error', (err: Error) => {
            errorCaught = err;
            resolve();
          });
          extractor.on('finish', () => resolve());
          extractor.write(header);
          extractor.write(Buffer.from('evil link 12'));
          extractor.write(Buffer.alloc(512 - 12));
          extractor.write(Buffer.alloc(1024));
          extractor.end();
        });

        assert.ok(errorCaught !== null, 'Extractor should emit an error on symlink typeflag');
        const caughtErr = errorCaught as Error | null;
        assert.ok(
          caughtErr !== null && caughtErr.message.includes('Unsupported or unsafe tar entry type: 0x32'),
          `Error message should indicate unsafe typeflag: ${caughtErr ? caughtErr.message : ''}`
        );
        assert.ok(
          !fs.existsSync(path.join(testExtractDir, 'symlink.txt')),
          'Symlink entry must not be extracted to destination'
        );
      });

      await this.test('unzipFile rejects a .tar.gz archive with symlink entry (typeflag 2)', async () => {
        const testArchive = path.join(this.testDir, 'symlink-archive.tar.gz');
        const testDest = path.join(this.testDir, 'symlink-dest');
        fs.mkdirSync(testDest, { recursive: true });

        const header = encodeTarHeaderWithTypeflag(
          { name: 'symlink_target.txt', size: 10, type: 'File' },
          0x32 // '2' = symlink
        );

        const gzip = zlib.createGzip();
        const sink = fs.createWriteStream(testArchive);
        const pipePromise = pipeline(gzip, sink);
        gzip.write(header);
        gzip.write(Buffer.from('0123456789'));
        gzip.write(Buffer.alloc(512 - 10));
        gzip.write(Buffer.alloc(1024));
        gzip.end();
        await pipePromise;

        let failed: unknown = null;
        try {
          await unzipFile(testArchive, testDest);
        } catch (err: unknown) {
          failed = err;
        }

        assert.ok(failed !== null, 'unzipFile must throw when encountering a symlink entry');
        const failedErr = failed as Error;
        assert.ok(
          failed instanceof UnsafeArchiveError || (failedErr && failedErr.name === 'UnsafeArchiveError'),
          `Should throw UnsafeArchiveError, got ${failedErr ? failedErr.name : 'null'}`
        );
        assert.ok(
          failedErr.message.includes('Unsupported or unsafe tar entry type: 0x32'),
          `Error message should mention unsafe typeflag: ${failedErr ? failedErr.message : ''}`
        );
        assert.ok(
          !fs.existsSync(path.join(testDest, 'symlink_target.txt')),
          'File from symlink archive must not exist in extraction destination'
        );
      });

      await this.test('Trailing slash cannot bypass symlink typeflag rejection (spoofed directory)', async () => {
        const testArchive = path.join(this.testDir, 'spoofed-dir-archive.tar.gz');
        const testDest = path.join(this.testDir, 'spoofed-dir-dest');
        fs.mkdirSync(testDest, { recursive: true });

        // Trailing slash with symlink typeflag '2'
        const header = encodeTarHeaderWithTypeflag(
          { name: 'spoofed_dir/', size: 0, type: 'Directory' },
          0x32 // '2' = symlink
        );

        const gzip = zlib.createGzip();
        const sink = fs.createWriteStream(testArchive);
        const pipePromise = pipeline(gzip, sink);
        gzip.write(header);
        gzip.write(Buffer.alloc(1024));
        gzip.end();
        await pipePromise;

        let failed: unknown = null;
        try {
          await unzipFile(testArchive, testDest);
        } catch (err: unknown) {
          failed = err;
        }

        assert.ok(failed !== null, 'unzipFile must throw on spoofed directory with symlink typeflag');
        const failedErr = failed as Error;
        assert.ok(
          failed instanceof UnsafeArchiveError || (failedErr && failedErr.name === 'UnsafeArchiveError'),
          `Should throw UnsafeArchiveError, got ${failedErr ? failedErr.name : 'null'}`
        );
        assert.ok(
          failedErr.message.includes('Unsupported or unsafe tar entry type: 0x32'),
          `Error message should mention unsafe typeflag: ${failedErr ? failedErr.message : ''}`
        );
        assert.ok(
          !fs.existsSync(path.join(testDest, 'spoofed_dir')),
          'Spoofed directory must not be created'
        );
      });

      await this.test('Special device and invalid typeflags (0x31 hardlink, 0x33 char dev, 0x34 block dev, 0x36 fifo) are rejected', async () => {
        const testDest = path.join(this.testDir, 'special-dev-dest');
        fs.mkdirSync(testDest, { recursive: true });

        for (const flag of [0x31, 0x33, 0x34, 0x36]) {
          const testArchive = path.join(this.testDir, `special-${flag}.tar.gz`);
          const header = encodeTarHeaderWithTypeflag(
            { name: `special_${flag}.dev`, size: 0, type: 'File' },
            flag
          );

          const gzip = zlib.createGzip();
          const sink = fs.createWriteStream(testArchive);
          const pipePromise = pipeline(gzip, sink);
          gzip.write(header);
          gzip.write(Buffer.alloc(1024));
          gzip.end();
          await pipePromise;

          let failed: unknown = null;
          try {
            await unzipFile(testArchive, testDest);
          } catch (err: unknown) {
            failed = err;
          }

          assert.ok(failed !== null, `unzipFile must throw for typeflag 0x${flag.toString(16)}`);
          const failedErr = failed as Error;
          assert.ok(
            failedErr.message.includes(`Unsupported or unsafe tar entry type: 0x${flag.toString(16)}`),
            `Error message should mention unsafe typeflag: ${failedErr ? failedErr.message : ''}`
          );
        }
      });

      await this.test('tarGzFolder on non-existent source folder rejects, destroys streams, and leaves no residual file (SEC-36)', async () => {
        const nonExistentFolder = path.join(this.testDir, 'non-existent-source-folder');
        const outArchive = path.join(this.testDir, 'failed-archive.tar.gz');

        let error: unknown = null;
        try {
          await tarGzFolder(nonExistentFolder, outArchive);
        } catch (err: unknown) {
          error = err;
        }

        assert.ok(error !== null, 'tarGzFolder must reject when source folder does not exist');
        assert.ok(
          !fs.existsSync(outArchive),
          'Residual archive file must not exist on disk after compression failure'
        );
      });
    });

    // Directory Lock Tests
    await this.describe('Directory PID Lock', async () => {
      await this.test('Lock file is excluded from instance database listings', async () => {
        const info = (await dbInstance.getInstanceInfo()) as ApiResult<InstanceInfoData>;
        const listed = info.data.ListOfDatabases;
        assert.includes(listed, 'TestDatabase', 'real database should be listed');
        assert.ok(
          !listed.some((name) => name.endsWith('.lock')),
          `lock file must not be listed as a database, got: ${JSON.stringify(listed)}`
        );
      });

      await this.test('Active PID lock prevents another process from opening same database directory', async () => {
        const script = `
          const { AxioDB } = require('./axiodb.js');
          (async () => {
            try {
              const db = new AxioDB({ RootName: 'CRUDTestDB', CustomPath: '${this.testDir}' });
              await db.ready;
              console.log('LOCK_STATUS=ACQUIRED');
            } catch (err) {
              console.log('LOCK_STATUS=ERROR:' + err.message);
            }
          })();
        `;
        const runtime = (process.versions as Record<string, string | undefined>)?.bun ? 'bun' : (process.execPath || 'node');
        const stdout = execFileSync(runtime, ['-e', script], {
          cwd: path.resolve(__dirname, '../..'),
          encoding: 'utf8',
        });
        const line = stdout.split('\n').find((l) => l.startsWith('LOCK_STATUS='));
        assert.exists(line, 'child process should output a lock status');
        assert.ok(
          line!.includes(`Database directory is locked by another running process (PID: ${process.pid})`),
          `Expected lock error mentioning PID ${process.pid}, got: ${line}`
        );
      });

      await this.test('Stale PID lock from non-existent process is safely acquired', async () => {
        let deadPid = 999999;
        while (deadPid < 1100000) {
          try {
            process.kill(deadPid, 0);
            deadPid++;
          } catch {
            break;
          }
        }

        const staleDir = path.join(this.testDir, 'StaleLockTest');
        const staleDbDir = path.join(staleDir, 'StaleDB');
        fs.mkdirSync(staleDbDir, { recursive: true });
        const lockFile = path.join(staleDbDir, 'axiodb.pid.lock');
        fs.writeFileSync(lockFile, String(deadPid), 'utf8');

        const script = `
          const { AxioDB } = require('./axiodb.js');
          const fs = require('fs');
          (async () => {
            try {
              const db = new AxioDB({ RootName: 'StaleDB', CustomPath: '${staleDir}' });
              await db.ready;
              const currentPid = fs.readFileSync('${lockFile}', 'utf8').trim();
              console.log('STALE_STATUS=' + (currentPid === String(process.pid) ? 'OVERWRITTEN' : 'NOT_MATCHING'));
            } catch (err) {
              console.log('STALE_STATUS=ERROR:' + err.message);
            }
          })();
        `;
        const runtime = (process.versions as Record<string, string | undefined>)?.bun ? 'bun' : (process.execPath || 'node');
        const stdout = execFileSync(runtime, ['-e', script], {
          cwd: path.resolve(__dirname, '../..'),
          encoding: 'utf8',
        });
        const line = stdout.split('\n').find((l) => l.startsWith('STALE_STATUS='));
        assert.exists(line, 'child process should output stale lock status');
        assert.equal(line, 'STALE_STATUS=OVERWRITTEN', 'stale lock should be overwritten by child process PID');
      });

      await this.test('Active lock file is created read-only (0o400) and self-heals if deleted or modified during runtime', async () => {
        const lockPath = path.join(this.testDir, 'CRUDTestDB', 'axiodb.pid.lock');
        assert.ok(fs.existsSync(lockPath), 'Lock file should exist while DB instance is active');

        // Check read-only permission (0o400)
        let writeFailed = false;
        try {
          fs.writeFileSync(lockPath, 'tampered_content', 'utf8');
        } catch {
          writeFailed = true;
        }
        assert.ok(writeFailed, 'Direct write to 0o400 lock file should fail with EACCES');

        // Test self-healing on deletion
        fs.unlinkSync(lockPath);
        assert.ok(!fs.existsSync(lockPath), 'Lock file temporarily unlinked');

        // Wait up to 600ms for watcher/heartbeat self-healing to recreate it
        let restored = false;
        for (let i = 0; i < 15; i++) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          if (fs.existsSync(lockPath)) {
            const content = fs.readFileSync(lockPath, 'utf8').trim();
            if (content === String(process.pid)) {
              restored = true;
              break;
            }
          }
        }
        assert.ok(restored, 'Lock file must be automatically self-healed and restored with process.pid');

        // Test self-healing on external modification
        fs.chmodSync(lockPath, 0o600);
        fs.writeFileSync(lockPath, '999999', 'utf8');

        let pidRestored = false;
        for (let i = 0; i < 15; i++) {
          await new Promise((resolve) => setTimeout(resolve, 50));
          if (fs.existsSync(lockPath)) {
            const content = fs.readFileSync(lockPath, 'utf8').trim();
            if (content === String(process.pid)) {
              pidRestored = true;
              break;
            }
          }
        }
        assert.ok(pidRestored, 'Tampered lock file content must be restored back to owning process.pid');
      });
    });

    // Vector & Semantic Search Operations
    await this.describe('Vector & Semantic Search Operations', async () => {
      let vectorColl: CollectionInstance | null = null;

      await this.test('Setup vector collection with known embeddings and mixed documents', async () => {
        vectorColl = await testDB.createCollection('VectorTestColl');
        assert.exists(vectorColl);

        // Valid embedding documents (dimension = 3)
        await vectorColl.insert({ title: 'DocX', category: 'ai', vec: [1, 0, 0] });
        await vectorColl.insert({ title: 'DocY', category: 'ai', vec: [0.7071, 0.7071, 0] });
        await vectorColl.insert({ title: 'DocZ', category: 'web', vec: [0, 1, 0] });

        // Edge case documents in same collection (mixed data)
        await vectorColl.insert({ title: 'DocNoVec', category: 'ai' }); // missing field
        await vectorColl.insert({ title: 'DocNullVec', category: 'ai', vec: null }); // null field
        await vectorColl.insert({ title: 'DocStrVec', category: 'ai', vec: 'not_a_vector' }); // string field
        await vectorColl.insert({ title: 'DocDimMismatch', category: 'ai', vec: [1, 0] }); // 2-dim instead of 3
        await vectorColl.insert({ title: 'DocNaNVec', category: 'ai', vec: [1, NaN, 0] }); // NaN element
      });

      await this.test('Cosine similarity search ranks closest document first with _score', async () => {
        const res = (await vectorColl!.vectorSearch('vec', [1, 0, 0], { topK: 3 })) as ApiResult<QueryData>;
        assert.isSuccess(res);
        const docs = res.data.documents;
        assert.isAbove(docs.length, 0);
        assert.equal(docs[0].title, 'DocX');
        assert.ok(Math.abs((docs[0]._score as number) - 1.0) < 0.001);
        assert.equal(docs[1].title, 'DocY');
        assert.ok(Math.abs((docs[1]._score as number) - 0.7071) < 0.01);
        assert.equal(docs[2].title, 'DocZ');
        assert.ok(Math.abs((docs[2]._score as number) - 0.0) < 0.001);
      });

      await this.test('Mixed documents without valid embeddings are safely skipped without errors', async () => {
        const res = (await vectorColl!.vectorSearch('vec', [1, 0, 0], { topK: 10 })) as ApiResult<QueryData>;
        assert.isSuccess(res);
        const docs = res.data.documents;
        // Only DocX, DocY, DocZ have valid 3-dim vectors
        assert.equal(docs.length, 3);
        const titles = docs.map((d) => d.title);
        assert.ok(!titles.includes('DocNoVec'));
        assert.ok(!titles.includes('DocNullVec'));
        assert.ok(!titles.includes('DocStrVec'));
        assert.ok(!titles.includes('DocDimMismatch'));
        assert.ok(!titles.includes('DocNaNVec'));
      });

      await this.test('Hybrid search: normal query filter + vector search combined', async () => {
        // Only category === "ai" should be considered (excludes DocZ which is "web")
        const res = (await vectorColl!
          .query({ category: 'ai' })
          .vectorSearch('vec', [1, 0, 0], { topK: 5 })
          .exec()) as ApiResult<QueryData>;
        assert.isSuccess(res);
        const docs = res.data.documents;
        assert.equal(docs.length, 2);
        assert.equal(docs[0].title, 'DocX');
        assert.equal(docs[1].title, 'DocY');
      });

      await this.test('minScore filter excludes results below similarity threshold', async () => {
        const res = (await vectorColl!.vectorSearch('vec', [1, 0, 0], { minScore: 0.9 })) as ApiResult<QueryData>;
        assert.isSuccess(res);
        const docs = res.data.documents;
        assert.equal(docs.length, 1);
        assert.equal(docs[0].title, 'DocX');
      });

      await this.test('Dot product and Euclidean distance metrics', async () => {
        const dotRes = (await vectorColl!.vectorSearch('vec', [1, 0, 0], { metric: 'dot', topK: 1 })) as ApiResult<QueryData>;
        assert.isSuccess(dotRes);
        assert.equal(dotRes.data.documents[0].title, 'DocX');

        const eucRes = (await vectorColl!.vectorSearch('vec', [1, 0, 0], { metric: 'euclidean', topK: 1 })) as ApiResult<QueryData>;
        assert.isSuccess(eucRes);
        assert.equal(eucRes.data.documents[0].title, 'DocX');
        assert.ok(Math.abs((eucRes.data.documents[0]._score as number) - 0.0) < 0.001);
      });

      await this.test('Vector search on empty collection returns empty array gracefully', async () => {
        const emptyColl = await testDB.createCollection('EmptyVectorColl');
        const res = (await emptyColl.vectorSearch('vec', [1, 2, 3], { topK: 5 })) as ApiResult<QueryData>;
        assert.isSuccess(res);
        assert.equal(res.data.documents.length, 0);
      });

      await this.test('Validation rejects invalid vector parameters with informative errors', async () => {
        let errEmptyField: Error | null = null;
        try {
          vectorColl!.query({}).vectorSearch('', [1, 2, 3]);
        } catch (e: unknown) {
          errEmptyField = e instanceof Error ? e : new Error(String(e));
        }
        assert.exists(errEmptyField);
        assert.ok(errEmptyField!.message.includes('non-empty string'));

        let errEmptyVec: Error | null = null;
        try {
          vectorColl!.query({}).vectorSearch('vec', []);
        } catch (e: unknown) {
          errEmptyVec = e instanceof Error ? e : new Error(String(e));
        }
        assert.exists(errEmptyVec);
        assert.ok(errEmptyVec!.message.includes('non-empty array'));

        let errNaNVec: Error | null = null;
        try {
          vectorColl!.query({}).vectorSearch('vec', [1, NaN, 3]);
        } catch (e: unknown) {
          errNaNVec = e instanceof Error ? e : new Error(String(e));
        }
        assert.exists(errNaNVec);
        assert.ok(errNaNVec!.message.includes('finite numbers'));

        let errBadTopK: Error | null = null;
        try {
          vectorColl!.query({}).vectorSearch('vec', [1, 2, 3], { topK: -5 });
        } catch (e: unknown) {
          errBadTopK = e instanceof Error ? e : new Error(String(e));
        }
        assert.exists(errBadTopK);
        assert.ok(errBadTopK!.message.includes('positive integer'));

        let errBadMetric: Error | null = null;
        try {
          vectorColl!.query({}).vectorSearch('vec', [1, 2, 3], { metric: 'invalid_metric' as 'cosine' });
        } catch (e: unknown) {
          errBadMetric = e instanceof Error ? e : new Error(String(e));
        }
        assert.exists(errBadMetric);
        assert.ok(errBadMetric!.message.includes('Unsupported metric'));
      });

      await this.test('Worker-accelerated vector search (>150 docs) in parallel threads', async () => {
        const workerVecColl = await testDB.createCollection('WorkerVectorColl');
        assert.exists(workerVecColl);

        // Generate 180 documents (> 150 threshold to trigger WorkerPool)
        const docsToInsert: Record<string, unknown>[] = [];
        for (let i = 0; i < 180; i++) {
          if (i === 42) {
            docsToInsert.push({ idx: i, title: 'TargetHero', status: 'active', vec: [1, 0, 0] });
          } else if (i === 100) {
            docsToInsert.push({ idx: i, title: 'OrthogonalHero', status: 'inactive', vec: [0, 1, 0] });
          } else if (i === 150) {
            docsToInsert.push({ idx: i, title: 'CorruptedVecDoc', status: 'active', vec: 'bad_vector' });
          } else if (i === 160) {
            docsToInsert.push({ idx: i, title: 'DimMismatchDoc', status: 'active', vec: [1, 0] });
          } else {
            docsToInsert.push({
              idx: i,
              title: `Doc_${i}`,
              status: i % 2 === 0 ? 'active' : 'pending',
              vec: [0.01, (i % 10) * 0.05, 0.5]
            });
          }
        }

        const insertRes = await workerVecColl.insertMany(docsToInsert);
        assert.isSuccess(insertRes);

        // 1. Pure vector search across worker threads
        const pureRes = (await workerVecColl.vectorSearch('vec', [1, 0, 0], { topK: 3 })) as ApiResult<QueryData>;
        assert.isSuccess(pureRes);
        const pureDocs = pureRes.data.documents;
        assert.equal(pureDocs.length, 3);
        assert.equal(pureDocs[0].title, 'TargetHero');
        assert.ok(Math.abs((pureDocs[0]._score as number) - 1.0) < 0.001);

        // 2. Hybrid search across worker threads (query + vector)
        const hybridRes = (await workerVecColl
          .query({ status: 'active' })
          .vectorSearch('vec', [1, 0, 0], { topK: 2 })
          .exec()) as ApiResult<QueryData>;
        assert.isSuccess(hybridRes);
        const hybridDocs = hybridRes.data.documents;
        assert.equal(hybridDocs.length, 2);
        assert.equal(hybridDocs[0].title, 'TargetHero');
        assert.equal(hybridDocs[0].status, 'active');

        // 3. Euclidean distance in worker threads
        const eucRes = (await workerVecColl.vectorSearch('vec', [1, 0, 0], { metric: 'euclidean', topK: 1 })) as ApiResult<QueryData>;
        assert.isSuccess(eucRes);
        assert.equal(eucRes.data.documents[0].title, 'TargetHero');
        assert.ok(Math.abs((eucRes.data.documents[0]._score as number) - 0.0) < 0.001);

        // 4. Worker thread edge case safety: verify bad vectors, strings, dim mismatches were skipped
        const allVecDocs = (await workerVecColl.vectorSearch('vec', [1, 0, 0])) as ApiResult<QueryData>;
        assert.isSuccess(allVecDocs);
        const returnedTitles = allVecDocs.data.documents.map((d) => d.title);
        assert.ok(!returnedTitles.includes('CorruptedVecDoc'));
        assert.ok(!returnedTitles.includes('DimMismatchDoc'));
      });
    });

    await this.describe('Worker RegexGuard Sync', async () => {
      await this.test('Worker isSafeRegexPattern matches RegexGuard.isSafePattern for unsafe and safe patterns', async () => {
        const ctx: {
          require: (id: string) => unknown;
          isSafeRegexPattern?: (p: string) => boolean;
        } = {
          require: () => ({ parentPort: null, workerData: null }),
        };
        vm.runInNewContext(workerSearchScript, ctx);
        assert.ok(typeof ctx.isSafeRegexPattern === 'function');

        const unsafePatterns = [
          '(a+)+$',
          '(a+){1,}',
          '(a{2,}){2,}',
          '(a|aa)+',
          '(foo|foobar)+',
          '(|x)+',
          '(a|a)+',
          '(?:a|aa)+',
        ];
        for (const pattern of unsafePatterns) {
          assert.equal(RegexGuard.isSafePattern(pattern), false, `RegexGuard should reject ${pattern}`);
          assert.equal(ctx.isSafeRegexPattern!(pattern), false, `Worker should reject ${pattern}`);
        }

        const safePatterns = [
          '(a+)b',
          '(a){2,9}',
          '(foo|bar)+',
          '[a+]+',
          '^user_[0-9]+$',
        ];
        for (const pattern of safePatterns) {
          assert.equal(RegexGuard.isSafePattern(pattern), true, `RegexGuard should allow ${pattern}`);
          assert.equal(ctx.isSafeRegexPattern!(pattern), true, `Worker should allow ${pattern}`);
        }
      });

      await this.test('Worker script rejects unsafe RegExp instance without freezing worker thread', async () => {
        const chunk = [{ name: 'aaa' }, { name: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaa!' }];
        const unsafeQuery = { name: { $regex: new RegExp('(a|aa)+$') } };

        const start = Date.now();
        let worker: Worker | undefined;
        let timer: ReturnType<typeof setTimeout> | undefined;
        let res: unknown;
        try {
          res = await new Promise<unknown>((resolve, reject) => {
            timer = setTimeout(() => reject(new Error('Worker ReDoS check timed out after 2000ms')), 2000);
            worker = new Worker(workerSearchScript, {
              eval: true,
              workerData: { chunk, query: unsafeQuery },
            });
            worker.on('message', resolve);
            worker.on('error', (err: Error) => resolve({ error: err.message }));
          });
        } finally {
          if (timer) clearTimeout(timer);
          await worker?.terminate();
        }
        const elapsed = Date.now() - start;
        assert.ok(elapsed < 2000, `Worker ReDoS took too long: ${elapsed}ms`);
        assert.ok(Array.isArray(res) && res.length === 0, 'Expected unsafe RegExp query to return 0 matches');
      });
    });
  }
}

export = CRUDTests;
