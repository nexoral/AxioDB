/**
 * Crash Recovery Test Suite
 *
 * Everything else in this repo tests "does the logic look right" - this suite tests
 * "does it survive an actual, uncontrolled process death mid-write". AxioDB is a
 * singleton per process, so both the crashing side and the post-crash verification
 * side run as separate spawned `node` processes (same reason Test/node/run.js isolates
 * every suite into its own process).
 */

import * as fs from 'fs';
import * as path from 'path';
import { spawn } from 'child_process';

import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import { General } from '../../lib/config/Keys/Keys.js';
import { IndexCache } from '../../lib/Services/Index/IndexCache.service.js';

const LIB_DB_PATH = path.resolve(__dirname, '../../axiodb.js');

interface InsertVerifyPayload {
  count: number;
}

interface PersistedDocument {
  documentId?: unknown;
  payload?: string;
}

interface UpdateVerifyPayload {
  doc: {
    name?: unknown;
    counter?: unknown;
  } | null;
}

interface IndexVerifyPayload {
  total: number;
  catA: number;
  probeEmail: string;
  emailMatch: number;
  rangeMatch: number;
}

/**
 * Spawns `node -e <code>` and resolves with its stdout once it exits on its own
 * (used for the "verify after recovery" side - it should run to completion normally).
 */
const isBun = Boolean((process.versions as Record<string, string | undefined>).bun);
const runtime = isBun ? 'bun' : (process.execPath || 'node');

