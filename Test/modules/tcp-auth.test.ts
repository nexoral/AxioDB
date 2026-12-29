import * as net from 'net';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import { MessageFramer, MessageBuffer } from '../../lib/tcp/config/protocol';
import { TCP_COMMAND_PERMISSIONS } from '../../lib/tcp/config/permissions';
import { CommandHandler } from '../../lib/tcp/handler/CommandHandler';
import { RequestContext } from '../../lib/tcp/connection/RequestContext';
import type { ConnectionManager } from '../../lib/tcp/connection/ConnectionManager';
import type { AxioDB as AxioDBInstance } from '../../lib/Services/Indexation.operation';
import { CommandType } from '../../lib/tcp/types/command.types';
import DBHandler from '../../lib/tcp/handler/handlers/DB.handler';
import {
  claimImport,
  MAX_IMPORT_FILE_SIZE,
  releaseImport,
} from '../../lib/server/helper/databaseImport.helper';

interface TcpResponseMessage {
  id: string;
  statusCode: number;
  message?: string;
  error?: string;
  data?: unknown;
}

interface AuthResult {
  success: boolean;
  message?: string;
}

interface AuthServiceInstance {
  createUser(username: string, password: string, role: string, actor?: string): Promise<AuthResult>;
  changeOwnPassword(username: string, currentPassword: string, newPassword: string): Promise<AuthResult>;
  resetUserPassword(username: string, newPassword: string, actor?: string): Promise<AuthResult>;
}

interface PooledConnection {
  pendingCount: number;
  sendCommand(command: CommandType, params: Record<string, unknown>): Promise<unknown>;
}

interface AxioDBCloudClient {
  authenticatedUser?: { username?: string } | null;
  pool: PooledConnection[];
  isConnected: boolean;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  on(event: string, listener: (...args: unknown[]) => void): void;
  getInstanceInfo(): Promise<unknown>;
  pickConnection(): PooledConnection;
}

interface AxioDBModule {
  AxioDB: new (options: { TCP: boolean; RootName: string; CustomPath: string }) => unknown;
  AxioDBCloud: new (uri: string, options?: {
    username?: string;
    password?: string;
    maxPoolSize?: number;
    timeout?: number;
  }) => AxioDBCloudClient;
  CoreDBMS: {
    LoginRateLimiter: { clearAll(): void };
    AuthService: new () => AuthServiceInstance;
  };
}

interface IndexEntry {
  indexFieldName?: string;
}

interface UserEntry {
  username?: string;
}

interface RoleEntry {
  roleName?: string;
  name?: string;
}

interface QueryPayload {
  data?: {
    documents: Array<Record<string, unknown>>;
  };
}

interface AuthDataPayload {
  mustChangePassword?: boolean;
  username?: string;
  process?: unknown;
  memory?: unknown;
  services?: unknown;
  totalDatabases?: unknown;
  storageInfo?: unknown;
  data?: unknown;
}

const { AxioDB, CoreDBMS } = require('../../axiodb.js') as AxioDBModule;

const TCP_HOST = '127.0.0.1';
const TCP_PORT = 27019;

/**
 * A minimal raw TCP client, talking the exact same [length][JSON] protocol as
 * AxioDBCloud, but exposing the full TCPResponse (including statusCode) for
 * precise assertions instead of just resolve/reject like the real client.
 */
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

class TcpAuthTests extends TestRunner {
  private testDir: string;
  private dbInstance: unknown;

  constructor() {
    super('TCP (AxioDBCloud) Authentication Test Suite');
    this.testDir = './Test/TestTcpAuth';
    this.dbInstance = null;
  }

  async setUp(): Promise<void> {
    this.log('Setting up test environment...', 'info');

    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }

    // TCP:true defaults TCPAuth to true, triggering config DB seeding
    // and starting the TCP server with the auth/permission gate enabled.
    this.dbInstance = new AxioDB({ TCP: true, RootName: 'TcpAuthTestDB', CustomPath: this.testDir });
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

  /** Opens a fresh authenticated connection for a given user. */
  async authenticatedClient(username: string, password: string): Promise<RawTcpClient> {
    const client = new RawTcpClient();
    await client.connect();
    const response = await client.send(CommandType.AUTHENTICATE, { username, password });
    assert.equal(response.statusCode, 200, `Login should succeed for ${username}: ${response.message}`);
    return client;
  }

