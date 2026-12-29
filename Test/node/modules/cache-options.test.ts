import * as fs from 'fs';
import * as path from 'path';
import { execFileSync } from 'child_process';
import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import { AxioDB, InstanceTypes } from '../../../axiodb.js';

const InMemoryCache = InstanceTypes.InMemoryCache;

type DatabaseInstance = Awaited<ReturnType<AxioDB['createDB']>>;
type CollectionInstance = Awaited<ReturnType<DatabaseInstance['createCollection']>>;

interface QueryData {
  documents: Record<string, unknown>[];
}

interface ApiResult<T = unknown> {
  status: boolean;
  statusCode?: number;
  message?: string;
  data: T;
}

class CacheOptionsTests extends TestRunner {
  private testDir: string;
  private childDir: string;
  private dbInstance: AxioDB | null;
  private testDB: DatabaseInstance | null;
  private collection: CollectionInstance | null;

  constructor() {
    super('InMemoryCache Options Test Suite');
    this.testDir = './Test/TestCacheOptions';
    this.childDir = './Test/TestCacheOptionsChild';
    this.dbInstance = null;
    this.testDB = null;
    this.collection = null;
  }

  async setUp(): Promise<void> {
    this.log('Setting up test environment...', 'info');

    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }

    // Default instance (cache enabled by default)
    this.dbInstance = new AxioDB({ RootName: 'CacheOptionsDB', CustomPath: this.testDir });
    this.testDB = await this.dbInstance.createDB('TestDatabase');
    this.collection = await this.testDB.createCollection('Users');

