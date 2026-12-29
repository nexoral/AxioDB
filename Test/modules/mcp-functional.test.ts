import Module = require('module');
import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs';

import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import { AxioDB, CoreDBMS } from '../../axiodb.js';
import type { AxioDB as LibAxioDB } from '../../lib/Services/Indexation.operation';
import { buildMcpTools, type RegisteredTool } from '../../lib/Helper/mcp/McpTools.helper.js';
import AuthSeeder from '../../lib/Services/Auth/AuthSeeder.service';
import SessionStore from '../../lib/Services/Auth/SessionStore.service';

interface McpResponsePayload {
  statusCode: number;
  message?: string;
  executionTime?: unknown;
  executionTimeMs?: unknown;
  data?: {
    sessionId?: string;
    exists?: boolean;
    transactionId?: string;
    total?: number;
    status?: string;
    mustChangePassword?: boolean;
    documents?: Record<string, unknown>[];
    data?: {
      documents?: Record<string, unknown>[];
    };
  };
}

interface JsonRpcContent {
  text: string;
}

interface JsonRpcResponse {
  result: {
    content: JsonRpcContent[];
    isError?: boolean;
    serverInfo?: {
      name: string;
    };
    protocolVersion?: string;
    tools?: Array<{ name: string }>;
  };
}

interface HealthResponse {
  service: string;
  port: number;
}

interface HttpRawResponse {
  statusCode: number | undefined;
  body: {
    error: {
      message: string;
    };
  };
}

function asLibAxioDB(instance: AxioDB): LibAxioDB {
  return instance as unknown as LibAxioDB;
}

function getDocuments(payload: McpResponsePayload): Record<string, unknown>[] {
  return payload.data?.documents ?? payload.data?.data?.documents ?? [];
}

class McpFunctionalTests extends TestRunner {
  private readonly testDir = './Test/TestMcpFunctional';
  private db: AxioDB | null = null;
  private handlers = new Map<string, RegisteredTool['handler']>();

  constructor() {
    super('MCP Functional Test Suite');
  }

  async setUp(): Promise<void> {
    void Module;
    void path;
    if (fs.existsSync(this.testDir)) fs.rmSync(this.testDir, { recursive: true, force: true });
    this.db = new AxioDB({ MCP: true, RootName: 'McpFunctionalTestDB', CustomPath: this.testDir, AdminPassword: 'admin' });
    await this.db.createDB('InitDB');
    await new AuthSeeder(asLibAxioDB(this.db), 'admin').seedIfNeeded();

    const nativeTools = buildMcpTools(asLibAxioDB(this.db));
    for (const [name, tool] of nativeTools) {
      this.handlers.set(name, tool.handler);
    }
  }

  async tearDown(): Promise<void> {
    if (this.db) {
      await this.db.stopMCPServer();
    }
    if (fs.existsSync(this.testDir)) fs.rmSync(this.testDir, { recursive: true, force: true });
  }

  private async call(name: string, args: Record<string, unknown>): Promise<McpResponsePayload> {
    const handler = this.handlers.get(name);
    if (!handler) throw new Error(`MCP tool was not registered: ${name}`);
    const result = await handler(args);
    return JSON.parse(result.content[0].text) as McpResponsePayload;
  }