  async runTests(): Promise<void> {
    await this.describe('Unauthenticated access', async () => {
      await this.test('PING works without authentication', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const response = await client.send(CommandType.PING);
        assert.equal(response.statusCode, 200);
        client.close();
      });

      await this.test('CREATE_DB before AUTHENTICATE returns 401', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const response = await client.send(CommandType.CREATE_DB, { dbName: 'ShouldNotBeCreated' });
        assert.equal(response.statusCode, 401);
        client.close();
      });

      await this.test('QUERY_DOCUMENTS before AUTHENTICATE returns 401', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const response = await client.send(CommandType.QUERY_DOCUMENTS, { dbName: 'x', collectionName: 'y' });
        assert.equal(response.statusCode, 401);
        client.close();
      });
    });

    await this.describe('AUTHENTICATE', async () => {
      await this.test('Wrong password is rejected with 401', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const response = await client.send(CommandType.AUTHENTICATE, { username: 'admin', password: 'wrong-password' });
        assert.equal(response.statusCode, 401);
        client.close();
      });

      await this.test('Unknown username is rejected with 401', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const response = await client.send(CommandType.AUTHENTICATE, { username: 'nobody', password: 'whatever' });
        assert.equal(response.statusCode, 401);
        client.close();
      });

      await this.test('Correct default admin/admin credentials are rejected until the password is changed', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const response = await client.send(CommandType.AUTHENTICATE, { username: 'admin', password: 'admin' });
        assert.equal(response.statusCode, 403, 'A mustChangePassword account must not be able to authenticate over TCP');
        assert.equal((response.data as AuthDataPayload | undefined)?.mustChangePassword, true);
        client.close();
      });
    });

    await this.describe('Login rate limiting (per-IP cooldown)', async () => {
      await this.test('IP is locked out after enough failed attempts within the window', async () => {
        const client = new RawTcpClient();
        await client.connect();

        // 8 attempts leaves a safety margin over the 5-attempt threshold regardless
        // of how many failures earlier tests already accumulated for this IP - the
        // last attempt is guaranteed to land after lockout kicks in.
        let lastResponse: TcpResponseMessage | undefined;
        for (let i = 0; i < 8; i++) {
          lastResponse = await client.send(CommandType.AUTHENTICATE, { username: 'admin', password: `wrong-${i}` });
        }
        assert.equal(lastResponse?.statusCode, 429);

        // Even correct credentials are blocked while the cooldown is active.
        const blockedEvenWithGoodCreds = await client.send(CommandType.AUTHENTICATE, { username: 'admin', password: 'admin' });
        assert.equal(blockedEvenWithGoodCreds.statusCode, 429);

        client.close();
      });

      await this.test('Cooldown does not block PING or other unauthenticated-exempt commands', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const response = await client.send(CommandType.PING);
        assert.equal(response.statusCode, 200);
        client.close();
      });
    });

    // Reset the shared rate limiter directly so the lockout triggered above doesn't
    // block the legitimate logins that follow (all these tests share one loopback IP).
    CoreDBMS.LoginRateLimiter.clearAll();

    let adminClient!: RawTcpClient;
    let viewClient!: RawTcpClient;
    const authService = new CoreDBMS.AuthService();

    await this.describe('User bootstrap (stand-in for GUI user management + forced password change)', async () => {
      await this.test('Super Admin can create Admin-role and View-role TCP users via the shared config DB', async () => {
        const superUser = await authService.createUser('tcpsuperadmin', 'TcpSuperTemp1', 'Super Admin', 'admin');
        assert.equal(superUser.success, true);

        const adminUser = await authService.createUser('tcpadmin', 'TcpAdminTemp1', 'Admin');
        assert.equal(adminUser.success, true);

        const viewUser = await authService.createUser('tcpview', 'TcpViewTemp1', 'View');
        assert.equal(viewUser.success, true);
      });

      await this.test('New TCP users cannot authenticate until their forced password change completes', async () => {
        const client = new RawTcpClient();
        await client.connect();
        const response = await client.send(CommandType.AUTHENTICATE, { username: 'tcpadmin', password: 'TcpAdminTemp1' });
        assert.equal(response.statusCode, 403);
        client.close();
      });

      await this.test('Completing the forced password change (as the GUI would) unblocks TCP login', async () => {
        // No TCP change-password command exists yet - this stands in for the GUI's
        // PATCH /auth/change-password, which is the only place a password can change today.
        const superChange = await authService.changeOwnPassword('tcpsuperadmin', 'TcpSuperTemp1', 'TcpSuperPass1');
        assert.equal(superChange.success, true);

        const adminChange = await authService.changeOwnPassword('tcpadmin', 'TcpAdminTemp1', 'TcpAdminPass1');
        assert.equal(adminChange.success, true);

        const viewChange = await authService.changeOwnPassword('tcpview', 'TcpViewTemp1', 'TcpViewPass1');
        assert.equal(viewChange.success, true);

        adminClient = await this.authenticatedClient('tcpadmin', 'TcpAdminPass1');
      });
    });

    await this.describe('Reserved "config" database guard', async () => {
      await this.test('Authenticated Admin cannot query the reserved config database', async () => {
        const response = await adminClient.send(CommandType.QUERY_DOCUMENTS, { dbName: 'config', collectionName: 'users' });
        assert.equal(response.statusCode, 403);
      });
    });

    await this.describe('RBAC - role-based permission enforcement', async () => {
      await this.test('Admin-role user can perform full CRUD', async () => {
        const createDb = await adminClient.send(CommandType.CREATE_DB, { dbName: 'RbacDB' });
        assert.equal(createDb.statusCode, 200);

        const createCollection = await adminClient.send(CommandType.CREATE_COLLECTION, { dbName: 'RbacDB', collectionName: 'People' });
        assert.equal(createCollection.statusCode, 200);

        const insert = await adminClient.send(CommandType.INSERT_DOCUMENT, {
          dbName: 'RbacDB',
          collectionName: 'People',
          data: { name: 'Alice', age: 30 },
        });
        assert.equal(insert.statusCode, 201);

        const query = await adminClient.send(CommandType.QUERY_DOCUMENTS, { dbName: 'RbacDB', collectionName: 'People', query: {} });
        assert.equal(query.statusCode, 200);
        assert.equal((query.data as QueryPayload | undefined)?.data?.documents.length, 1);
      });

      await this.test('View-role user can list databases but cannot create one', async () => {
        viewClient = await this.authenticatedClient('tcpview', 'TcpViewPass1');

        const dbExists = await viewClient.send(CommandType.DB_EXISTS, { dbName: 'RbacDB' });
        assert.equal(dbExists.statusCode, 200);

        const createDb = await viewClient.send(CommandType.CREATE_DB, { dbName: 'ShouldBeForbidden' });
        assert.equal(createDb.statusCode, 403);
      });

      await this.test('View-role user cannot delete a database', async () => {
        const response = await viewClient.send(CommandType.DELETE_DB, { dbName: 'RbacDB' });
        assert.equal(response.statusCode, 403);
      });
    });

    await this.describe('Index management parity (view/create/delete)', async () => {
      await this.test('Admin can create, list, and drop an index', async () => {
        const create = await adminClient.send(CommandType.CREATE_INDEX, {
          dbName: 'RbacDB',
          collectionName: 'People',
          fieldNames: ['name'],
        });
        assert.equal(create.statusCode, 200);

        const listAfterCreate = await adminClient.send(CommandType.LIST_INDEXES, { dbName: 'RbacDB', collectionName: 'People' });
        assert.equal(listAfterCreate.statusCode, 200);
        assert.ok(Array.isArray(listAfterCreate.data), 'Expected index list after create to be an array');
        const createdIndexes = listAfterCreate.data as IndexEntry[];
        assert.ok(createdIndexes.some((entry) => entry.indexFieldName === 'name'), 'Index list should include the new index');

        const drop = await adminClient.send(CommandType.DROP_INDEX, { dbName: 'RbacDB', collectionName: 'People', indexName: 'name' });
        assert.equal(drop.statusCode, 200);

        const listAfterDrop = await adminClient.send(CommandType.LIST_INDEXES, { dbName: 'RbacDB', collectionName: 'People' });
        assert.equal(listAfterDrop.statusCode, 200);
        assert.ok(Array.isArray(listAfterDrop.data), 'Expected index list after drop to be an array');
        const remainingIndexes = listAfterDrop.data as IndexEntry[];
        assert.ok(!remainingIndexes.some((entry) => entry.indexFieldName === 'name'), 'Index should be gone after drop');
      });

      await this.test('View-role user can list indexes but cannot create or drop one', async () => {
        const list = await viewClient.send(CommandType.LIST_INDEXES, { dbName: 'RbacDB', collectionName: 'People' });
        assert.equal(list.statusCode, 200);

        const create = await viewClient.send(CommandType.CREATE_INDEX, { dbName: 'RbacDB', collectionName: 'People', fieldNames: ['age'] });
        assert.equal(create.statusCode, 403);

        const drop = await viewClient.send(CommandType.DROP_INDEX, { dbName: 'RbacDB', collectionName: 'People', indexName: 'age' });
        assert.equal(drop.statusCode, 403);
      });
    });

    await this.describe('Session revocation bridge (GUI-side mutation revokes an open TCP connection)', async () => {
      await this.test('Resetting a TCP user password via AuthService immediately invalidates their open TCP connection', async () => {
        const response = await viewClient.send(CommandType.DB_EXISTS, { dbName: 'RbacDB' });
        assert.equal(response.statusCode, 200, 'Sanity check: connection is authenticated before revocation');

        // Simulates a Super Admin resetting this user's password from the GUI while
        // the user still has this TCP connection open.
        const resetResult = await authService.resetUserPassword('tcpview', 'TcpViewReset1');
        assert.equal(resetResult.success, true);

        const afterRevocation = await viewClient.send(CommandType.DB_EXISTS, { dbName: 'RbacDB' });
        assert.equal(afterRevocation.statusCode, 401, 'Connection must be forced to re-authenticate after a password reset');

        viewClient.close();
        adminClient.close();
      });
    });

    await this.describe('AxioDBCloud client - constructor credentials', async () => {
      await this.test('connect() auto-authenticates when credentials are supplied', async () => {
        const { AxioDBCloud } = require('../../axiodb.js') as AxioDBModule;
        const client = new AxioDBCloud(`axiodb://${TCP_HOST}:${TCP_PORT}`, {
          username: 'tcpadmin',
          password: 'TcpAdminPass1',
        });

        await client.connect();
        assert.exists(client.authenticatedUser, 'authenticatedUser should be populated after connect()');
        assert.equal(client.authenticatedUser?.username, 'tcpadmin');

        await client.disconnect();
      });

      await this.test('Bad credentials reject connect() without triggering background reconnects', async () => {
        const { AxioDBCloud } = require('../../axiodb.js') as AxioDBModule;
        const client = new AxioDBCloud(`axiodb://${TCP_HOST}:${TCP_PORT}`, {
          username: 'tcpadmin',
          password: 'wrong-password',
        });

        let reconnecting = false;
        client.on('reconnecting', () => {
          reconnecting = true;
        });

        await assert.throws(() => client.connect());

        // Give any errant background reconnect attempt a moment to fire before asserting it didn't.
        await new Promise<void>((resolve) => setTimeout(resolve, 300));
        assert.equal(reconnecting, false, 'Bad credentials must not trigger automatic reconnect attempts');
      });
    });

    await this.describe('AxioDBCloud client - connection pooling (maxPoolSize)', async () => {
      await this.test('connect() opens a default pool of 10 connections', async () => {
        const { AxioDBCloud } = require('../../axiodb.js') as AxioDBModule;
        const client = new AxioDBCloud(`axiodb://${TCP_HOST}:${TCP_PORT}`, {
          username: 'tcpadmin',
          password: 'TcpAdminPass1',
        });

        await client.connect();
        assert.equal(client.pool.length, 10, 'Default maxPoolSize should open 10 connections');
        assert.ok(client.isConnected, 'Client should report connected once the pool is up');

        await client.disconnect();
      });

      await this.test('connect() respects a custom maxPoolSize', async () => {
        const { AxioDBCloud } = require('../../axiodb.js') as AxioDBModule;
        const client = new AxioDBCloud(`axiodb://${TCP_HOST}:${TCP_PORT}`, {
          username: 'tcpadmin',
          password: 'TcpAdminPass1',
          maxPoolSize: 3,
        });

        await client.connect();
        assert.equal(client.pool.length, 3, 'Custom maxPoolSize should be respected');

        await client.disconnect();
      });

      await this.test('commands still succeed when routed across a pooled connection', async () => {
        const { AxioDBCloud } = require('../../axiodb.js') as AxioDBModule;
        const client = new AxioDBCloud(`axiodb://${TCP_HOST}:${TCP_PORT}`, {
          username: 'tcpadmin',
          password: 'TcpAdminPass1',
          maxPoolSize: 4,
        });

        await client.connect();

        // Enough concurrent commands to guarantee more than one pool member handles a request.
        const results = await Promise.all(
          Array.from({ length: 8 }, () => client.getInstanceInfo()),
        );
        for (const result of results) {
          assert.exists(result, 'Each pooled request should resolve with instance info');
        }

        await client.disconnect();
      });

      await this.test('sendCommand() routes to the least-busy connection, not round-robin', async () => {
        const { AxioDBCloud } = require('../../axiodb.js') as AxioDBModule;
        const client = new AxioDBCloud(`axiodb://${TCP_HOST}:${TCP_PORT}`, {
          username: 'tcpadmin',
          password: 'TcpAdminPass1',
          maxPoolSize: 3,
        });

        await client.connect();

        const busyConnection = client.pool[0];
        // sendCommand() registers the pending request synchronously (before any network
        // I/O), so firing several here without awaiting leaves pendingCount reflecting
        // all of them even though none has resolved yet - simulating one pool member
        // stuck on slow work while the others sit idle.
        const busyRequests: Promise<unknown>[] = [];
        for (let i = 0; i < 5; i += 1) {
          busyRequests.push(busyConnection.sendCommand(CommandType.GET_INSTANCE_INFO, {}));
        }

        assert.equal(busyConnection.pendingCount, 5, 'Directly-issued commands should be pending on pool member 0');

        const picked = client.pickConnection();
        assert.ok(picked !== busyConnection, 'Least-busy routing must avoid the connection with in-flight requests');
        assert.equal(picked.pendingCount, 0, 'Picked connection should be an idle pool member');

        await Promise.all(busyRequests);
        await client.disconnect();
      });
    });

    await this.describe('AxioDBCloud client - error handling regression', async () => {
      await this.test('connect() to an unreachable port rejects cleanly without crashing the process', async () => {
        const { AxioDBCloud } = require('../../axiodb.js') as AxioDBModule;
        // Deliberately does NOT attach client.on('error', ...) - this is exactly the
        // scenario that used to crash the whole process via Node's "throw on unhandled
        // EventEmitter 'error' event" behavior, even with a .catch() on connect().
        const client = new AxioDBCloud(`axiodb://${TCP_HOST}:59999`, { timeout: 2000 });

        await assert.throws(() => client.connect());
        // Reaching this line at all proves the process survived the socket error.
      });
    });

    await this.describe('TCP User Management & Telemetry commands', async () => {
      await this.test('GET_SYSTEM_INFO returns system telemetry over TCP', async () => {
        const client = await this.authenticatedClient('tcpadmin', 'TcpAdminPass1');
        const res = await client.send(CommandType.GET_SYSTEM_INFO);
        assert.equal(res.statusCode, 200);
        const data = res.data as AuthDataPayload | undefined;
        assert.exists(data?.process);
        assert.exists(data?.memory);
        assert.exists(data?.services);
        client.close();
      });

      await this.test('GET_DASHBOARD_STATS returns dashboard statistics over TCP', async () => {
        const client = await this.authenticatedClient('tcpadmin', 'TcpAdminPass1');
        const res = await client.send(CommandType.GET_DASHBOARD_STATS);
        assert.equal(res.statusCode, 200);
        const data = res.data as AuthDataPayload | undefined;
        assert.exists(data?.totalDatabases);
        assert.exists(data?.storageInfo);
        client.close();
      });

      await this.test('LIST_USERS requires USER_VIEW permission (rejected for Admin, allowed for Super Admin)', async () => {
        const adminCl = await this.authenticatedClient('tcpadmin', 'TcpAdminPass1');
        const rejectedRes = await adminCl.send(CommandType.LIST_USERS);
        assert.equal(rejectedRes.statusCode, 403, 'Admin without USER_VIEW must be rejected with 403');
        adminCl.close();

        const superCl = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');
        const res = await superCl.send(CommandType.LIST_USERS);
        assert.equal(res.statusCode, 200);
        assert.ok(Array.isArray(res.data));
        const users = (res.data ?? []) as UserEntry[];
        assert.ok(users.some((u) => u.username === 'tcpsuperadmin'));
        superCl.close();
      });

      await this.test('CREATE_USER, UPDATE_USER_ROLE, CHANGE_PASSWORD, RESET_USER_PASSWORD and DELETE_USER lifecycle', async () => {
        const client = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');

        const createRes = await client.send(CommandType.CREATE_USER, {
          username: 'tcp_test_user',
          password: 'Password123!',
          role: 'View',
        });
        assert.equal(createRes.statusCode, 201);
        assert.equal((createRes.data as AuthDataPayload | undefined)?.username, 'tcp_test_user');

        // 2. Update role
        const updateRoleRes = await client.send(CommandType.UPDATE_USER_ROLE, {
          username: 'tcp_test_user',
          role: 'Admin',
        });
        assert.equal(updateRoleRes.statusCode, 200);

        // 3. Cross-user CHANGE_PASSWORD from an authenticated connection is rejected
        const crossUserRes = await client.send(CommandType.CHANGE_PASSWORD, {
          username: 'tcp_test_user',
          currentPassword: 'Password123!',
          newPassword: 'ChangedPassword123!',
        });
        assert.equal(crossUserRes.statusCode, 403);

        // Forced first-login password change succeeds on an unauthenticated connection
        const recoveryClient = new RawTcpClient();
        await recoveryClient.connect();
        const changePwdRes = await recoveryClient.send(CommandType.CHANGE_PASSWORD, {
          username: 'tcp_test_user',
          currentPassword: 'Password123!',
          newPassword: 'ChangedPassword123!',
        });
        assert.equal(changePwdRes.statusCode, 200);
        recoveryClient.close();

        // 4. Reset password
        const resetRes = await client.send(CommandType.RESET_USER_PASSWORD, {
          username: 'tcp_test_user',
          newPassword: 'NewPassword123!',
        });
        assert.equal(resetRes.statusCode, 200);

        // 5. Delete user
        const deleteRes = await client.send(CommandType.DELETE_USER, {
          username: 'tcp_test_user',
        });
        assert.equal(deleteRes.statusCode, 200);

        client.close();
      });

      await this.test('CHANGE_PASSWORD rate-limits by bare IP, resets on success, and revokes existing TCP connections', async () => {
        const superClient = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');
        try {
          const createRes = await superClient.send(CommandType.CREATE_USER, {
            username: 'tcp_cp_user',
            password: 'TempPassword1!',
            role: 'View',
          });
          assert.equal(createRes.statusCode, 201);

          // 1. Rate-limit applies across fresh TCP connections (keyed by bare remoteIp, not remoteAddress:port)
          let lastRes: TcpResponseMessage | undefined;
          for (let i = 0; i < 8; i++) {
            const c = new RawTcpClient();
            await c.connect();
            lastRes = await c.send(CommandType.CHANGE_PASSWORD, {
              username: 'tcp_cp_user',
              currentPassword: `wrong-${i}`,
              newPassword: 'NewPassword1!',
            });
            c.close();
          }
          assert.equal(lastRes?.statusCode, 429);

          // Cooldown blocks even the correct current password
          const blockedClient = new RawTcpClient();
          await blockedClient.connect();
          const blockedRes = await blockedClient.send(CommandType.CHANGE_PASSWORD, {
            username: 'tcp_cp_user',
            currentPassword: 'TempPassword1!',
            newPassword: 'NewPassword1!',
          });
          assert.equal(blockedRes.statusCode, 429);
          blockedClient.close();

          CoreDBMS.LoginRateLimiter.clearAll();

          // 2. Complete forced change, log in, then verify 4 failures -> success resets counter
          const initChange = await authService.changeOwnPassword('tcp_cp_user', 'TempPassword1!', 'CpPassword1!');
          assert.equal(initChange.success, true);

          const otherClient = await this.authenticatedClient('tcp_cp_user', 'CpPassword1!');
          const userClient = await this.authenticatedClient('tcp_cp_user', 'CpPassword1!');

          for (let i = 0; i < 4; i++) {
            const failRes = await userClient.send(CommandType.CHANGE_PASSWORD, {
              currentPassword: `wrong-reset-${i}`,
              newPassword: 'CpPassword2!',
            });
            assert.equal(failRes.statusCode, 400);
          }

          const okRes = await userClient.send(CommandType.CHANGE_PASSWORD, {
            currentPassword: 'CpPassword1!',
            newPassword: 'CpPassword2!',
          });
          assert.equal(okRes.statusCode, 200);

          // 3. Existing authenticated TCP connections are revoked after password change
          const revokedRes = await otherClient.send(CommandType.DB_EXISTS, { dbName: 'RbacDB' });
          assert.equal(revokedRes.statusCode, 401);
          otherClient.close();
          userClient.close();

          // 4. Two fresh wrong attempts both return 400 (proves recordSuccess reset the counter)
          const reAuthClient = await this.authenticatedClient('tcp_cp_user', 'CpPassword2!');
          for (let i = 0; i < 2; i++) {
            const afterResetRes = await reAuthClient.send(CommandType.CHANGE_PASSWORD, {
              currentPassword: `wrong-after-${i}`,
              newPassword: 'CpPassword3!',
            });
            assert.equal(afterResetRes.statusCode, 400);
          }
          reAuthClient.close();
        } finally {
          CoreDBMS.LoginRateLimiter.clearAll();
          await superClient.send(CommandType.DELETE_USER, { username: 'tcp_cp_user' });
          superClient.close();
        }
      });

      await this.test('Concurrent CHANGE_PASSWORD guesses cannot exceed the rate-limit threshold', async () => {
        const superClient = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');
        try {
          const createRes = await superClient.send(CommandType.CREATE_USER, {
            username: 'tcp_cp_burst',
            password: 'BurstPassword1!',
            role: 'View',
          });
          assert.equal(createRes.statusCode, 201);

          const burstClient = new RawTcpClient();
          await burstClient.connect();
          const responses = await Promise.all(
            Array.from({ length: 10 }, (_, i) =>
              burstClient.send(CommandType.CHANGE_PASSWORD, {
                username: 'tcp_cp_burst',
                currentPassword: `wrong-burst-${i}`,
                newPassword: 'NewBurstPassword1!',
              }),
            ),
          );
          burstClient.close();

          const checkedCount = responses.filter((r) => r.statusCode === 400).length;
          const rateLimitedCount = responses.filter((r) => r.statusCode === 429).length;
          assert.equal(checkedCount, 5, 'At most 5 concurrent guesses should be verified');
          assert.equal(rateLimitedCount, 5, 'Remaining concurrent guesses should be rejected with 429');
        } finally {
          CoreDBMS.LoginRateLimiter.clearAll();
          await superClient.send(CommandType.DELETE_USER, { username: 'tcp_cp_burst' });
          superClient.close();
        }
      });

      await this.test('LIST_PERMISSIONS, CREATE_ROLE, LIST_ROLES and DELETE_ROLE lifecycle', async () => {
        const client = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');

        const permsRes = await client.send(CommandType.LIST_PERMISSIONS);
        assert.equal(permsRes.statusCode, 200);
        assert.ok(Array.isArray(permsRes.data));

        const createRoleRes = await client.send(CommandType.CREATE_ROLE, {
          roleName: 'tcp_custom_role',
          permissions: ['db:view', 'document:view'],
        });
        assert.equal(createRoleRes.statusCode, 201);

        const listRolesRes = await client.send(CommandType.LIST_ROLES);
        assert.equal(listRolesRes.statusCode, 200);
        const roles = (listRolesRes.data ?? []) as RoleEntry[];
        assert.ok(roles.some((r) => r.roleName === 'tcp_custom_role' || r.name === 'tcp_custom_role'));

        const deleteRoleRes = await client.send(CommandType.DELETE_ROLE, {
          roleName: 'tcp_custom_role',
        });
        assert.equal(deleteRoleRes.statusCode, 200);

        client.close();
      });

      await this.test('FIND_BY_IDS requires DOCUMENT_VIEW permission (403 without permission, 200 with permission)', async () => {
        const superClient = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');

        const createRoleRes = await superClient.send(CommandType.CREATE_ROLE, {
          roleName: 'tcp_metrics_only',
          permissions: ['dashboard:view'],
        });
        assert.equal(createRoleRes.statusCode, 201);

        const createUserRes = await superClient.send(CommandType.CREATE_USER, {
          username: 'tcp_metrics_user',
          password: 'MetricsTempPassword1!',
          role: 'tcp_metrics_only',
        });
        assert.equal(createUserRes.statusCode, 201);

        const changeRes = await authService.changeOwnPassword(
          'tcp_metrics_user',
          'MetricsTempPassword1!',
          'MetricsPassword1!',
        );
        assert.equal(changeRes.success, true);

        const metricsClient = await this.authenticatedClient('tcp_metrics_user', 'MetricsPassword1!');
        const deniedRes = await metricsClient.send(CommandType.FIND_BY_IDS, {
          dbName: 'RbacDB',
          collectionName: 'People',
          ids: ['nonexistent-doc-id'],
        });
        assert.equal(deniedRes.statusCode, 403);
        metricsClient.close();

        const allowedRes = await superClient.send(CommandType.FIND_BY_IDS, {
          dbName: 'RbacDB',
          collectionName: 'People',
          ids: ['nonexistent-doc-id'],
        });
        assert.equal(allowedRes.statusCode, 200);

        await superClient.send(CommandType.DELETE_USER, { username: 'tcp_metrics_user' });
        await superClient.send(CommandType.DELETE_ROLE, { roleName: 'tcp_metrics_only' });
        superClient.close();
      });

      await this.test('CommandHandler fails closed with 403 when a command has no permission mapping', async () => {
        const mockConnectionManager = {
          getAuthUser: () => ({ username: 'tcpsuperadmin', role: 'Super Admin' }),
        } as unknown as ConnectionManager;
        const handler = new CommandHandler(this.dbInstance as AxioDBInstance, mockConnectionManager, true);
        const context = new RequestContext(
          {
            id: crypto.randomUUID(),
            command: CommandType.FIND_BY_IDS,
            params: { dbName: 'RbacDB', collectionName: 'People', ids: ['nonexistent-doc-id'] },
          },
          { remoteAddress: TCP_HOST, remotePort: TCP_PORT } as net.Socket,
          'conn_fail_closed_test',
        );

        const originalPermission = TCP_COMMAND_PERMISSIONS[CommandType.FIND_BY_IDS];
        delete TCP_COMMAND_PERMISSIONS[CommandType.FIND_BY_IDS];
        try {
          const response = await handler.handleRequest(context);
          assert.equal(response.statusCode, 403);
        } finally {
          TCP_COMMAND_PERMISSIONS[CommandType.FIND_BY_IDS] = originalPermission;
        }
      });

      await this.test('EXPORT_DATABASE and IMPORT_DATABASE RBAC enforcement', async () => {
        const superClient = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');
        await superClient.send(CommandType.CREATE_DB, { dbName: 'TcpAuthExportDB' });

        // Unblock tcpview whose password was reset in earlier test
        await authService.changeOwnPassword('tcpview', 'TcpViewReset1', 'TcpViewPass2');
        const nextViewClient = await this.authenticatedClient('tcpview', 'TcpViewPass2');

        // View-only user cannot export
        const viewExportRes = await nextViewClient.send(CommandType.EXPORT_DATABASE, { dbName: 'TcpAuthExportDB', chunkIndex: 0 });
        assert.equal(viewExportRes.statusCode, 403);
        nextViewClient.close();

        // Superadmin can export
        const exportRes = await superClient.send(CommandType.EXPORT_DATABASE, { dbName: 'TcpAuthExportDB', chunkIndex: 0 });
        assert.equal(exportRes.statusCode, 200);
        const exportPayload = exportRes.data as AuthDataPayload | undefined;
        assert.exists(exportPayload?.data);

        // Superadmin can import
        await superClient.send(CommandType.DELETE_DB, { dbName: 'TcpAuthExportDB' });
        const importRes = await superClient.send(CommandType.IMPORT_DATABASE, {
          chunkIndex: 0,
          totalChunks: 1,
          data: exportPayload?.data,
          transferId: 'auth-test-import',
        });
        assert.equal(importRes.statusCode, 200);

        await superClient.send(CommandType.DELETE_DB, { dbName: 'TcpAuthExportDB' });
        superClient.close();
      });

      await this.test('IMPORT_DATABASE isolates transferId per connection and rejects out-of-order chunks', async () => {
        const clientA = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');
        const clientB = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');

        const startRes = await clientA.send(CommandType.IMPORT_DATABASE, {
          chunkIndex: 0,
          totalChunks: 2,
          data: Buffer.from('chunk-0').toString('base64'),
          transferId: 'shared-transfer-id',
        });
        assert.equal(startRes.statusCode, 200);

        const hijackRes = await clientB.send(CommandType.IMPORT_DATABASE, {
          chunkIndex: 1,
          totalChunks: 2,
          data: Buffer.from('evil-chunk').toString('base64'),
          transferId: 'shared-transfer-id',
        });
        assert.equal(hijackRes.statusCode, 400);

        const badOrderRes = await clientA.send(CommandType.IMPORT_DATABASE, {
          chunkIndex: 0,
          totalChunks: 3,
          data: Buffer.from('restart').toString('base64'),
          transferId: 'order-transfer-id',
        });
        assert.equal(badOrderRes.statusCode, 200);

        const skipChunkRes = await clientA.send(CommandType.IMPORT_DATABASE, {
          chunkIndex: 2,
          totalChunks: 3,
          data: Buffer.from('skip').toString('base64'),
          transferId: 'order-transfer-id',
        });
        assert.equal(skipChunkRes.statusCode, 400);

        clientA.close();
        clientB.close();
      });

      await this.test('IMPORT_DATABASE enforces 200 MB cap (413) and concurrent import lock (409)', async () => {
        assert.equal(MAX_IMPORT_FILE_SIZE, 200 * 1024 * 1024);

        const superClient = await this.authenticatedClient('tcpsuperadmin', 'TcpSuperPass1');

        await superClient.send(CommandType.CREATE_DB, { dbName: 'TcpConflictDB' });
        const exportRes = await superClient.send(CommandType.EXPORT_DATABASE, { dbName: 'TcpConflictDB', chunkIndex: 0 });
        assert.equal(exportRes.statusCode, 200);
        const exportBase64 = (exportRes.data as AuthDataPayload).data as string;
        await superClient.send(CommandType.DELETE_DB, { dbName: 'TcpConflictDB' });
        superClient.close();

        const dbHandler = new DBHandler(this.dbInstance as AxioDBInstance);

        const beforeDirs = new Set(
          fs.readdirSync(os.tmpdir()).filter((entry) => entry.startsWith('axiodb-tcp-import-')),
        );
        const chunk600 = Buffer.alloc(600, 'X').toString('base64');
        try {
          const c0 = await dbHandler.handleImportDatabase(
            'req-1',
            { chunkIndex: 0, totalChunks: 2, data: chunk600, transferId: 'oversize-tcp' },
            'conn-limit-test',
            'tcpsuperadmin',
            1024,
          );
          assert.equal(c0.statusCode, 200);

          const c1 = await dbHandler.handleImportDatabase(
            'req-2',
            { chunkIndex: 1, totalChunks: 2, data: chunk600, transferId: 'oversize-tcp' },
            'conn-limit-test',
            'tcpsuperadmin',
            1024,
          );
          assert.equal(c1.statusCode, 413);

          const afterDirs = fs.readdirSync(os.tmpdir()).filter((entry) => entry.startsWith('axiodb-tcp-import-'));
          const leakedDirs = afterDirs.filter((entry) => !beforeDirs.has(entry));
          assert.equal(leakedDirs.length, 0, `Expected no leaked TCP temp dirs, found: ${leakedDirs.join(', ')}`);

          claimImport('TcpConflictDB', 'other-user');
          try {
            const conflictRes = await dbHandler.handleImportDatabase(
              'req-3',
              { chunkIndex: 0, totalChunks: 1, data: exportBase64, transferId: 'conflict-tcp' },
              'conn-conflict-test',
              'tcpsuperadmin',
            );
            assert.equal(conflictRes.statusCode, 409);
          } finally {
            releaseImport('TcpConflictDB');
          }

          const startTypeTest = await dbHandler.handleImportDatabase(
            'req-type-0',
            { chunkIndex: 0, totalChunks: 2, data: chunk600, transferId: 'type-test' },
            'conn-type-test',
            'tcpsuperadmin',
          );
          assert.equal(startTypeTest.statusCode, 200);

          const wrongTypeRes = await dbHandler.handleImportDatabase(
            'req-type-bad',
            { chunkIndex: '1' as unknown as number, totalChunks: 2, data: chunk600, transferId: 'type-test' },
            'conn-type-test',
            'tcpsuperadmin',
          );
          assert.equal(wrongTypeRes.statusCode, 400);

          const wrongTotalRes = await dbHandler.handleImportDatabase(
            'req-total-bad',
            { chunkIndex: 1, totalChunks: '2' as unknown as number, data: chunk600, transferId: 'type-test' },
            'conn-type-test',
            'tcpsuperadmin',
          );
          assert.equal(wrongTotalRes.statusCode, 400);

          const dupStart = await dbHandler.handleImportDatabase(
            'req-dup-0',
            { chunkIndex: 0, totalChunks: 3, data: chunk600, transferId: 'dup-test' },
            'conn-dup-test',
            'tcpsuperadmin',
          );
          assert.equal(dupStart.statusCode, 200);

          const [dupA, dupB] = await Promise.all([
            dbHandler.handleImportDatabase(
              'req-dup-1a',
              { chunkIndex: 1, totalChunks: 3, data: chunk600, transferId: 'dup-test' },
              'conn-dup-test',
              'tcpsuperadmin',
            ),
            dbHandler.handleImportDatabase(
              'req-dup-1b',
              { chunkIndex: 1, totalChunks: 3, data: chunk600, transferId: 'dup-test' },
              'conn-dup-test',
              'tcpsuperadmin',
            ),
          ]);
          const dupStatuses = [dupA.statusCode, dupB.statusCode].sort();
          assert.equal(dupStatuses[0], 200);
          assert.equal(dupStatuses[1], 400);
        } finally {
          dbHandler.cleanupConnection('conn-limit-test');
          dbHandler.cleanupConnection('conn-conflict-test');
          dbHandler.cleanupConnection('conn-type-test');
          dbHandler.cleanupConnection('conn-dup-test');
        }
      });
    });
  }
}

export = TcpAuthTests;