function runChildToCompletion(code: string, timeoutMs = 15000): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(runtime, ['-e', code], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Child process timed out after ${timeoutMs}ms. stderr: ${stderr}`));
    }, timeoutMs);

    child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
    child.on('exit', (exitCode: number | null) => {
      clearTimeout(timer);
      if (exitCode !== 0) {
        reject(new Error(`Child exited with code ${String(exitCode)}. stderr: ${stderr}`));
      } else {
        resolve(stdout);
      }
    });
  });
}

/**
 * Spawns `node -e <code>`, lets it run for `aliveMs`, then SIGKILLs it - simulating
 * a power loss / OOM kill with no graceful shutdown, no chance to flush anything
 * that wasn't already fsynced.
 */
function runChildThenKill(code: string, aliveMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const child = spawn(runtime, ['-e', code], { stdio: 'ignore' });
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, aliveMs);
    child.on('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function parseLastJsonLine<T>(stdout: string): T {
  const lastLine = stdout.trim().split('\n').pop() ?? '';
  return JSON.parse(lastLine) as T;
}

class CrashRecoveryTests extends TestRunner {
  private readonly testDir = path.resolve(__dirname, '../TestCrashRecovery');

  constructor() {
    super('Crash Recovery Test Suite');
  }

  async setUp(): Promise<void> {
    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }
    fs.mkdirSync(this.testDir, { recursive: true });
  }

  async tearDown(): Promise<void> {
    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }
  }

  async runTests(): Promise<void> {
    await this.describe('Crash Recovery (real SIGKILL mid-write)', async () => {
      await this.test('SIGKILL during rapid inserts leaves no corrupted documents, recovers cleanly', async () => {
        const dbPath = path.join(this.testDir, 'KillInsert');

        const crashCode = `
          const { AxioDB } = require(${JSON.stringify(LIB_DB_PATH)});
          (async () => {
            const db = new AxioDB({ RootName: 'CrashDB', CustomPath: ${JSON.stringify(dbPath)} });
            const database = await db.createDB('TestDB');
            const collection = await database.createCollection('Users');
            let i = 0;
            while (true) {
              await collection.insert({ index: i, payload: 'x'.repeat(200) });
              i++;
            }
          })();
        `;

        // Let it hammer inserts for a short window, then hard-kill - no clean shutdown.
        await runChildThenKill(crashCode, 500);

        // Fresh process, same directory - this is what a real restart does:
        // Collection's constructor fires Transaction.recoverTransactions() on startup.
        const collectionPath = path.join(dbPath, 'CrashDB', 'TestDB', 'Users');

        const verifyCode = `
          const { AxioDB } = require(${JSON.stringify(LIB_DB_PATH)});
          (async () => {
            const db = new AxioDB({ RootName: 'CrashDB', CustomPath: ${JSON.stringify(dbPath)} });
            const database = await db.createDB('TestDB');
            const collection = await database.createCollection('Users');
            // Give the fire-and-forget recovery a moment to finish.
            await new Promise((r) => setTimeout(r, 1000));
            const result = await collection.query({}).Limit(100000).exec();
            process.stdout.write(JSON.stringify({ count: result.data.documents.length }) + '\\n', () => process.exit(0));
          })();
        `;
        const stdout = await runChildToCompletion(verifyCode);
        const { count } = parseLastJsonLine<InsertVerifyPayload>(stdout);

        assert.ok(count > 0, 'Should have recovered at least some documents');

        // Every persisted document file must be complete, valid JSON - never
        // truncated or half-written, no matter where exactly the kill landed.
        const files = fs.readdirSync(collectionPath).filter((f) => f.endsWith('.axiodb'));
        assert.equal(files.length, count, 'File count on disk should match what the query returned');

        for (const file of files) {
          const content = fs.readFileSync(path.join(collectionPath, file), 'utf-8');
          let parsed: PersistedDocument;
          try {
            parsed = JSON.parse(content) as PersistedDocument;
          } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            throw new Error(`File ${file} is corrupted (not valid JSON): ${msg}`);
          }
          assert.exists(parsed.documentId, `File ${file} should have an intact documentId field`);
          assert.exists(parsed.payload, `File ${file} should have an intact payload field`);
          assert.equal(parsed.payload?.length, 200, `File ${file}'s payload should not be truncated`);
        }

        // The WAL for whichever transaction was in-flight at kill time must have
        // been either replayed or undone, then cleaned up - it should never survive
        // a completed recovery pass.
        const txnDir = path.join(collectionPath, '.transactions');
        if (fs.existsSync(txnDir)) {
          const walFiles = fs.readdirSync(txnDir).filter((f) => f.endsWith(General.WAL_File_EXT));
          assert.equal(walFiles.length, 0, 'No WAL files should survive a completed recovery pass');
        }

        // Informational only (not a hard failure): a temp file written just before
        // the kill, but never renamed into place, is a known minor leak - recovery
        // reconstructs the final document correctly from the WAL either way, but
        // nothing currently sweeps orphaned `.tmp-*` files themselves.
        const tempFiles = fs.existsSync(collectionPath)
          ? fs.readdirSync(collectionPath).filter((f) => f.includes('.tmp-'))
          : [];
        this.log(`     Recovered ${count} documents; ${tempFiles.length} orphaned temp file(s) left behind (known minor leak, not corruption)`, 'gray');
      }, { timeout: 20000 });

      await this.test('SIGKILL during a rapid update loop leaves the document in a valid before-or-after state', async () => {
        const dbPath = path.join(this.testDir, 'KillUpdate');

        const setupCode = `
          const { AxioDB } = require(${JSON.stringify(LIB_DB_PATH)});
          (async () => {
            const db = new AxioDB({ RootName: 'CrashDB', CustomPath: ${JSON.stringify(dbPath)} });
            const database = await db.createDB('TestDB');
            const collection = await database.createCollection('Users');
            await collection.insert({ name: 'Target', counter: 0 });
            console.log('done');
            process.exit(0);
          })();
        `;
        await runChildToCompletion(setupCode);

        const crashCode = `
          const { AxioDB } = require(${JSON.stringify(LIB_DB_PATH)});
          (async () => {
            const db = new AxioDB({ RootName: 'CrashDB', CustomPath: ${JSON.stringify(dbPath)} });
            const database = await db.createDB('TestDB');
            const collection = await database.createCollection('Users');
            let i = 0;
            while (true) {
              i++;
              await collection.update({ name: 'Target' }).UpdateOne({ counter: i });
            }
          })();
        `;
        await runChildThenKill(crashCode, 500);

        const verifyCode = `
          const { AxioDB } = require(${JSON.stringify(LIB_DB_PATH)});
          (async () => {
            const db = new AxioDB({ RootName: 'CrashDB', CustomPath: ${JSON.stringify(dbPath)} });
            const database = await db.createDB('TestDB');
            const collection = await database.createCollection('Users');
            await new Promise((r) => setTimeout(r, 1000));
            const result = await collection.query({ name: 'Target' }).exec();
            process.stdout.write(JSON.stringify({ doc: result.data.documents[0] || null }) + '\\n', () => process.exit(0));
          })();
        `;
        const stdout = await runChildToCompletion(verifyCode);
        const { doc } = parseLastJsonLine<UpdateVerifyPayload>(stdout);

        assert.exists(doc, 'Document should still exist after recovery (update never deletes)');
        assert.equal(doc?.name, 'Target', 'Document identity should be intact');
        assert.ok(typeof doc?.counter === 'number', 'counter field should be a valid number, not corrupted/missing');

        this.log(`     Document recovered with counter=${String(doc?.counter)} (some update in the rapid loop, never a torn value)`, 'gray');
      }, { timeout: 20000 });

      await this.test('SIGKILL during indexed inserts recovers with consistent index lookups', async () => {
        const dbPath = path.join(this.testDir, 'KillIndex');

        const crashCode = `
          const { AxioDB } = require(${JSON.stringify(LIB_DB_PATH)});
          (async () => {
            const db = new AxioDB({ RootName: 'CrashDB', CustomPath: ${JSON.stringify(dbPath)} });
            const database = await db.createDB('TestDB');
            const collection = await database.createCollection('Users');
            await collection.newIndex('email', 'category', 'score');
            let i = 0;
            const cats = ['a', 'b', 'c'];
            while (true) {
              await collection.insert({ name: 'User' + i, email: 'u' + i + '@test.com', category: cats[i % 3], score: i % 100 });
              i++;
            }
          })();
        `;

        await runChildThenKill(crashCode, 800);

        const verifyCode = `
          const { AxioDB } = require(${JSON.stringify(LIB_DB_PATH)});
          (async () => {
            const db = new AxioDB({ RootName: 'CrashDB', CustomPath: ${JSON.stringify(dbPath)} });
            const database = await db.createDB('TestDB');
            const collection = await database.createCollection('Users');
            await new Promise((r) => setTimeout(r, 1000));
            const all = await collection.query({}).Limit(50000).exec();
            const catA = await collection.query({ category: 'a' }).Limit(50000).exec();
            // Probe email of an actually recovered document, not hard-coded u5 — avoids flake when <6 docs recovered on slow CI (Node 22)
            const probeEmail = all.data.documents[0]?.email || 'u0@test.com';
            const emailProbe = await collection.query({ email: probeEmail }).Limit(50000).exec();
            const rangeProbe = await collection.query({ score: { $gte: 10, $lte: 20 } }).Limit(50000).exec();
            process.stdout.write(JSON.stringify({
              total: all.data.documents.length,
              catA: catA.data.documents.length,
              probeEmail,
              emailMatch: emailProbe.data.documents.length,
              rangeMatch: rangeProbe.data.documents.length
            }) + '\\n', () => process.exit(0));
          })();
        `;
        const stdout = await runChildToCompletion(verifyCode);
        const { total, catA, probeEmail, emailMatch, rangeMatch } = parseLastJsonLine<IndexVerifyPayload>(stdout);

        assert.ok(total > 0, 'Should have recovered at least some documents');
        assert.ok(catA > 0, 'Indexed $eq query should return matching documents');
        assert.ok(emailMatch > 0, `Exact email lookup for ${probeEmail} should work on recovered index`);
        assert.ok(rangeMatch >= 0, 'Range query should not error after recovery');

        // Verify index meta file exists in JSONL format
        const indexDir = path.join(dbPath, 'CrashDB', 'TestDB', 'Users', 'indexes');
        assert.ok(fs.existsSync(path.join(indexDir, 'index.meta.jsonl')), 'Index meta file should exist as jsonl');

        // Verify no stale index entries: every indexed query result should correspond to an actual .axiodb doc
        const allFiles = fs.readdirSync(path.join(dbPath, 'CrashDB', 'TestDB', 'Users')).filter((f) => f.endsWith('.axiodb'));
        assert.equal(allFiles.length, total, 'File count should match query result — no phantom index entries');

        this.log(`     Recovered ${total} documents; cat_a=${catA}, email_match=${emailMatch}, range_match=${rangeMatch}`, 'gray');
      }, { timeout: 25000 });
    });

    await this.describe('IndexCache docMap reload & directory sync', async () => {
      await this.test('overlapping ensureDocMapLoaded calls share one disk read', async () => {
        const colPath = path.join(this.testDir, 'SharedDocMapLoad');
        const indexDir = path.join(colPath, 'indexes');
        fs.mkdirSync(indexDir, { recursive: true });
        fs.writeFileSync(
          path.join(indexDir, `documentId${General.Index_File_EXT}`),
          [
            JSON.stringify({ fieldName: 'documentId', type: 'header' }),
            JSON.stringify(['docA.axiodb', 0]),
            JSON.stringify({ k: 'docB.axiodb' }),
            'corrupted-json',
          ].join('\n'),
          'utf-8'
        );

        const cache = IndexCache.getInstance(colPath);
        try {
          const fm = (cache as unknown as {
            fileManager: { ReadLines: (p: string) => Promise<string[]> };
          }).fileManager;
          const origReadLines = fm.ReadLines.bind(fm);
          let readCount = 0;
          fm.ReadLines = async (p: string): Promise<string[]> => {
            readCount++;
            await new Promise((r) => setTimeout(r, 30));
            return origReadLines(p);
          };

          await Promise.all([
            cache.ensureDocMapLoaded(),
            cache.ensureDocMapLoaded(),
            cache.ensureDocMapLoaded(),
          ]);

          assert.equal(readCount, 1, 'Concurrent callers should share a single ReadLines call');
          const docMap = cache.getDocMap();
          assert.equal(docMap.length, 2, 'Should load both valid doc IDs and skip corrupted lines');
          assert.equal(docMap[0], 'docA', 'First pointer should resolve to docA');
          assert.equal(docMap[1], 'docB', 'Second pointer should resolve to docB');
        } finally {
          IndexCache.releaseInstance(colPath);
        }
      });

      await this.test('invalidateAll during in-flight load forces waiting callers to await replacement load', async () => {
        const colPath = path.join(this.testDir, 'InvalidatedDocMapLoad');
        const indexDir = path.join(colPath, 'indexes');
        const docIdPath = path.join(indexDir, `documentId${General.Index_File_EXT}`);
        fs.mkdirSync(indexDir, { recursive: true });
        fs.writeFileSync(
          docIdPath,
          [
            JSON.stringify({ fieldName: 'documentId', type: 'header' }),
            JSON.stringify(['oldDoc.axiodb', 0]),
          ].join('\n'),
          'utf-8'
        );

        const cache = IndexCache.getInstance(colPath);
        try {
          const fm = (cache as unknown as {
            fileManager: { ReadLines: (p: string) => Promise<string[]> };
          }).fileManager;
          const origReadLines = fm.ReadLines.bind(fm);
          let callNum = 0;
          let releaseFirstRead!: () => void;
          const firstReadGate = new Promise<void>((resolve) => { releaseFirstRead = resolve; });

          fm.ReadLines = async (p: string): Promise<string[]> => {
            callNum++;
            if (callNum === 1) {
              const staleLines = await origReadLines(p);
              await firstReadGate;
              return staleLines;
            }
            return origReadLines(p);
          };

          const waiter1 = cache.ensureDocMapLoaded();
          const waiter2 = cache.ensureDocMapLoaded();
          await new Promise((r) => setTimeout(r, 20));

          // Update disk state and invalidate while generation 0 is still in flight
          fs.writeFileSync(
            docIdPath,
            [
              JSON.stringify({ fieldName: 'documentId', type: 'header' }),
              JSON.stringify(['newDoc.axiodb', 0]),
            ].join('\n'),
            'utf-8'
          );
          await cache.invalidateAll();
          releaseFirstRead();

          await Promise.all([waiter1, waiter2]);

          assert.ok(callNum >= 2, 'Waiting callers should retry and run a replacement disk load');
          const docMap = cache.getDocMap();
          assert.equal(docMap.length, 1, 'Recovered docMap should not be empty');
          assert.equal(docMap[0], 'newDoc', 'Waiting callers should receive the new generation docMap');
        } finally {
          IndexCache.releaseInstance(colPath);
        }
      });

      await this.test('syncIndexDirectory ignores unsupported errno codes and rethrows unexpected errors', async () => {
        const colPath = path.join(this.testDir, 'SyncIndexDirErrors');
        fs.mkdirSync(path.join(colPath, 'indexes'), { recursive: true });
        const cache = IndexCache.getInstance(colPath);
        const fsPromises = await import('fs/promises');
        const fsMod = (fsPromises as unknown as {
          default?: { open: typeof fsPromises.open };
          open: typeof fsPromises.open;
        });
        const target = fsMod.default ?? fsMod;
        const origOpen = target.open;

        const callSync = async (): Promise<void> => {
          await (cache as unknown as { syncIndexDirectory: () => Promise<void> }).syncIndexDirectory();
        };

        try {
          // Unsupported errno should be swallowed cleanly
          target.open = (async () => {
            const err = new Error('unsupported') as NodeJS.ErrnoException;
            err.code = 'EINVAL';
            throw err;
          }) as unknown as typeof fsPromises.open;
          await callSync();

          // Unexpected errno must propagate
          target.open = (async () => {
            const err = new Error('disk failure') as NodeJS.ErrnoException;
            err.code = 'EIO';
            throw err;
          }) as unknown as typeof fsPromises.open;
          let caughtCode: string | undefined;
          try {
            await callSync();
          } catch (e: unknown) {
            caughtCode = (e as NodeJS.ErrnoException | null)?.code;
          }
          assert.equal(caughtCode, 'EIO', 'Unexpected EIO error should be rethrown');
        } finally {
          target.open = origOpen;
          IndexCache.releaseInstance(colPath);
        }
      });
    });
  }
}

export = CrashRecoveryTests;