  async runTests(): Promise<void> {
    await this.test('Registers all MCP tool families, including transactions', async () => {
      assert.equal(this.handlers.size, 46);
      assert.ok(this.handlers.has('axiodb_login'));
      assert.ok(this.handlers.has('axiodb_begin_transaction'));
      assert.ok(this.handlers.has('axiodb_vector_search'));
      assert.ok(this.handlers.has('axiodb_create_user'));
      assert.ok(this.handlers.has('axiodb_create_role'));
      assert.ok(this.handlers.has('axiodb_health'));
    });

    const login = await this.call('axiodb_login', { username: 'admin', password: 'admin' });
    const sessionId = login.data?.sessionId ?? '';

    await this.test('Executes MCP database, collection, document, index, and aggregate handlers', async () => {
      assert.equal((await this.call('axiodb_create_database', { sessionId, name: 'McpDB' })).statusCode, 201);
      assert.equal((await this.call('axiodb_create_collection', { sessionId, dbName: 'McpDB', collectionName: 'items' })).statusCode, 201);
      assert.equal((await this.call('axiodb_database_exists', { sessionId, name: 'McpDB' })).data?.exists, true);
      assert.equal((await this.call('axiodb_collection_exists', { sessionId, dbName: 'McpDB', collectionName: 'items' })).data?.exists, true);
      assert.equal((await this.call('axiodb_get_instance_info', { sessionId })).statusCode, 200);
      assert.equal((await this.call('axiodb_get_collection_info', { sessionId, databaseName: 'McpDB' })).statusCode, 200);
      assert.equal((await this.call('axiodb_insert_document', { sessionId, dbName: 'McpDB', collectionName: 'items', document: { category: 'a', value: 2 } })).statusCode, 201);
      assert.equal((await this.call('axiodb_insert_many_documents', { sessionId, dbName: 'McpDB', collectionName: 'items', documents: [{ category: 'b', value: 3 }, { category: 'a', value: 4 }] })).statusCode, 201);
      const query = await this.call('axiodb_query_documents', { sessionId, dbName: 'McpDB', collectionName: 'items', query: { category: 'a' } });
      assert.equal(query.statusCode, 200);
      const documents = getDocuments(query);
      assert.equal(documents.length, 2);
      assert.equal((await this.call('axiodb_create_index', { sessionId, dbName: 'McpDB', collectionName: 'items', fieldNames: ['category'] })).statusCode, 201);
      assert.equal((await this.call('axiodb_list_indexes', { sessionId, dbName: 'McpDB', collectionName: 'items' })).statusCode, 200);
      const hinted = await this.call('axiodb_query_documents', { sessionId, dbName: 'McpDB', collectionName: 'items', query: { category: 'a' }, hint: 'category' });
      assert.equal(hinted.statusCode, 200);
      const ids = documents.map((document) => String(document.documentId));
      assert.equal((await this.call('axiodb_find_documents_by_ids', { sessionId, dbName: 'McpDB', collectionName: 'items', ids })).statusCode, 200);
      assert.equal((await this.call('axiodb_update_document', { sessionId, dbName: 'McpDB', collectionName: 'items', documentId: ids[0], update: { value: 20 } })).statusCode, 200);
      assert.equal((await this.call('axiodb_delete_document', { sessionId, dbName: 'McpDB', collectionName: 'items', documentId: ids[1] })).statusCode, 200);
      assert.equal((await this.call('axiodb_aggregate', { sessionId, dbName: 'McpDB', collectionName: 'items', aggregation: [{ $match: { category: 'a' } }] })).statusCode, 200);
      assert.equal((await this.call('axiodb_drop_index', { sessionId, dbName: 'McpDB', collectionName: 'items', indexName: 'category' })).statusCode, 200);
    });

    await this.test('Executes MCP transaction handlers and rolls back buffered work', async () => {
      const begin = await this.call('axiodb_begin_transaction', { sessionId, dbName: 'McpDB', collectionName: 'items' });
      const transactionId = begin.data?.transactionId ?? '';
      assert.equal((await this.call('axiodb_transaction_insert', { sessionId, transactionId, document: { category: 'rollback' } })).statusCode, 200);
      assert.equal((await this.call('axiodb_transaction_savepoint', { sessionId, transactionId, savepointName: 'before-update' })).statusCode, 200);
      assert.equal((await this.call('axiodb_transaction_update', { sessionId, transactionId, query: { category: 'a' }, update: { staged: true } })).statusCode, 200);
      assert.equal((await this.call('axiodb_transaction_rollback_to_savepoint', { sessionId, transactionId, savepointName: 'before-update' })).statusCode, 200);
      assert.equal((await this.call('axiodb_transaction_release_savepoint', { sessionId, transactionId, savepointName: 'before-update' })).statusCode, 200);
      assert.equal((await this.call('axiodb_transaction_delete', { sessionId, transactionId, query: { category: 'missing' } })).statusCode, 200);
      assert.equal((await this.call('axiodb_rollback_transaction', { sessionId, transactionId })).statusCode, 200);
      const count = await this.call('axiodb_total_documents', { sessionId, dbName: 'McpDB', collectionName: 'items' });
      assert.equal(count.data?.total, 2);
    });

    await this.test('Calling axiodb_logout rolls back any pending transaction belonging to that session (SEC-32)', async () => {
      const loginRes = await this.call('axiodb_login', { username: 'admin', password: 'admin' });
      const testSessionId = loginRes.data?.sessionId ?? '';

      const begin = await this.call('axiodb_begin_transaction', {
        sessionId: testSessionId,
        dbName: 'McpDB',
        collectionName: 'items',
      });
      assert.equal(begin.statusCode, 200);
      const txId = begin.data?.transactionId ?? '';

      const insertRes = await this.call('axiodb_transaction_insert', {
        sessionId: testSessionId,
        transactionId: txId,
        document: { category: 'logout-abort', name: 'WillBeRolledBack' },
      });
      assert.equal(insertRes.statusCode, 200);

      // Calling axiodb_logout should revoke session and rollback the transaction
      const logoutRes = await this.call('axiodb_logout', { sessionId: testSessionId });
      assert.equal(logoutRes.statusCode, 200);

      // Attempting to commit with the logged-out session should fail auth (401)
      const commitRes = await this.call('axiodb_commit_transaction', {
        sessionId: testSessionId,
        transactionId: txId,
      });
      assert.equal(commitRes.statusCode, 401);

      // Attempting to commit with a new active session should fail (404 - transaction rolled back & deleted)
      const newLogin = await this.call('axiodb_login', { username: 'admin', password: 'admin' });
      const verifySessionId = newLogin.data?.sessionId ?? '';
      const commitWithNewSession = await this.call('axiodb_commit_transaction', {
        sessionId: verifySessionId,
        transactionId: txId,
      });
      assert.equal(commitWithNewSession.statusCode, 404);

      // Verify uncommitted document was discarded and not written
      const queryRes = await this.call('axiodb_query_documents', {
        sessionId: verifySessionId,
        dbName: 'McpDB',
        collectionName: 'items',
        query: { category: 'logout-abort' },
      });
      assert.equal(queryRes.statusCode, 200);
      const docs = getDocuments(queryRes);
      assert.equal(docs.length, 0);

      await this.call('axiodb_logout', { sessionId: verifySessionId });
    });

    await this.test('Idle MCP transaction sweep automatically rolls back abandoned transactions (SEC-32)', async () => {
      if (!this.db) throw new Error('DB not initialized');
      const fastSweepTools = buildMcpTools(asLibAxioDB(this.db), { idleTimeoutMs: 50, sweepIntervalMs: 25 });
      const fastCall = async (name: string, args: Record<string, unknown>): Promise<McpResponsePayload> => {
        const handler = fastSweepTools.get(name)?.handler;
        if (!handler) throw new Error(`MCP tool not found: ${name}`);
        const result = await handler(args);
        return JSON.parse(result.content[0].text) as McpResponsePayload;
      };

      const loginRes = await fastCall('axiodb_login', { username: 'admin', password: 'admin' });
      const sweepSessionId = loginRes.data?.sessionId ?? '';

      const beginRes = await fastCall('axiodb_begin_transaction', {
        sessionId: sweepSessionId,
        dbName: 'McpDB',
        collectionName: 'items',
      });
      assert.equal(beginRes.statusCode, 200);
      const txId = beginRes.data?.transactionId ?? '';

      await fastCall('axiodb_transaction_insert', {
        sessionId: sweepSessionId,
        transactionId: txId,
        document: { category: 'idle-abort', name: 'WillBeCleanedUp' },
      });

      // Wait for idle sweep interval to run and roll back the expired transaction
      await new Promise<void>((resolve) => setTimeout(resolve, 120));

      const commitRes = await fastCall('axiodb_commit_transaction', {
        sessionId: sweepSessionId,
        transactionId: txId,
      });
      assert.equal(commitRes.statusCode, 404);

      // Verify document was not committed
      const queryRes = await fastCall('axiodb_query_documents', {
        sessionId: sweepSessionId,
        dbName: 'McpDB',
        collectionName: 'items',
        query: { category: 'idle-abort' },
      });
      assert.equal(queryRes.statusCode, 200);
      const docs = getDocuments(queryRes);
      assert.equal(docs.length, 0);

      if (typeof fastSweepTools.stopCleanupSweep === 'function') {
        fastSweepTools.stopCleanupSweep();
      }
      await fastCall('axiodb_logout', { sessionId: sweepSessionId });
    });

    await this.test('Rejects access to reserved system database (config) in MCP tools (SEC-33)', async () => {
      const colExistsRes = await this.call('axiodb_collection_exists', { sessionId, dbName: 'config', collectionName: 'users' });
      assert.equal(colExistsRes.statusCode, 403);
      assert.equal(colExistsRes.message, 'This is a reserved system database');

      const totalDocsRes = await this.call('axiodb_total_documents', { sessionId, dbName: 'config', collectionName: 'users' });
      assert.equal(totalDocsRes.statusCode, 403);
      assert.equal(totalDocsRes.message, 'This is a reserved system database');

      const beginTxnRes = await this.call('axiodb_begin_transaction', { sessionId, dbName: 'config', collectionName: 'users' });
      assert.equal(beginTxnRes.statusCode, 403);
      assert.equal(beginTxnRes.message, 'This is a reserved system database');
    });

    await this.test('Executes MCP user, role, dashboard, and session handlers', async () => {
      assert.equal((await this.call('axiodb_whoami', { sessionId })).statusCode, 200);
      assert.equal((await this.call('axiodb_list_users', { sessionId })).statusCode, 200);
      assert.equal((await this.call('axiodb_list_roles', { sessionId })).statusCode, 200);
      assert.equal((await this.call('axiodb_list_permissions', { sessionId })).statusCode, 200);
      assert.equal((await this.call('axiodb_get_dashboard_stats', { sessionId })).statusCode, 200);
      assert.equal((await this.call('axiodb_health', { sessionId })).data?.status, 'ok');
      assert.equal((await this.call('axiodb_create_role', { sessionId, roleName: 'McpTempRole', permissions: ['document:view'] })).statusCode, 201);
      assert.equal((await this.call('axiodb_create_user', { sessionId, username: 'mcp-temp-user', password: 'temp1234', role: 'McpTempRole' })).statusCode, 201);
      assert.equal((await this.call('axiodb_update_user_role', { sessionId, username: 'mcp-temp-user', role: 'View' })).statusCode, 200);
      assert.equal((await this.call('axiodb_reset_user_password', { sessionId, username: 'mcp-temp-user', newPassword: 'temp5678' })).statusCode, 200);
      assert.equal((await this.call('axiodb_delete_user', { sessionId, username: 'mcp-temp-user' })).statusCode, 200);
      assert.equal((await this.call('axiodb_delete_role', { sessionId, roleName: 'McpTempRole' })).statusCode, 200);
      assert.equal((await this.call('axiodb_logout', { sessionId })).statusCode, 200);
      const postLogoutWhoami = await this.call('axiodb_whoami', { sessionId });
      assert.equal(postLogoutWhoami.statusCode, 401);
    });

    await this.test('axiodb_vector_search handler: scores, ranks, filters, and supports hybrid search', async () => {
      // Re-login — previous session may have been logged out in earlier test
      const vsLogin = await this.call('axiodb_login', { username: 'admin', password: 'admin' });
      const vsSession = vsLogin.data?.sessionId ?? '';

      // Create a dedicated collection for vector search
      await this.call('axiodb_create_collection', { sessionId: vsSession, dbName: 'McpDB', collectionName: 'vectors' });

      // Insert documents with 3-dimensional embeddings and mixed invalid docs
      await this.call('axiodb_insert_document', { sessionId: vsSession, dbName: 'McpDB', collectionName: 'vectors', document: { title: 'VecA', category: 'ai',  embedding: [1, 0, 0] } });
      await this.call('axiodb_insert_document', { sessionId: vsSession, dbName: 'McpDB', collectionName: 'vectors', document: { title: 'VecB', category: 'ai',  embedding: [0.7071, 0.7071, 0] } });
      await this.call('axiodb_insert_document', { sessionId: vsSession, dbName: 'McpDB', collectionName: 'vectors', document: { title: 'VecC', category: 'web', embedding: [0, 1, 0] } });
      await this.call('axiodb_insert_document', { sessionId: vsSession, dbName: 'McpDB', collectionName: 'vectors', document: { title: 'NoVec', category: 'ai' } });               // missing field
      await this.call('axiodb_insert_document', { sessionId: vsSession, dbName: 'McpDB', collectionName: 'vectors', document: { title: 'BadDim', category: 'ai', embedding: [1, 0] } }); // wrong dims

      // 1. Basic cosine search — VecA should rank first with score ≈ 1.0
      const basicRes = await this.call('axiodb_vector_search', {
        sessionId: vsSession,
        dbName: 'McpDB',
        collectionName: 'vectors',
        field: 'embedding',
        vector: [1, 0, 0],
        options: { topK: 3 },
      });
      assert.equal(basicRes.statusCode, 200);
      const basicDocs = basicRes.data?.documents ?? [];
      assert.equal(basicDocs.length, 3);
      assert.equal(basicDocs[0].title, 'VecA');
      assert.ok(Math.abs(Number(basicDocs[0]._score) - 1.0) < 0.001, 'VecA cosine score should be ~1.0');
      assert.equal(basicDocs[1].title, 'VecB');
      assert.ok(typeof basicDocs[1]._score === 'number', '_score must be a number');

      // 2. Invalid embedding docs are silently skipped — only 3 valid docs returned with topK: 10
      const allRes = await this.call('axiodb_vector_search', {
        sessionId: vsSession,
        dbName: 'McpDB',
        collectionName: 'vectors',
        field: 'embedding',
        vector: [1, 0, 0],
        options: { topK: 10 },
      });
      assert.equal(allRes.statusCode, 200);
      const allDocs = allRes.data?.documents ?? [];
      assert.equal(allDocs.length, 3);
      const titles = allDocs.map((d) => String(d.title));
      assert.ok(!titles.includes('NoVec'),  'doc with missing field must be skipped');
      assert.ok(!titles.includes('BadDim'), 'doc with wrong dimensions must be skipped');

      // 3. minScore threshold — only VecA has cosine score ≥ 0.9
      const minScoreRes = await this.call('axiodb_vector_search', {
        sessionId: vsSession,
        dbName: 'McpDB',
        collectionName: 'vectors',
        field: 'embedding',
        vector: [1, 0, 0],
        options: { minScore: 0.9 },
      });
      assert.equal(minScoreRes.statusCode, 200);
      const minScoreDocs = minScoreRes.data?.documents ?? [];
      assert.equal(minScoreDocs.length, 1);
      assert.equal(minScoreDocs[0].title, 'VecA');

      // 4. Hybrid search — query filter (category: 'ai') + vector search excludes VecC (category 'web')
      const hybridRes = await this.call('axiodb_vector_search', {
        sessionId: vsSession,
        dbName: 'McpDB',
        collectionName: 'vectors',
        field: 'embedding',
        vector: [1, 0, 0],
        options: { topK: 5 },
        query: { category: 'ai' },
      });
      assert.equal(hybridRes.statusCode, 200);
      const hybridDocs = hybridRes.data?.documents ?? [];
      assert.equal(hybridDocs.length, 2);
      assert.ok(!hybridDocs.map((d) => String(d.title)).includes('VecC'), 'VecC (category: web) must be excluded by filter');

      // 5. Euclidean distance metric — VecA is [0,0,0] away from itself
      const eucRes = await this.call('axiodb_vector_search', {
        sessionId: vsSession,
        dbName: 'McpDB',
        collectionName: 'vectors',
        field: 'embedding',
        vector: [1, 0, 0],
        options: { metric: 'euclidean', topK: 1 },
      });
      assert.equal(eucRes.statusCode, 200);
      const eucDocs = eucRes.data?.documents ?? [];
      assert.equal(eucDocs[0].title, 'VecA');
      assert.ok(Math.abs(Number(eucDocs[0]._score) - 0.0) < 0.001, 'Euclidean distance to identical vector must be ~0');

      // 6. Dot product metric — VecA still ranks first
      const dotRes = await this.call('axiodb_vector_search', {
        sessionId: vsSession,
        dbName: 'McpDB',
        collectionName: 'vectors',
        field: 'embedding',
        vector: [1, 0, 0],
        options: { metric: 'dot', topK: 1 },
      });
      assert.equal(dotRes.statusCode, 200);
      assert.equal((dotRes.data?.documents ?? [])[0].title, 'VecA');

      // 7. Validation errors — missing field returns 400
      const noFieldRes = await this.call('axiodb_vector_search', {
        sessionId: vsSession,
        dbName: 'McpDB',
        collectionName: 'vectors',
        field: '',
        vector: [1, 0, 0],
      });
      assert.equal(noFieldRes.statusCode, 400);

      // 8. Validation errors — empty vector returns 400
      const emptyVecRes = await this.call('axiodb_vector_search', {
        sessionId: vsSession,
        dbName: 'McpDB',
        collectionName: 'vectors',
        field: 'embedding',
        vector: [],
      });
      assert.equal(emptyVecRes.statusCode, 400);

      await this.call('axiodb_logout', { sessionId: vsSession });
    });

    await this.test('Native HTTP MCP axiodb_vector_search over JSON-RPC 2.0: end-to-end search and hybrid mode', async () => {
      // Login over native HTTP MCP
      const loginRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 90,
          method: 'tools/call',
          params: { name: 'axiodb_login', arguments: { username: 'admin', password: 'admin' } },
        }),
      });
      const loginPayload = JSON.parse(((await loginRes.json()) as JsonRpcResponse).result.content[0].text) as McpResponsePayload;
      assert.equal(loginPayload.statusCode, 200);
      const vsHttpSession = loginPayload.data?.sessionId ?? '';

      // Create a fresh collection for this test
      const createColRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 91,
          method: 'tools/call',
          params: { name: 'axiodb_create_collection', arguments: { sessionId: vsHttpSession, dbName: 'McpDB', collectionName: 'http_vectors' } },
        }),
      });
      const createColPayload = JSON.parse(((await createColRes.json()) as JsonRpcResponse).result.content[0].text) as McpResponsePayload;
      assert.equal(createColPayload.statusCode, 201);

      // Insert two documents with embeddings
      await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 92,
          method: 'tools/call',
          params: { name: 'axiodb_insert_document', arguments: { sessionId: vsHttpSession, dbName: 'McpDB', collectionName: 'http_vectors', document: { name: 'Alpha', tag: 'x', emb: [1, 0, 0] } } },
        }),
      });
      await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 93,
          method: 'tools/call',
          params: { name: 'axiodb_insert_document', arguments: { sessionId: vsHttpSession, dbName: 'McpDB', collectionName: 'http_vectors', document: { name: 'Beta',  tag: 'y', emb: [0, 1, 0] } } },
        }),
      });

      // Basic vector search — Alpha should be top result
      const vsRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 94,
          method: 'tools/call',
          params: {
            name: 'axiodb_vector_search',
            arguments: {
              sessionId: vsHttpSession,
              dbName: 'McpDB',
              collectionName: 'http_vectors',
              field: 'emb',
              vector: [1, 0, 0],
              options: { topK: 2 },
            },
          },
        }),
      });
      const vsPayload = JSON.parse(((await vsRes.json()) as JsonRpcResponse).result.content[0].text) as McpResponsePayload;
      assert.equal(vsPayload.statusCode, 200);
      const vsDocs = vsPayload.data?.documents ?? [];
      assert.equal(vsDocs[0].name, 'Alpha');
      assert.ok(Math.abs(Number(vsDocs[0]._score) - 1.0) < 0.001, 'Alpha cosine score must be ~1.0 over HTTP MCP');

      // Hybrid search — filter by tag 'x' so only Alpha qualifies
      const hybridRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 95,
          method: 'tools/call',
          params: {
            name: 'axiodb_vector_search',
            arguments: {
              sessionId: vsHttpSession,
              dbName: 'McpDB',
              collectionName: 'http_vectors',
              field: 'emb',
              vector: [1, 0, 0],
              options: { topK: 5 },
              query: { tag: 'x' },
            },
          },
        }),
      });
      const hybridPayload = JSON.parse(((await hybridRes.json()) as JsonRpcResponse).result.content[0].text) as McpResponsePayload;
      assert.equal(hybridPayload.statusCode, 200);
      const hybridDocs = hybridPayload.data?.documents ?? [];
      assert.equal(hybridDocs.length, 1);
      assert.equal(hybridDocs[0].name, 'Alpha');

      await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id: 96,
          method: 'tools/call',
          params: { name: 'axiodb_logout', arguments: { sessionId: vsHttpSession } },
        }),
      });
    });

    await this.test('Native HTTP MCP Server on port 27020 handles JSON-RPC 2.0 and tells unauthenticated agents to log in', async () => {
      // 1. GET /mcp health/discovery
      const healthRes = await fetch('http://localhost:27020/mcp');
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as HealthResponse;
      assert.equal(healthJson.service, 'axiodb-mcp-server');
      assert.equal(healthJson.port, 27020);

      // 2. POST /mcp initialize
      const initRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
      });
      const initJson = (await initRes.json()) as JsonRpcResponse;
      assert.equal(initJson.result.serverInfo?.name, 'axiodb-mcp-server');
      assert.equal(initJson.result.protocolVersion, '2024-11-05');
      const mcpSessionId = initRes.headers.get('mcp-session-id');
      assert.ok(mcpSessionId);

      // 2b. POST /mcp notifications/initialized (Codex / RMCP handshake) returns 202 Accepted
      const initNotifRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'mcp-session-id': mcpSessionId ?? '' },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      });
      assert.equal(initNotifRes.status, 202);
      const notifBody = await initNotifRes.text();
      assert.equal(notifBody, '');

      // 3. POST /mcp tools/list
      const listRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      });
      const listJson = (await listRes.json()) as JsonRpcResponse;
      const tools = listJson.result.tools ?? [];
      assert.ok(Array.isArray(listJson.result.tools));
      assert.equal(tools.length, 46);
      assert.ok(tools.some((t) => t.name === 'axiodb_login'));
      assert.ok(tools.some((t) => t.name === 'axiodb_vector_search'));
      assert.ok(tools.some((t) => t.name === 'axiodb_query_documents'));
      assert.ok(tools.some((t) => t.name === 'axiodb_get_instance_info'));
      assert.ok(tools.some((t) => t.name === 'axiodb_collection_exists'));
      assert.ok(tools.some((t) => t.name === 'axiodb_get_collection_info'));
      assert.ok(tools.some((t) => t.name === 'axiodb_find_documents_by_ids'));
      assert.ok(tools.some((t) => t.name === 'axiodb_aggregate'));
      assert.ok(tools.some((t) => t.name === 'axiodb_transaction_insert'));
      assert.ok(tools.some((t) => t.name === 'axiodb_transaction_savepoint'));
      assert.ok(tools.some((t) => t.name === 'axiodb_update_user_role'));
      assert.ok(tools.some((t) => t.name === 'axiodb_list_permissions'));

      // 4. Call without sessionId tells AI agent to login first
      const noAuthRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'axiodb_list_databases', arguments: {} },
        }),
      });
      const noAuthJson = (await noAuthRes.json()) as JsonRpcResponse;
      assert.equal(noAuthJson.result.isError, true);
      const errPayload = JSON.parse(noAuthJson.result.content[0].text) as McpResponsePayload;
      assert.equal(errPayload.statusCode, 401);
      assert.ok(errPayload.message?.includes('axiodb_login'));

      // 5. Call axiodb_login over native HTTP MCP
      const loginRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'axiodb_login', arguments: { username: 'admin', password: 'admin' } },
        }),
      });
      const loginJson = (await loginRes.json()) as JsonRpcResponse;
      const loginPayload = JSON.parse(loginJson.result.content[0].text) as McpResponsePayload;
      assert.equal(loginPayload.statusCode, 200);
      assert.ok(loginPayload.data?.sessionId);

      // 6. If mustChangePassword is true, password change is enforced first
      if (loginPayload.data?.mustChangePassword) {
        const blockedRes = await fetch('http://localhost:27020/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: { name: 'axiodb_list_databases', arguments: { sessionId: loginPayload.data.sessionId } },
          }),
        });
        const blockedJson = (await blockedRes.json()) as JsonRpcResponse;
        const blockedPayload = JSON.parse(blockedJson.result.content[0].text) as McpResponsePayload;
        assert.equal(blockedPayload.statusCode, 403);

        const changeRes = await fetch('http://localhost:27020/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 6,
            method: 'tools/call',
            params: {
              name: 'axiodb_change_own_password',
              arguments: {
                sessionId: loginPayload.data.sessionId,
                oldPassword: 'admin',
                newPassword: 'newAdminPassword123!',
              },
            },
          }),
        });
        const changeJson = (await changeRes.json()) as JsonRpcResponse;
        const changePayload = JSON.parse(changeJson.result.content[0].text) as McpResponsePayload;
        assert.equal(changePayload.statusCode, 200);
        const oldSessionId = loginPayload.data.sessionId;
        assert.ok(changePayload.data?.sessionId, 'Expected a new sessionId after password change');
        assert.ok(changePayload.data?.sessionId !== oldSessionId, 'Expected sessionId to be rotated');

        const oldSessionRes = await fetch('http://localhost:27020/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 61,
            method: 'tools/call',
            params: { name: 'axiodb_list_databases', arguments: { sessionId: oldSessionId } },
          }),
        });
        const oldSessionJson = (await oldSessionRes.json()) as JsonRpcResponse;
        const oldSessionPayload = JSON.parse(oldSessionJson.result.content[0].text) as McpResponsePayload;
        assert.equal(oldSessionPayload.statusCode, 401, 'Old session should be revoked after password change');

        loginPayload.data.sessionId = changePayload.data?.sessionId;
      }

      // 7. Call with active authenticated session succeeds
      const dbListRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 7,
          method: 'tools/call',
          params: { name: 'axiodb_list_databases', arguments: { sessionId: loginPayload.data?.sessionId } },
        }),
      });
      const dbListJson = (await dbListRes.json()) as JsonRpcResponse;
      const dbListPayload = JSON.parse(dbListJson.result.content[0].text) as McpResponsePayload;
      assert.equal(dbListPayload.statusCode, 200);
      assert.ok(dbListPayload.executionTime);
      assert.ok(typeof dbListPayload.executionTimeMs === 'number');

      // 8. Call axiodb_list_collections with { name: 'InitDB' } or { dbName: 'InitDB' } succeeds
      const colListRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 8,
          method: 'tools/call',
          params: { name: 'axiodb_list_collections', arguments: { sessionId: loginPayload.data?.sessionId, name: 'InitDB' } },
        }),
      });
      const colListJson = (await colListRes.json()) as JsonRpcResponse;
      const colListPayload = JSON.parse(colListJson.result.content[0].text) as McpResponsePayload;
      assert.equal(colListPayload.statusCode, 200);
      assert.ok(colListPayload.executionTime);

      // 9. axiodb_create_index works with fieldName or fieldNames
      const createIdxRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 9,
          method: 'tools/call',
          params: {
            name: 'axiodb_create_index',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              dbName: 'McpDB',
              collectionName: 'items',
              fieldName: 'value',
            },
          },
        }),
      });
      const createIdxJson = (await createIdxRes.json()) as JsonRpcResponse;
      const createIdxPayload = JSON.parse(createIdxJson.result.content[0].text) as McpResponsePayload;
      assert.equal(createIdxPayload.statusCode, 201);

      // 10. axiodb_drop_index works
      const dropIdxRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/call',
          params: {
            name: 'axiodb_drop_index',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              dbName: 'McpDB',
              collectionName: 'items',
              indexName: 'value',
            },
          },
        }),
      });
      const dropIdxJson = (await dropIdxRes.json()) as JsonRpcResponse;
      const dropIdxPayload = JSON.parse(dropIdxJson.result.content[0].text) as McpResponsePayload;
      assert.equal(dropIdxPayload.statusCode, 200);

      // 11. Empty transaction commit returns 200 instead of 500
      const beginRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: {
            name: 'axiodb_begin_transaction',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              dbName: 'McpDB',
              collectionName: 'items',
            },
          },
        }),
      });
      const beginJson = (await beginRes.json()) as JsonRpcResponse;
      const beginPayload = JSON.parse(beginJson.result.content[0].text) as McpResponsePayload;
      assert.equal(beginPayload.statusCode, 200);
      const emptyTxnId = beginPayload.data?.transactionId;

      // Test transaction insert, savepoint, rollbackTo, and commit
      const txInsertRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 12,
          method: 'tools/call',
          params: {
            name: 'axiodb_transaction_insert',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              transactionId: emptyTxnId,
              document: { title: 'tx doc 1' },
            },
          },
        }),
      });
      const txInsertJson = (await txInsertRes.json()) as JsonRpcResponse;
      assert.equal((JSON.parse(txInsertJson.result.content[0].text) as McpResponsePayload).statusCode, 200);

      const spRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 121,
          method: 'tools/call',
          params: {
            name: 'axiodb_transaction_savepoint',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              transactionId: emptyTxnId,
              savepointName: 'sp1',
            },
          },
        }),
      });
      const spJson = (await spRes.json()) as JsonRpcResponse;
      assert.equal((JSON.parse(spJson.result.content[0].text) as McpResponsePayload).statusCode, 200);

      const rbSpRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 122,
          method: 'tools/call',
          params: {
            name: 'axiodb_transaction_rollback_to_savepoint',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              transactionId: emptyTxnId,
              savepointName: 'sp1',
            },
          },
        }),
      });
      const rbSpJson = (await rbSpRes.json()) as JsonRpcResponse;
      assert.equal((JSON.parse(rbSpJson.result.content[0].text) as McpResponsePayload).statusCode, 200);

      const commitRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 123,
          method: 'tools/call',
          params: {
            name: 'axiodb_commit_transaction',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              transactionId: emptyTxnId,
            },
          },
        }),
      });
      const commitJson = (await commitRes.json()) as JsonRpcResponse;
      const commitPayload = JSON.parse(commitJson.result.content[0].text) as McpResponsePayload;
      assert.equal(commitPayload.statusCode, 200);

      // 12. Create user, update user role, reset password, then delete user
      const createUserRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 13,
          method: 'tools/call',
          params: {
            name: 'axiodb_create_user',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              username: 'mcp-live-test-user',
              password: 'testPassword123!',
              role: 'View',
            },
          },
        }),
      });
      const createUserJson = (await createUserRes.json()) as JsonRpcResponse;
      const createUserPayload = JSON.parse(createUserJson.result.content[0].text) as McpResponsePayload;
      assert.equal(createUserPayload.statusCode, 201);

      const updateRoleRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 14,
          method: 'tools/call',
          params: {
            name: 'axiodb_update_user_role',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              username: 'mcp-live-test-user',
              role: 'Admin',
            },
          },
        }),
      });
      const updateRoleJson = (await updateRoleRes.json()) as JsonRpcResponse;
      const updateRolePayload = JSON.parse(updateRoleJson.result.content[0].text) as McpResponsePayload;
      assert.equal(updateRolePayload.statusCode, 200);

      const resetPwRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 15,
          method: 'tools/call',
          params: {
            name: 'axiodb_reset_user_password',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              username: 'mcp-live-test-user',
              newPassword: 'newTemporaryPassword456!',
            },
          },
        }),
      });
      const resetPwJson = (await resetPwRes.json()) as JsonRpcResponse;
      const resetPwPayload = JSON.parse(resetPwJson.result.content[0].text) as McpResponsePayload;
      assert.equal(resetPwPayload.statusCode, 200);

      const deleteUserRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 16,
          method: 'tools/call',
          params: {
            name: 'axiodb_delete_user',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              username: 'mcp-live-test-user',
            },
          },
        }),
      });
      const deleteUserJson = (await deleteUserRes.json()) as JsonRpcResponse;
      const deleteUserPayload = JSON.parse(deleteUserJson.result.content[0].text) as McpResponsePayload;
      assert.equal(deleteUserPayload.statusCode, 200);

      // 13. Test instance info, collection info, collection exists
      const instRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 17,
          method: 'tools/call',
          params: {
            name: 'axiodb_get_instance_info',
            arguments: { sessionId: loginPayload.data?.sessionId },
          },
        }),
      });
      const instJson = (await instRes.json()) as JsonRpcResponse;
      assert.equal((JSON.parse(instJson.result.content[0].text) as McpResponsePayload).statusCode, 200);

      const colExistsRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 18,
          method: 'tools/call',
          params: {
            name: 'axiodb_collection_exists',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              dbName: 'InitDB',
              collectionName: 'non_existent_col',
            },
          },
        }),
      });
      const colExistsJson = (await colExistsRes.json()) as JsonRpcResponse;
      const colExistsPayload = JSON.parse(colExistsJson.result.content[0].text) as McpResponsePayload;
      assert.equal(colExistsPayload.statusCode, 200);
      assert.equal(colExistsPayload.data?.exists, false);

      const colInfoRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 19,
          method: 'tools/call',
          params: {
            name: 'axiodb_get_collection_info',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              databaseName: 'InitDB',
            },
          },
        }),
      });
      const colInfoJson = (await colInfoRes.json()) as JsonRpcResponse;
      assert.equal((JSON.parse(colInfoJson.result.content[0].text) as McpResponsePayload).statusCode, 200);

      // 14. Test permissions catalogue, custom role creation and deletion
      const permsRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 20,
          method: 'tools/call',
          params: {
            name: 'axiodb_list_permissions',
            arguments: { sessionId: loginPayload.data?.sessionId },
          },
        }),
      });
      const permsJson = (await permsRes.json()) as JsonRpcResponse;
      assert.equal((JSON.parse(permsJson.result.content[0].text) as McpResponsePayload).statusCode, 200);

      const createRoleRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 21,
          method: 'tools/call',
          params: {
            name: 'axiodb_create_role',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              roleName: 'LiveTestRole',
              permissions: ['db:view', 'collection:view'],
            },
          },
        }),
      });
      const createRoleJson = (await createRoleRes.json()) as JsonRpcResponse;
      assert.equal((JSON.parse(createRoleJson.result.content[0].text) as McpResponsePayload).statusCode, 201);

      const deleteRoleRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 22,
          method: 'tools/call',
          params: {
            name: 'axiodb_delete_role',
            arguments: {
              sessionId: loginPayload.data?.sessionId,
              roleName: 'LiveTestRole',
            },
          },
        }),
      });
      const deleteRoleJson = (await deleteRoleRes.json()) as JsonRpcResponse;
      assert.equal((JSON.parse(deleteRoleJson.result.content[0].text) as McpResponsePayload).statusCode, 200);
    });

    await this.test('Native HTTP MCP Server enforces CORS restrictions (localhost and 127.0.0.1 only)', async () => {
      // 1. Allowed origin localhost
      const localRes = await fetch('http://localhost:27020/mcp', {
        method: 'OPTIONS',
        headers: { Origin: 'http://localhost:3000' },
      });
      assert.equal(localRes.headers.get('access-control-allow-origin'), 'http://localhost:3000');

      // 2. Allowed origin 127.0.0.1
      const ipRes = await fetch('http://localhost:27020/mcp', {
        method: 'OPTIONS',
        headers: { Origin: 'http://127.0.0.1:8080' },
      });
      assert.equal(ipRes.headers.get('access-control-allow-origin'), 'http://127.0.0.1:8080');

      // 3. Disallowed origin
      const evilRes = await fetch('http://localhost:27020/mcp', {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil-site.com' },
      });
      assert.equal(evilRes.headers.get('access-control-allow-origin'), null);

      // 4. Disallowed origin on GET
      const getEvilRes = await fetch('http://localhost:27020/mcp', {
        method: 'GET',
        headers: { Origin: 'https://attacker.example.org' },
      });
      assert.equal(getEvilRes.headers.get('access-control-allow-origin'), null);
    });

    await this.test('Native HTTP MCP Server enforces body size limits (SEC-14)', async () => {
      // 1. Content-Length header exceeding limit rejects with 413 immediately
      const res = await new Promise<HttpRawResponse>((resolve, reject) => {
        const req = http.request({
          hostname: '127.0.0.1',
          port: 27020,
          path: '/mcp',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': String(20 * 1024 * 1024),
          },
        }, (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (c: Buffer) => chunks.push(c));
          response.on('end', () => {
            const body = JSON.parse(Buffer.concat(chunks).toString()) as HttpRawResponse['body'];
            resolve({ statusCode: response.statusCode, body });
          });
        });
        req.on('error', reject);
        req.end();
      });
      assert.equal(res.statusCode, 413);
      assert.ok(
        res.body.error.message.includes('Payload Too Large'),
        `Expected error message to include "Payload Too Large", got "${res.body.error.message}"`,
      );

      // 2. Normal ping request works under limit
      const normalRes = await fetch('http://localhost:27020/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1000, method: 'ping' }),
      });
      assert.equal(normalRes.status, 200);
    });

    await this.test('axiodb_change_own_password enforces length, types, rate limit, concurrency cap, reset, and session revocation', async () => {
      const callMcp = async (name: string, args: Record<string, unknown>, id = 2000): Promise<McpResponsePayload> => {
        const res = await fetch('http://localhost:27020/mcp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id,
            method: 'tools/call',
            params: { name, arguments: args },
          }),
        });
        const json = (await res.json()) as JsonRpcResponse;
        return JSON.parse(json.result.content[0].text) as McpResponsePayload;
      };

      let activePassword = 'newAdminPassword123!';
      let login1 = await callMcp('axiodb_login', { username: 'admin', password: activePassword }, 2001);
      if (login1.statusCode === 401) {
        activePassword = 'admin';
        login1 = await callMcp('axiodb_login', { username: 'admin', password: activePassword }, 2001);
      }
      assert.equal(login1.statusCode, 200);
      const login2 = await callMcp('axiodb_login', { username: 'admin', password: activePassword }, 2002);
      assert.equal(login2.statusCode, 200);
      let activeSession = login1.data?.sessionId;
      const otherSession = login2.data?.sessionId;

      try {
        // 1. Short password rejected
        const shortRes = await callMcp('axiodb_change_own_password', {
          sessionId: activeSession,
          oldPassword: activePassword,
          newPassword: '1',
        }, 2003);
        assert.equal(shortRes.statusCode, 400);

        // 2. Non-string oldPassword / newPassword rejected
        const nonStrOld = await callMcp('axiodb_change_own_password', {
          sessionId: activeSession,
          oldPassword: 12345,
          newPassword: 'ValidNewPassword1!',
        }, 2004);
        assert.equal(nonStrOld.statusCode, 400);

        const nonStrNew = await callMcp('axiodb_change_own_password', {
          sessionId: activeSession,
          oldPassword: activePassword,
          newPassword: null,
        }, 2005);
        assert.equal(nonStrNew.statusCode, 400);

        // 3. Concurrent burst of 10 wrong attempts checks at most 5 and rejects 5 with 429
        const burstResults = await Promise.all(
          Array.from({ length: 10 }, (_, i) =>
            callMcp('axiodb_change_own_password', {
              sessionId: activeSession,
              oldPassword: `wrong-burst-${i}`,
              newPassword: 'ValidNewPassword1!',
            }, 2100 + i),
          ),
        );
        assert.equal(burstResults.filter((r) => r.statusCode === 400).length, 5);
        assert.equal(burstResults.filter((r) => r.statusCode === 429).length, 5);

        // 4. Cooldown blocks even the correct oldPassword
        const blockedCorrect = await callMcp('axiodb_change_own_password', {
          sessionId: activeSession,
          oldPassword: activePassword,
          newPassword: 'ValidNewPassword1!',
        }, 2120);
        assert.equal(blockedCorrect.statusCode, 429);

        CoreDBMS.LoginRateLimiter.clearAll();

        // 5. 4 failures -> success revokes other session, returns fresh session, and resets counter
        for (let i = 0; i < 4; i++) {
          const failRes = await callMcp('axiodb_change_own_password', {
            sessionId: activeSession,
            oldPassword: `wrong-reset-${i}`,
            newPassword: 'ValidNewPassword1!',
          }, 2130 + i);
          assert.equal(failRes.statusCode, 400);
        }

        const okRes = await callMcp('axiodb_change_own_password', {
          sessionId: activeSession,
          oldPassword: activePassword,
          newPassword: 'newAdminPassword123!',
        }, 2140);
        assert.equal(okRes.statusCode, 200);
        assert.ok(okRes.data?.sessionId);
        assert.ok(okRes.data?.sessionId !== activeSession);
        activeSession = okRes.data?.sessionId;

        const revokedOther = await callMcp('axiodb_list_databases', { sessionId: otherSession }, 2141);
        assert.equal(revokedOther.statusCode, 401);

        const freshOk = await callMcp('axiodb_list_databases', { sessionId: activeSession }, 2142);
        assert.equal(freshOk.statusCode, 200);

        // Two fresh wrong attempts both return 400 (proves recordSuccess reset the counter)
        for (let i = 0; i < 2; i++) {
          const afterReset = await callMcp('axiodb_change_own_password', {
            sessionId: activeSession,
            oldPassword: `wrong-after-${i}`,
            newPassword: 'ValidNewPassword2!',
          }, 2150 + i);
          assert.equal(afterReset.statusCode, 400);
        }
      } finally {
        CoreDBMS.LoginRateLimiter.clearAll();
      }
    });

    await this.test('axiodb_change_own_password returns 401 and revokes other sessions if initiating session is revoked during password change', async () => {
      const raceSession = SessionStore.createSession('admin', 'Super Admin', false);
      const otherSession = SessionStore.createSession('admin', 'Super Admin', false);
      const changePromise = this.call('axiodb_change_own_password', {
        sessionId: raceSession.sid,
        oldPassword: 'newAdminPassword123!',
        newPassword: 'newAdminPassword123!',
      });
      // Revoke only the initiating session while changeOwnPassword is awaiting password verification/hashing
      SessionStore.revokeSession(raceSession.sid);
      const res = await changePromise;
      assert.equal(res.statusCode, 401);
      assert.equal(res.data?.sessionId, undefined);
      assert.equal(SessionStore.getSession(otherSession.sid), null, 'Other sessions must still be revoked');
    });
  }
}

export = McpFunctionalTests;