    this.log('Test environment ready', 'success');
  }

  async tearDown(): Promise<void> {
    this.log('Cleaning up...', 'info');
    for (const dir of [this.testDir, this.childDir]) {
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
    this.log('Cleanup complete', 'success');
  }

  async runTests(): Promise<void> {
    await this.describe('InMemoryCache Options', async () => {
      await this.test('Default construction stores and retrieves', async () => {
        const cache = new InMemoryCache();
        await cache.setCache('key-default', 'value');
        const details = await cache.getCacheDetails();
        assert.ok(details, 'getCacheDetails should succeed');
        if (details) {
          assert.equal(details.cacheItemCount, 1, 'entry should be stored');
        }
        assert.equal(await cache.getCache('key-default'), 'value', 'value should be retrievable');
      });

      await this.test('Custom minTTL/maxTTL/cacheClearUp accepted', async () => {
        const cache = new InMemoryCache({ minTTL: 1, maxTTL: 10, cacheClearUp: 100 });
        await cache.setCache('key-custom', { a: 1 });
        const got = await cache.getCache('key-custom');
        assert.equal(JSON.stringify(got), JSON.stringify({ a: 1 }), 'value should roundtrip');
      });

      await this.test('Legacy numeric/string TTL overload', async () => {
        const cacheNumeric = new InMemoryCache(60);
        const cacheString = new InMemoryCache('60');
        assert.ok(cacheNumeric, 'numeric overload constructs');
        assert.ok(cacheString, 'string overload constructs');
        await cacheNumeric.setCache('legacy-num', 'v');
        assert.equal(await cacheNumeric.getCache('legacy-num'), 'v', 'numeric overload stores');
        await cacheString.setCache('legacy-str', 'v');
        assert.equal(await cacheString.getCache('legacy-str'), 'v', 'string overload stores');
      });

      await this.test('maxTTL < minTTL throws', async () => {
        await assert.throws(
          () => new InMemoryCache({ minTTL: 15, maxTTL: 5 }),
          'Invalid cache TTL',
        );
      });

      await this.test('Non-positive TTL throws', async () => {
        await assert.throws(
          () => new InMemoryCache({ minTTL: 0 }),
          'Invalid cache TTL',
        );
        await assert.throws(
          () => new InMemoryCache({ maxTTL: -1 }),
          'Invalid cache TTL',
        );
      });

      await this.test('Non-positive cacheClearUp throws', async () => {
        await assert.throws(
          () => new InMemoryCache({ cacheClearUp: 0 }),
          'cacheClearUp must be a positive number',
        );
      });

      await this.test('Housekeeping interval delay is scheduled in milliseconds (cacheClearUp * 1000)', async () => {
        let capturedDelay: number | null = null;
        let createdTimer: ReturnType<typeof setInterval> | null = null;
        const originalSetInterval = global.setInterval;
        try {
          global.setInterval = ((
            fn: (...args: unknown[]) => void,
            delay?: number,
            ...args: unknown[]
          ) => {
            capturedDelay = delay ?? null;
            createdTimer = originalSetInterval(fn, delay, ...args);
            return createdTimer;
          }) as typeof setInterval;
          const cache = new InMemoryCache({ cacheClearUp: 45 });
          assert.equal(capturedDelay, 45000, 'housekeeping interval delay must be cacheClearUp in milliseconds');
          assert.ok(cache, 'cache instance created');
        } finally {
          global.setInterval = originalSetInterval;
          if (createdTimer) {
            clearInterval(createdTimer);
          }
        }
      });

      await this.test('Disabled cache stores nothing and every lookup misses', async () => {
        const cache = new InMemoryCache({ enabled: false });
        assert.equal(await cache.setCache('key-disabled', 'value'), true, 'setCache reports success');
        assert.equal(await cache.getCache('key-disabled'), false, 'no entry is readable');
        assert.equal(await cache.getCache('anything'), false, 'any lookup misses');
        assert.equal(await cache.setTempSearchQuery({ q: 1 }), true, 'setTempSearchQuery no-ops');
        const details = await cache.getCacheDetails();
        assert.ok(details, 'getCacheDetails should succeed');
        if (details) {
          assert.equal(details.cacheItemCount, 0, 'nothing is stored');
          assert.equal(details.tempQueryCount, 0, 'search queries are not tracked');
        }
      });

      await this.test('Two instances are isolated', async () => {
        const cacheA = new InMemoryCache();
        const cacheB = new InMemoryCache();
        await cacheA.setCache('isolated-key', 'only-a');
        assert.equal(await cacheA.getCache('isolated-key'), 'only-a', 'A sees its own entry');
        assert.equal(await cacheB.getCache('isolated-key'), false, 'B does not see As entry');
        const detailsB = await cacheB.getCacheDetails();
        assert.equal(detailsB ? detailsB.cacheItemCount : -1, 0, 'B stays empty');
      });

      await this.test('Invalidation by collection/document/clearAll', async () => {
        const cache = new InMemoryCache();
        await cache.setCache('/db/users::all', [{ documentId: 'ID1' }, { documentId: 'ID2' }], '/db/users');
        assert.equal(
          JSON.stringify(await cache.getCache('/db/users::all')),
          JSON.stringify([{ documentId: 'ID1' }, { documentId: 'ID2' }]),
          'entry stored',
        );

        await cache.invalidateByDocument('/db/users', 'ID1');
        assert.equal(await cache.getCache('/db/users::all'), false, 'document invalidation evicts the entry');

        await cache.setCache('/db/users::all', [{ documentId: 'ID1' }], '/db/users');
        await cache.setCache('/db/users::other', [{ documentId: 'ID9' }], '/db/users');
        await cache.setCache('/db/orders::all', [{ documentId: 'O1' }], '/db/orders');

        await cache.invalidateByCollection('/db/users');
        assert.equal(await cache.getCache('/db/users::all'), false, 'collection invalidation clears users');
        assert.equal(await cache.getCache('/db/users::other'), false, 'collection invalidation clears all users entries');
        assert.equal(
          JSON.stringify(await cache.getCache('/db/orders::all')),
          JSON.stringify([{ documentId: 'O1' }]),
          'orders entry untouched',
        );

        await cache.clearAllCache();
        assert.equal(await cache.getCache('/db/orders::all'), false, 'clearAllCache empties everything');
      });
    });

    await this.describe('AxioDB instance integration', async () => {
      await this.test('Default instance serves consistent reads across repeated identical queries', async () => {
        const collection = this.collection!;
        const docs: { name: string; age: number }[] = [];
        for (let i = 0; i < 5; i++) {
          docs.push({ name: `user-${i}`, age: i * 10 });
        }
        for (const doc of docs) {
          assert.isSuccess(await collection.insert(doc));
        }

        const first = (await collection.query({}).exec()) as ApiResult<QueryData>;
        const second = (await collection.query({}).exec()) as ApiResult<QueryData>;
        assert.isSuccess(first);
        assert.isSuccess(second);
        assert.deepEqual(first, second, 'cached repeat reads return the same result');
        assert.equal(first.data.documents.length, 5, 'all documents are returned');
      });

      await this.test('Cache:false instance still serves correct reads (child process)', async () => {
        const script = `
          const { AxioDB } = require('./axiodb.js');
          (async () => {
            const db = new AxioDB({ Cache: false, RootName: 'CacheDisabledDB', CustomPath: './Test/TestCacheOptionsChild' });
            const d = await db.createDB('DB');
            const c = await d.createCollection('Users');
            await c.insert({ v: 1 });
            await c.insert({ v: 2 });
            await c.insert({ v: 3 });
            const a = await c.query({}).exec();
            const b = await c.query({}).exec();
            console.log('CHILD_RESULT=' + JSON.stringify({
              ok: a.status === true && JSON.stringify(a) === JSON.stringify(b) && a.data.documents.length === 3
            }));
            await db.deleteDatabase('DB');
          })();
        `;
        const runtime = (process.versions as Record<string, string | undefined>)?.bun ? 'bun' : (process.execPath || 'node');
        const stdout = execFileSync(runtime, ['-e', script], {
          cwd: path.resolve(__dirname, '../../..'),
          encoding: 'utf8',
        });
        const line = stdout.split('\n').find((l) => l.startsWith('CHILD_RESULT='));
        assert.exists(line, 'child process should report a result');
        const childResult = JSON.parse(line!.split('CHILD_RESULT=')[1]) as { ok: boolean };
        assert.equal(childResult.ok, true, 'disabled cache instance reads are correct and repeatable');
      });
    });
  }
}

export = CacheOptionsTests;
