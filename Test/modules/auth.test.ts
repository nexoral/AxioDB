import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { Readable } from 'stream';
import TestRunner = require('../helpers/TestRunner');
import { assert } from '../helpers/assertions';
import { General } from '../../lib/config/Keys/Keys.js';

interface AuthServiceResult {
  success: boolean;
  message?: string;
}

interface AuthServiceInstance {
  createUser(username: string, password: string, role: string, actor?: string): Promise<AuthServiceResult>;
  resetUserPassword(username: string, newPassword: string, actor?: string): Promise<AuthServiceResult>;
  createRole(roleName: string, permissions: string[], actor?: string): Promise<AuthServiceResult>;
}

interface AxioDBModule {
  AxioDB: new (options: { HTTP: boolean; RootName: string; CustomPath: string }) => unknown;
  CoreDBMS: {
    LoginRateLimiter: { clearAll(): void };
    AuthService: new () => AuthServiceInstance;
  };
}

interface MockHttpRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  socket: { remoteAddress: string };
}

interface MockHttpResponse {
  writableEnded: boolean;
  setHeader: () => void;
  writeHead: () => void;
  end: () => void;
}

interface HttpRouterLike {
  get(routePath: string, handler: (req: { ip?: string }, reply: { status(code: number): { send(body: unknown): void } }) => Promise<void>): void;
}

interface HttpServerHelperLike {
  handleRequest(req: MockHttpRequest, res: MockHttpResponse): Promise<void>;
}

interface SessionRecordLike {
  sid: string;
  expiresAt: number;
}

interface SessionStoreLike {
  getInstance?: () => SessionStoreLike;
  createSession(username: string, role: string, mustChangePassword: boolean): SessionRecordLike;
  getSession(sid: string): SessionRecordLike | null;
}

interface TarHelperStatic {
  encodeHeader(entry: { name: string; size: number; type: 'File' | 'Directory' }): Buffer;
}

interface ZipUnzipModule {
  tarGzFolder(sourceFolder: string, outPath: string): Promise<string>;
  unzipFile(zipFilePath: string, destFolder: string, limits?: { ratioSampleBytes?: number }): Promise<string>;
  UnsafeArchiveError: new (message: string) => Error;
}

interface MultipartHelperStatic {
  MAX_FILE_SIZE: number;
  parseFile(
    req: Readable,
    boundary: string,
    maxFileSize?: number,
  ): Promise<{ filename: string; file: Readable & { truncated?: boolean } } | null>;
}

interface JsonBody {
  statusCode?: number;
  message?: string;
  data?: {
    role?: string;
    mustChangePassword?: boolean;
    ListOfDatabases?: string[];
    length?: number;
  } & ArrayLike<unknown>;
}

const { AxioDB, CoreDBMS } = require('../../axiodb.js') as AxioDBModule;

const BASE_URL = 'http://localhost:27018/api';

function extractCookie(response: Response): string | null {
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const singleCookie = response.headers.get('set-cookie');
  const cookies = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (singleCookie ? [singleCookie] : []);
  if (cookies.length === 0) return null;
  return cookies[0].split(';')[0];
}

function getDefaultOrModule<T>(mod: unknown): T {
  if (typeof mod === 'object' && mod !== null && 'default' in mod) {
    return (mod as { default: T }).default;
  }
  return mod as T;
}

async function readJson(response: Response): Promise<JsonBody> {
  return (await response.json()) as JsonBody;
}

function authCookieHeader(cookie: string | null): Record<string, string> {
  return cookie ? { Cookie: cookie } : {};
}

class AuthTests extends TestRunner {
  private testDir: string;
  private dbInstance: unknown;
  private adminCookie: string | null;

  constructor() {
    super('Auth & RBAC Test Suite');
    this.testDir = './Test/TestAuth';
    this.dbInstance = null;
    this.adminCookie = null;
  }

  async setUp(): Promise<void> {
    this.log('Setting up test environment...', 'info');

    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }

    // HTTP:true triggers config DB seeding + starts the control server on :27018
    this.dbInstance = new AxioDB({ HTTP: true, RootName: 'AuthTestDB', CustomPath: this.testDir });
    await this.waitForServerReady();

    this.log('Test environment ready', 'success');
  }

  async waitForServerReady(retries = 50, delayMs = 200): Promise<void> {
    for (let i = 0; i < retries; i++) {
      try {
        const res = await fetch(`${BASE_URL}/health`);
        if (res.ok) return;
      } catch {
        // server not listening yet
      }
      await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
    }
    throw new Error('Control server did not become ready in time');
  }

  async tearDown(): Promise<void> {
    this.log('Cleaning up...', 'info');
    if (fs.existsSync(this.testDir)) {
      fs.rmSync(this.testDir, { recursive: true, force: true });
    }
    this.log('Cleanup complete', 'success');
  }

  /**
   * Logs in and, if the account is flagged mustChangePassword, immediately
   * completes the forced change. Returns the final valid session cookie.
   */
  async loginFlow(username: string, password: string, newPassword: string): Promise<string | null> {
    const loginRes = await fetch(`${BASE_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const loginBody = await readJson(loginRes);
    assert.equal(loginRes.status, 200, `Login should succeed for ${username}`);
    let cookie = extractCookie(loginRes);

    if (loginBody.data?.mustChangePassword) {
      const changeRes = await fetch(`${BASE_URL}/auth/change-password`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', ...authCookieHeader(cookie) },
        body: JSON.stringify({ currentPassword: password, newPassword }),
      });
      assert.equal(changeRes.status, 200, `Password change should succeed for ${username}`);
      cookie = extractCookie(changeRes);
    }

    return cookie;
  }

  async runTests(): Promise<void> {
    await this.describe('Seeding', async () => {
      await this.test('Default admin/admin Super Admin account is seeded', async () => {
        const res = await fetch(`${BASE_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'admin' }),
        });
        const body = await readJson(res);

        assert.equal(res.status, 200);
        assert.equal(body.data?.role, 'Super Admin');
        assert.equal(body.data?.mustChangePassword, true);

        this.adminCookie = extractCookie(res);
        assert.exists(this.adminCookie, 'Login should set a session cookie');
      });
    });

    await this.describe('Login', async () => {
      await this.test('Wrong password is rejected without setting a cookie', async () => {
        const res = await fetch(`${BASE_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'wrong-password' }),
        });

        assert.equal(res.status, 401);
        assert.ok(!extractCookie(res), 'No cookie should be set on failed login');
      });

      await this.test('Unknown username is rejected', async () => {
        const res = await fetch(`${BASE_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'nobody', password: 'whatever' }),
        });
        assert.equal(res.status, 401);
      });
    });

    await this.describe('Login rate limiting (per-IP cooldown)', async () => {
      await this.test('IP is locked out after enough failed attempts, even with correct credentials', async () => {
        let lastRes: Response | undefined;
        // 8 attempts leaves a safety margin over the 5-attempt threshold regardless
        // of how many failures the earlier 'Login' tests already accumulated.
        for (let i = 0; i < 8; i++) {
          lastRes = await fetch(`${BASE_URL}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ username: 'admin', password: `wrong-${i}` }),
          });
        }
        assert.equal(lastRes?.status, 429);

        const blockedEvenWithGoodCreds = await fetch(`${BASE_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: 'admin' }),
        });
        assert.equal(blockedEvenWithGoodCreds.status, 429);
      });

      await this.test('Lockout on one account does not cause denial of service on other accounts (SEC-07)', async () => {
        // 'admin' is locked out from the test above.
        // A login attempt for a different user ('otheruser') should NOT return 429
        const otherRes = await fetch(`${BASE_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'otheruser', password: 'somepassword' }),
        });
        assert.equal(otherRes.status, 401);
      });

      await this.test('X-Forwarded-For header identifies distinct client IP behind reverse proxy (SEC-07)', async () => {
        // Attempting login with X-Forwarded-For from a distinct IP should not be blocked by 127.0.0.1 lockout
        const proxyRes = await fetch(`${BASE_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.195' },
          body: JSON.stringify({ username: 'admin', password: 'wrongpassword' }),
        });
        assert.equal(proxyRes.status, 401);
      });

      await this.test('Untrusted direct connection ignores fake X-Forwarded-For header', async () => {
        const HttpServerHelper = getDefaultOrModule<new (router: HttpRouterLike) => HttpServerHelperLike>(
          require('../../lib/Helper/http/HttpServer.helper')
        );
        const HttpRouter = getDefaultOrModule<new () => HttpRouterLike>(
          require('../../lib/Helper/http/HttpRouter.helper')
        );

        const router = new HttpRouter();
        let detectedIp: string | null = null;
        router.get('/test/client-ip', async (req, reply) => {
          detectedIp = req.ip ?? null;
          reply.status(200).send({ ip: req.ip });
        });

        const testServer = new HttpServerHelper(router);
        const prevTrust = process.env.AXIODB_TRUST_PROXY;
        delete process.env.AXIODB_TRUST_PROXY;

        try {
          const mockReq: MockHttpRequest = {
            method: 'GET',
            url: '/test/client-ip',
            headers: { 'x-forwarded-for': '203.0.113.195' },
            socket: { remoteAddress: '198.51.100.25' },
          };
          const mockRes: MockHttpResponse = {
            writableEnded: false,
            setHeader: () => {},
            writeHead: () => {},
            end: () => {},
          };

          await testServer.handleRequest(mockReq, mockRes);
          assert.equal(detectedIp, '198.51.100.25');

          process.env.AXIODB_TRUST_PROXY = 'true';
          await testServer.handleRequest(mockReq, mockRes);
          assert.equal(detectedIp, '203.0.113.195');
        } finally {
          if (prevTrust !== undefined) {
            process.env.AXIODB_TRUST_PROXY = prevTrust;
          } else {
            delete process.env.AXIODB_TRUST_PROXY;
          }
        }
      });
    });

    // Reset the shared rate limiter directly so the lockout above doesn't block the
    // legitimate logins the rest of this suite depends on.
    CoreDBMS.LoginRateLimiter.clearAll();

    await this.describe('Unauthenticated access', async () => {
      await this.test('Protected route without a cookie returns 401', async () => {
        const res = await fetch(`${BASE_URL}/db/databases`);
        assert.equal(res.status, 401);
      });
    });

    await this.describe('Forced password change gate', async () => {
      await this.test('Protected routes are blocked before the password is changed', async () => {
        const res = await fetch(`${BASE_URL}/db/databases`, {
          headers: authCookieHeader(this.adminCookie),
        });
        assert.equal(res.status, 403);
      });

      await this.test('/auth/me still works while mustChangePassword is true', async () => {
        const res = await fetch(`${BASE_URL}/auth/me`, {
          headers: authCookieHeader(this.adminCookie),
        });
        assert.equal(res.status, 200);
      });

      await this.test('Change password fails with the wrong current password', async () => {
        const res = await fetch(`${BASE_URL}/auth/change-password`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ currentPassword: 'wrong', newPassword: 'NewAdminPass1' }),
        });
        assert.equal(res.status, 400);
      });

      await this.test('Change password locks out with 429 after repeated wrong currentPassword attempts', async () => {
        try {
          let lastRes: Response | undefined;
          for (let i = 0; i < 8; i++) {
            lastRes = await fetch(`${BASE_URL}/auth/change-password`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
              body: JSON.stringify({ currentPassword: `wrong-${i}`, newPassword: 'NewAdminPass1' }),
            });
          }
          assert.equal(lastRes?.status, 429);

          const blockedEvenWithCorrectCurrent = await fetch(`${BASE_URL}/auth/change-password`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
            body: JSON.stringify({ currentPassword: 'admin', newPassword: 'NewAdminPass1' }),
          });
          assert.equal(blockedEvenWithCorrectCurrent.status, 429);
        } finally {
          CoreDBMS.LoginRateLimiter.clearAll();
        }
      });

      await this.test('Concurrent HTTP change-password guesses cannot exceed the rate-limit threshold', async () => {
        try {
          const responses = await Promise.all(
            Array.from({ length: 10 }, (_, i) =>
              fetch(`${BASE_URL}/auth/change-password`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
                body: JSON.stringify({ currentPassword: `wrong-burst-${i}`, newPassword: 'NewAdminPass1' }),
              }),
            ),
          );
          assert.equal(responses.filter((r) => r.status === 400).length, 5);
          assert.equal(responses.filter((r) => r.status === 429).length, 5);
        } finally {
          CoreDBMS.LoginRateLimiter.clearAll();
        }
      });

      await this.test('Change password succeeds and rotates the session', async () => {
        const res = await fetch(`${BASE_URL}/auth/change-password`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ currentPassword: 'admin', newPassword: 'NewAdminPass1' }),
        });
        const body = await readJson(res);

        assert.equal(res.status, 200);
        assert.equal(body.data?.mustChangePassword, false);

        const oldCookie = this.adminCookie;
        this.adminCookie = extractCookie(res);
        assert.exists(this.adminCookie);
        assert.ok(this.adminCookie !== oldCookie, 'Session cookie should be rotated');

        const oldSessionRes = await fetch(`${BASE_URL}/auth/me`, { headers: authCookieHeader(oldCookie) });
        assert.equal(oldSessionRes.status, 401, 'Old session should be invalidated');
      });

      await this.test('Successful password change resets the failure counter', async () => {
        try {
          for (let i = 0; i < 4; i++) {
            const res = await fetch(`${BASE_URL}/auth/change-password`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
              body: JSON.stringify({ currentPassword: `wrong-reset-${i}`, newPassword: 'NewAdminPass2' }),
            });
            assert.equal(res.status, 400);
          }

          const okRes = await fetch(`${BASE_URL}/auth/change-password`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
            body: JSON.stringify({ currentPassword: 'NewAdminPass1', newPassword: 'NewAdminPass1' }),
          });
          assert.equal(okRes.status, 200);
          this.adminCookie = extractCookie(okRes);

          for (let i = 0; i < 2; i++) {
            const freshFailureRes = await fetch(`${BASE_URL}/auth/change-password`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
              body: JSON.stringify({ currentPassword: `wrong-after-reset-${i}`, newPassword: 'NewAdminPass2' }),
            });
            assert.equal(freshFailureRes.status, 400, 'Failure counter should reset after a successful password change');
          }
        } finally {
          CoreDBMS.LoginRateLimiter.clearAll();
        }
      });

      await this.test('Protected routes work after the password change', async () => {
        const res = await fetch(`${BASE_URL}/db/databases`, {
          headers: authCookieHeader(this.adminCookie),
        });
        assert.equal(res.status, 200);
      });
    });

    await this.describe('Reserved "config" database guard', async () => {
      await this.test('Cannot create config via the generic database route (SEC-11)', async () => {
        const res = await fetch(`${BASE_URL}/db/create-database`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authCookieHeader(this.adminCookie),
          },
          body: JSON.stringify({ name: 'config' }),
        });
        const body = await readJson(res);
        assert.equal(body.statusCode, 403);
      });

      await this.test('Cannot delete config via the generic database route', async () => {
        const res = await fetch(`${BASE_URL}/db/delete-database?dbName=config`, {
          method: 'DELETE',
          headers: authCookieHeader(this.adminCookie),
        });
        const body = await readJson(res);
        // This controller predates the auth work and reports logical status via
        // body.statusCode rather than the real HTTP status (matches the GUI's
        // existing convention of reading response.data.statusCode).
        assert.equal(body.statusCode, 403);
      });

      await this.test('config is hidden from the database listing', async () => {
        const res = await fetch(`${BASE_URL}/db/databases`, { headers: authCookieHeader(this.adminCookie) });
        const body = await readJson(res);
        assert.ok(Array.isArray(body.data?.ListOfDatabases), 'Expected ListOfDatabases to be an array');
        assert.ok(!(body.data?.ListOfDatabases as string[]).includes('config'));
      });
    });

    await this.describe('User & role management', async () => {
      await this.test('Super Admin can create an Admin-role user', async () => {
        const res = await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'adminuser', password: 'AdminPass1', role: 'Admin' }),
        });
        assert.equal(res.status, 201);
      });

      await this.test('Super Admin can create a View-role user', async () => {
        const res = await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'viewuser', password: 'ViewPass1', role: 'View' }),
        });
        assert.equal(res.status, 201);
      });

      await this.test('Duplicate username is rejected', async () => {
        const res = await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'adminuser', password: 'Whatever1', role: 'View' }),
        });
        assert.equal(res.status, 409);
      });

      await this.test('Super Admin can create a custom role from the permission catalogue', async () => {
        const res = await fetch(`${BASE_URL}/auth/roles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ roleName: 'Auditor', permissions: ['document:view', 'document:query'] }),
        });
        assert.equal(res.status, 201);
      });

      await this.test('Creating a role with an unknown permission key is rejected', async () => {
        const res = await fetch(`${BASE_URL}/auth/roles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ roleName: 'Bogus', permissions: ['not-a-real-permission'] }),
        });
        assert.equal(res.status, 400);
      });

      await this.test('Permission catalogue is fully listed', async () => {
        const res = await fetch(`${BASE_URL}/auth/roles/permissions`, { headers: authCookieHeader(this.adminCookie) });
        const body = await readJson(res);
        assert.equal(res.status, 200);
        assert.isAbove(body.data?.length ?? 0, 0);
      });
    });

    let adminRoleCookie: string | null = null;
    let viewRoleCookie: string | null = null;

    await this.describe('RBAC - role-based permission enforcement', async () => {
      await this.test('Admin-role user can create a database', async () => {
        adminRoleCookie = await this.loginFlow('adminuser', 'AdminPass1', 'AdminPass1New');

        const res = await fetch(`${BASE_URL}/db/create-database`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(adminRoleCookie) },
          body: JSON.stringify({ name: 'AdminCreatedDB' }),
        });
        const body = await readJson(res);
        // This controller predates the auth work and reports logical status via
        // body.statusCode rather than the real HTTP status.
        assert.equal(body.statusCode, 201);
      });

      await this.test('Admin-role user cannot manage users', async () => {
        const res = await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(adminRoleCookie) },
          body: JSON.stringify({ username: 'shouldfail', password: 'Whatever1', role: 'View' }),
        });
        assert.equal(res.status, 403);
      });

      await this.test('View-role user can list databases', async () => {
        viewRoleCookie = await this.loginFlow('viewuser', 'ViewPass1', 'ViewPass1New');

        const res = await fetch(`${BASE_URL}/db/databases`, { headers: authCookieHeader(viewRoleCookie) });
        assert.equal(res.status, 200);
      });

      await this.test('View-role user cannot create a database', async () => {
        const res = await fetch(`${BASE_URL}/db/create-database`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(viewRoleCookie) },
          body: JSON.stringify({ name: 'ShouldNotBeCreated' }),
        });
        assert.equal(res.status, 403);
      });
    });

    await this.describe('Session revocation on admin-forced password reset', async () => {
      await this.test('Resetting a user password invalidates their existing session', async () => {
        const resetRes = await fetch(`${BASE_URL}/auth/users/adminuser/reset-password`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ newPassword: 'ResetPass123' }),
        });
        assert.equal(resetRes.status, 200);

        const staleSessionRes = await fetch(`${BASE_URL}/auth/me`, { headers: authCookieHeader(adminRoleCookie) });
        assert.equal(staleSessionRes.status, 401, 'Old session should be revoked after password reset');
      });

      await this.test('User changing own password revokes all other concurrent sessions for that user', async () => {
        await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'multiuser', password: 'MultiUserPass1', role: 'Admin' }),
        });

        const initialLoginRes = await fetch(`${BASE_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'multiuser', password: 'MultiUserPass1' }),
        });
        const initialCookie = extractCookie(initialLoginRes);

        const changeForcedRes = await fetch(`${BASE_URL}/auth/change-password`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(initialCookie) },
          body: JSON.stringify({ currentPassword: 'MultiUserPass1', newPassword: 'MultiUserPass2' }),
        });
        const device1Cookie = extractCookie(changeForcedRes);

        const device2LoginRes = await fetch(`${BASE_URL}/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'multiuser', password: 'MultiUserPass2' }),
        });
        const device2Cookie = extractCookie(device2LoginRes);

        const d1Before = await fetch(`${BASE_URL}/auth/me`, { headers: authCookieHeader(device1Cookie) });
        const d2Before = await fetch(`${BASE_URL}/auth/me`, { headers: authCookieHeader(device2Cookie) });
        assert.equal(d1Before.status, 200);
        assert.equal(d2Before.status, 200);

        const d1ChangeRes = await fetch(`${BASE_URL}/auth/change-password`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(device1Cookie) },
          body: JSON.stringify({ currentPassword: 'MultiUserPass2', newPassword: 'MultiUserPass3' }),
        });
        assert.equal(d1ChangeRes.status, 200);

        const d2After = await fetch(`${BASE_URL}/auth/me`, { headers: authCookieHeader(device2Cookie) });
        assert.equal(d2After.status, 401, 'Concurrent session from device 2 must be revoked after device 1 changed password');
      });

      await this.test('SessionStore TTL boundary: session expires immediately once expiresAt is exceeded', async () => {
        const SessionStore = getDefaultOrModule<SessionStoreLike>(
          require('../../lib/Services/Auth/SessionStore.service')
        );
        const store = typeof SessionStore.getInstance === 'function' ? SessionStore.getInstance() : SessionStore;
        const testSession = store.createSession('boundaryUser', 'View', false);

        assert.ok(store.getSession(testSession.sid) !== null, 'Session should be valid immediately after creation');

        testSession.expiresAt = Date.now() - 1;
        assert.equal(store.getSession(testSession.sid), null, 'Expired session must return null');
        assert.equal(store.getSession(testSession.sid), null, 'Expired session should have been purged from the store');
      });
    });

    await this.describe('Database export / import round-trip', async () => {
      await this.test('Exported database re-imports without a 500', async () => {
        // Regression: import staged its upload in a temp dir and cleaned up with
        // fs.rmdir({recursive:true}). `recursive` was removed from rmdir, so on modern Node
        // it throws ERR_INVALID_ARG_VALUE *after* the extraction succeeded - the data landed
        // but the caller saw "Import failed".
        await fetch(`${BASE_URL}/db/create-database`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ name: 'RoundTripDB' }),
        });

        const exportRes = await fetch(
          `${BASE_URL}/db/export-database/?dbName=RoundTripDB`,
          { headers: authCookieHeader(this.adminCookie) }
        );
        assert.equal(exportRes.status, 200, 'Export should succeed');

        const archive = Buffer.from(await exportRes.arrayBuffer());
        assert.isAbove(archive.length, 0, 'Exported archive should not be empty');
        assert.ok(!fs.existsSync('./RoundTripDB.tar.gz'), 'Export should NOT leave files in project root (SEC-15)');

        await fetch(`${BASE_URL}/db/delete-database?dbName=RoundTripDB`, {
          method: 'DELETE',
          headers: authCookieHeader(this.adminCookie),
        });

        const form = new FormData();
        form.append('file', new Blob([archive]), 'RoundTripDB.tar.gz');

        const importRes = await fetch(`${BASE_URL}/db/import-database/`, {
          method: 'POST',
          headers: authCookieHeader(this.adminCookie),
          body: form,
        });

        const body = await readJson(importRes);
        assert.equal(
          importRes.status,
          200,
          `Import should succeed, got ${importRes.status}: ${JSON.stringify(body)}`
        );

        const listRes = await fetch(`${BASE_URL}/db/databases`, {
          headers: authCookieHeader(this.adminCookie),
        });
        const list = await readJson(listRes);
        assert.includes(list.data?.ListOfDatabases ?? [], 'RoundTripDB', 'Imported database should be listed');
      });

      await this.test('Aborted export download cleans up temporary files without disk leak (SEC-15)', async () => {
        const parsedUrl = new URL(`${BASE_URL}/db/export-database/?dbName=RoundTripDB`);

        await fetch(`${BASE_URL}/db/create-database`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ name: 'AbortExportDB' }),
        });

        await new Promise<void>((resolve) => {
          const req = http.request({
            hostname: parsedUrl.hostname,
            port: parsedUrl.port,
            path: `${parsedUrl.pathname}?dbName=AbortExportDB`,
            method: 'GET',
            headers: authCookieHeader(this.adminCookie),
          }, (res) => {
            res.once('data', () => {
              req.destroy();
              resolve();
            });
          });
          req.end();
        });

        await new Promise<void>((r) => setTimeout(r, 50));
        assert.ok(!fs.existsSync('./AbortExportDB.tar.gz'), 'Aborted export should not pollute project root');

        await fetch(`${BASE_URL}/db/delete-database?dbName=AbortExportDB`, {
          method: 'DELETE',
          headers: authCookieHeader(this.adminCookie),
        });
      });

      await this.test('A valid archive that is not an AxioDB export is rejected and leaves no trash', async () => {
        const { tarGzFolder } = require('../../lib/utility/ZipUnzip.utils.js') as ZipUnzipModule;

        // Well-formed .tar.gz, just not one of ours.
        const work = fs.mkdtempSync(path.join(os.tmpdir(), 'axiodb-notours-'));
        const src = path.join(work, 'NotADatabase');
        fs.mkdirSync(src);
        fs.writeFileSync(path.join(src, 'holiday.jpg'), 'not a database');
        const archive = path.join(work, 'NotADatabase.tar.gz');
        await tarGzFolder(src, archive);

        const form = new FormData();
        form.append('file', new Blob([fs.readFileSync(archive)]), 'NotADatabase.tar.gz');

        const res = await fetch(`${BASE_URL}/db/import-database/`, {
          method: 'POST', headers: authCookieHeader(this.adminCookie), body: form,
        });
        const body = await readJson(res);
        assert.equal(res.status, 400, `Expected 400, got ${res.status}: ${JSON.stringify(body)}`);
        assert.ok((body.message ?? '').includes('AxioDB'), `Expected message to include "AxioDB", got "${body.message ?? ''}"`);

        // Nothing may have been left behind in the live data directory.
        const dataDir = path.join(this.testDir, 'AuthTestDB');
        assert.ok(
          !fs.existsSync(path.join(dataDir, 'NotADatabase')),
          'A rejected archive must not leave a partial database behind'
        );

        fs.rmSync(work, { recursive: true, force: true });
      });

      await this.test('Import discards transaction recovery state from the archive', async () => {
        const { tarGzFolder } = require('../../lib/utility/ZipUnzip.utils.js') as ZipUnzipModule;
        const work = fs.mkdtempSync(path.join(os.tmpdir(), 'axiodb-import-wal-'));
        try {
          const databaseRoot = path.join(work, 'ImportWithWAL');
          const collectionRoot = path.join(databaseRoot, 'Users');
          const transactionRoot = path.join(collectionRoot, '.transactions');
          fs.mkdirSync(transactionRoot, { recursive: true });
          fs.writeFileSync(path.join(collectionRoot, 'document.axiodb'), '{}');
          fs.writeFileSync(
            path.join(transactionRoot, General.Transaction_Registry_File),
            JSON.stringify({
              transactionId: 'attacker',
              collectionPath: collectionRoot,
              status: 'COMMITTED',
              startTime: new Date().toISOString(),
              lockedDocuments: [],
              isolationLevel: 'READ_COMMITTED',
            }),
          );
          fs.writeFileSync(path.join(transactionRoot, `attacker${General.WAL_File_EXT}`), 'untrusted WAL');

          const archive = path.join(work, 'ImportWithWAL.tar.gz');
          await tarGzFolder(databaseRoot, archive);
          const form = new FormData();
          form.append('file', new Blob([fs.readFileSync(archive)]), 'ImportWithWAL.tar.gz');

          const response = await fetch(`${BASE_URL}/db/import-database/`, {
            method: 'POST',
            headers: authCookieHeader(this.adminCookie),
            body: form,
          });
          assert.equal(response.status, 200);
          assert.ok(
            !fs.existsSync(path.join(this.testDir, 'AuthTestDB', 'ImportWithWAL', 'Users', '.transactions')),
            'Imported databases must not retain untrusted transaction recovery state',
          );
        } finally {
          fs.rmSync(work, { recursive: true, force: true });
        }
      });

      await this.test('Re-importing an existing database is refused as a conflict', async () => {
        // RoundTripDB was imported by the earlier test and is still present.
        const exportRes = await fetch(
          `${BASE_URL}/db/export-database/?dbName=RoundTripDB`,
          { headers: authCookieHeader(this.adminCookie) }
        );
        const archive = Buffer.from(await exportRes.arrayBuffer());

        const form = new FormData();
        // Deliberately a different filename - identification must come from the contents.
        form.append('file', new Blob([archive]), 'totally-different-name.tar.gz');

        const res = await fetch(`${BASE_URL}/db/import-database/`, {
          method: 'POST', headers: authCookieHeader(this.adminCookie), body: form,
        });
        const body = await readJson(res);
        assert.equal(res.status, 409, `Expected 409, got ${res.status}: ${JSON.stringify(body)}`);
        assert.ok((body.message ?? '').includes('RoundTripDB'), `Expected message to include "RoundTripDB", got "${body.message ?? ''}"`);
      });

      await this.test('Two users importing different databases at once both succeed', async () => {
        const build = async (name: string): Promise<Buffer> => {
          await fetch(`${BASE_URL}/db/create-database`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
            body: JSON.stringify({ name }),
          });
          const res = await fetch(`${BASE_URL}/db/export-database/?dbName=${name}`, {
            headers: authCookieHeader(this.adminCookie),
          });
          const archive = Buffer.from(await res.arrayBuffer());
          await fetch(`${BASE_URL}/db/delete-database?dbName=${name}`, {
            method: 'DELETE', headers: authCookieHeader(this.adminCookie),
          });
          return archive;
        };

        const [alpha, beta] = await Promise.all([build('ConcurrentA'), build('ConcurrentB')]);

        const send = (archive: Buffer, filename: string): Promise<Response> => {
          const form = new FormData();
          form.append('file', new Blob([new Uint8Array(archive)]), filename);
          return fetch(`${BASE_URL}/db/import-database/`, {
            method: 'POST', headers: authCookieHeader(this.adminCookie), body: form,
          });
        };

        const [resA, resB] = await Promise.all([
          send(alpha, 'ConcurrentA.tar.gz'),
          send(beta, 'ConcurrentB.tar.gz'),
        ]);

        assert.equal(resA.status, 200, 'Different databases must not block each other');
        assert.equal(resB.status, 200, 'Different databases must not block each other');

        const list = await readJson(await fetch(`${BASE_URL}/db/databases`, {
          headers: authCookieHeader(this.adminCookie),
        }));
        assert.includes(list.data?.ListOfDatabases ?? [], 'ConcurrentA');
        assert.includes(list.data?.ListOfDatabases ?? [], 'ConcurrentB');
      });

      await this.test('Two users importing the same database at once: one wins, one is told', async () => {
        await fetch(`${BASE_URL}/db/create-database`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ name: 'RaceDB' }),
        });
        const archive = Buffer.from(await (await fetch(
          `${BASE_URL}/db/export-database/?dbName=RaceDB`,
          { headers: authCookieHeader(this.adminCookie) }
        )).arrayBuffer());
        await fetch(`${BASE_URL}/db/delete-database?dbName=RaceDB`, {
          method: 'DELETE', headers: authCookieHeader(this.adminCookie),
        });

        // Same database, two different filenames - the clash must be detected from content.
        const send = (filename: string): Promise<Response> => {
          const form = new FormData();
          form.append('file', new Blob([new Uint8Array(archive)]), filename);
          return fetch(`${BASE_URL}/db/import-database/`, {
            method: 'POST', headers: authCookieHeader(this.adminCookie), body: form,
          });
        };

        const results = await Promise.all([send('RaceDB.tar.gz'), send('some-other-name.tar.gz')]);
        const statuses = results.map((r) => r.status).sort();

        assert.equal(statuses[0], 200, `One import should succeed, got ${statuses}`);
        assert.equal(statuses[1], 409, `The other should be refused as a conflict, got ${statuses}`);

        const loser = results.find((r) => r.status === 409);
        assert.exists(loser);
        const body = await readJson(loser as Response);
        assert.ok((body.message ?? '').includes('RaceDB'), `Expected message to include "RaceDB", got "${body.message ?? ''}"`);
      });

      await this.test('Importing a reserved database name is refused', async () => {
        // path.parse('config.tar.gz').name is 'config.tar', not 'config', so the reserved
        // -name guard used to miss the exact filename shape Export produces.
        const form = new FormData();
        form.append('file', new Blob([Buffer.from('not-a-real-archive')]), 'config.tar.gz');

        const res = await fetch(`${BASE_URL}/db/import-database/`, {
          method: 'POST',
          headers: authCookieHeader(this.adminCookie),
          body: form,
        });
        assert.equal(res.status, 403);
      });

      await this.test('A decompression bomb is aborted mid-stream, not after filling the disk', async () => {
        // The 42.zip shape: a few MB that expands to gigabytes. The guard has to abort while
        // decompressing - checking the size afterwards is too late, the disk is already full.
        const TarHelper = (require('../../lib/Helper/Tar.helper.js') as { default: TarHelperStatic }).default;
        const { unzipFile, UnsafeArchiveError } =
          require('../../lib/utility/ZipUnzip.utils.js') as ZipUnzipModule;

        const work = fs.mkdtempSync(path.join(os.tmpdir(), 'axiodb-bomb-'));
        const bombPath = path.join(work, 'bomb.tar.gz');
        const dest = path.join(work, 'out');
        fs.mkdirSync(dest);

        const TOTAL = 512 * 1024 * 1024; // declared uncompressed size
        const block = TarHelper.encodeHeader({
          name: 'BombDB/huge.bin',
          size: TOTAL,
          type: 'File',
        });

        const gzip = zlib.createGzip({ level: 9 });
        const sink = fs.createWriteStream(bombPath);
        gzip.pipe(sink);
        gzip.write(block);

        const chunk = Buffer.alloc(1024 * 1024);
        let written = 0;
        await new Promise<void>((resolve, reject) => {
          const pump = (): void => {
            while (written < TOTAL) {
              written += chunk.length;
              if (!gzip.write(chunk)) {
                gzip.once('drain', pump);
                return;
              }
            }
            gzip.end(Buffer.alloc(1024));
            resolve();
          };
          gzip.on('error', reject);
          pump();
        });
        await new Promise<void>((resolve) => {
          sink.on('close', () => resolve());
        });

        const archiveSize = fs.statSync(bombPath).size;
        assert.ok(archiveSize < TOTAL / 100, 'Bomb archive should be tiny relative to its payload');

        let blocked: Error | null = null;
        try {
          await unzipFile(bombPath, dest, { ratioSampleBytes: 4 * 1024 * 1024 });
        } catch (error: unknown) {
          blocked = error instanceof Error ? error : new Error(String(error));
        }

        assert.ok(blocked, 'Bomb must not extract successfully');
        assert.equal(blocked?.name, 'UnsafeArchiveError', `Expected UnsafeArchiveError, got ${blocked?.name}`);
        assert.ok(blocked instanceof UnsafeArchiveError);

        const extracted = path.join(dest, 'BombDB', 'huge.bin');
        assert.ok((blocked?.message ?? '').includes('decompression bomb'), `Expected message to include "decompression bomb", got "${blocked?.message ?? ''}"`);

        // Must abort partway through, not after the whole payload has landed.
        const spilled = fs.existsSync(extracted) ? fs.statSync(extracted).size : 0;
        assert.ok(spilled < TOTAL / 4, `Aborted late: ${spilled} of ${TOTAL} bytes hit disk`);

        fs.rmSync(work, { recursive: true, force: true });
      });

      await this.test('Archive entries cannot escape the destination directory', async () => {
        const TarHelper = (require('../../lib/Helper/Tar.helper.js') as { default: TarHelperStatic }).default;
        const { unzipFile } = require('../../lib/utility/ZipUnzip.utils.js') as ZipUnzipModule;

        const work = fs.mkdtempSync(path.join(os.tmpdir(), 'axiodb-slip-'));
        const dest = path.join(work, 'out');
        fs.mkdirSync(dest);

        const archive = path.join(work, 'slip.tar.gz');
        const header = TarHelper.encodeHeader({
          name: '../evil.txt',
          size: 5,
          type: 'File',
        });

        const gzip = zlib.createGzip();
        const sink = fs.createWriteStream(archive);
        gzip.pipe(sink);
        gzip.write(header);
        gzip.write(Buffer.from('pwned'));
        gzip.write(Buffer.alloc(512 - 5));
        gzip.end(Buffer.alloc(1024));
        await new Promise<void>((resolve) => {
          sink.on('close', () => resolve());
        });

        let failed: Error | null = null;
        try {
          await unzipFile(archive, dest);
        } catch (error: unknown) {
          failed = error instanceof Error ? error : new Error(String(error));
        }

        // Either refused outright, or extracted safely inside dest - never above it.
        const escaped = path.join(work, 'evil.txt');
        assert.ok(!fs.existsSync(escaped), 'Entry must not be written outside the destination');
        if (failed) assert.equal(failed.name, 'UnsafeArchiveError');

        fs.rmSync(work, { recursive: true, force: true });
      });

      await this.test('A corrupt archive returns 400 instead of killing the server', async () => {
        // unzipFile only listened for 'error' on the last stream in the pipe chain, so a
        // non-gzip upload raised an unhandled 'error' on the zlib stream and took the whole
        // process down - a DoS for anyone holding db:import.
        const form = new FormData();
        form.append('file', new Blob([Buffer.from('definitely not gzip')]), 'BrokenDB.tar.gz');

        const res = await fetch(`${BASE_URL}/db/import-database/`, {
          method: 'POST',
          headers: authCookieHeader(this.adminCookie),
          body: form,
        });
        assert.equal(res.status, 400);

        // The server must still be answering afterwards.
        const health = await fetch(`${BASE_URL}/health`);
        assert.equal(health.status, 200, 'Server should survive a corrupt upload');
      });

      await this.test('Multipart headers exceeding size limit reject immediately to prevent OOM (SEC-09)', async () => {
        const boundary = '----AxioTestBoundary' + Date.now();
        const hugeHeader = 'X-Header: ' + 'A'.repeat(70 * 1024);
        const payload = `--${boundary}\r\n${hugeHeader}`;

        const res = await fetch(`${BASE_URL}/db/import-database/`, {
          method: 'POST',
          headers: {
            'Content-Type': `multipart/form-data; boundary=${boundary}`,
            ...authCookieHeader(this.adminCookie),
          },
          body: payload,
        });
        assert.ok(res.status >= 400, 'Expected error response for oversize multipart header');

        const health = await fetch(`${BASE_URL}/health`);
        assert.equal(health.status, 200, 'Server should survive oversize header attempt');
      });

      await this.test('MultipartHelper.parseFile rejects streams with headers > 64KB (SEC-09)', async () => {
        const MultipartHelper = (require('../../lib/Helper/http/Multipart.helper.js') as { default: MultipartHelperStatic }).default;
        const boundary = 'test-boundary';
        const stream = new Readable({
          read() {
            this.push(Buffer.alloc(70 * 1024, 'X'));
            this.push(null);
          },
        });
        let rejected = false;
        try {
          await MultipartHelper.parseFile(stream, boundary);
        } catch (err: unknown) {
          rejected = true;
          const message = err instanceof Error ? err.message : String(err);
          assert.ok(message.includes('Multipart headers exceed maximum allowed size'), `Expected message to include "Multipart headers exceed maximum allowed size", got "${message}"`);
        }
        assert.ok(rejected, 'Expected parseFile to reject oversized header buffer');
      });

      await this.test('MultipartHelper.MAX_FILE_SIZE is 200 MB and parseFile truncates oversized uploads', async () => {
        const MultipartHelper = (require('../../lib/Helper/http/Multipart.helper.js') as { default: MultipartHelperStatic }).default;
        assert.equal(MultipartHelper.MAX_FILE_SIZE, 200 * 1024 * 1024);

        const boundary = 'size-limit-boundary';
        const makeStream = (payloadSize: number): Readable => {
          const body = Buffer.concat([
            Buffer.from(`Content-Disposition: form-data; name="file"; filename="test.tar.gz"\r\nContent-Type: application/gzip\r\n\r\n`),
            Buffer.alloc(payloadSize, 'A'),
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]);
          return Readable.from([body]);
        };

        const oversized = await MultipartHelper.parseFile(makeStream(2048), boundary, 1024);
        assert.exists(oversized);
        const oversizedChunks: Buffer[] = [];
        for await (const chunk of oversized!.file) {
          oversizedChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        assert.equal(oversized!.file.truncated, true);
        assert.equal(Buffer.concat(oversizedChunks).length, 1024);

        const exactCap = await MultipartHelper.parseFile(
          Readable.from([
            Buffer.from(`Content-Disposition: form-data; name="file"; filename="exact.tar.gz"\r\nContent-Type: application/gzip\r\n\r\n`),
            Buffer.alloc(512, 'E'),
            Buffer.alloc(512, 'E'),
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]),
          boundary,
          1024,
        );
        assert.exists(exactCap);
        const exactChunks: Buffer[] = [];
        for await (const chunk of exactCap!.file) {
          exactChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        assert.ok(!exactCap!.file.truncated);
        assert.equal(Buffer.concat(exactChunks).length, 1024);

        const splitOversized = await MultipartHelper.parseFile(
          Readable.from([
            Buffer.from(`Content-Disposition: form-data; name="file"; filename="split.tar.gz"\r\nContent-Type: application/gzip\r\n\r\n`),
            Buffer.alloc(400, 'S'),
            Buffer.alloc(400, 'S'),
            Buffer.alloc(400, 'S'),
            Buffer.from(`\r\n--${boundary}--\r\n`),
          ]),
          boundary,
          1024,
        );
        assert.exists(splitOversized);
        const splitChunks: Buffer[] = [];
        for await (const chunk of splitOversized!.file) {
          splitChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        assert.equal(splitOversized!.file.truncated, true);
        assert.equal(Buffer.concat(splitChunks).length, 1024);

        const tailOverflow = await MultipartHelper.parseFile(
          Readable.from([
            Buffer.from(`Content-Disposition: form-data; name="file"; filename="tail.tar.gz"\r\nContent-Type: application/gzip\r\n\r\n`),
            Buffer.alloc(90, 'T'),
            Buffer.alloc(20, 'T'),
          ]),
          boundary,
          100,
        );
        assert.exists(tailOverflow);
        const tailChunks: Buffer[] = [];
        for await (const chunk of tailOverflow!.file) {
          tailChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        assert.equal(tailOverflow!.file.truncated, true);
        assert.equal(Buffer.concat(tailChunks).length, 100);

        const withinLimit = await MultipartHelper.parseFile(makeStream(512), boundary, 1024);
        assert.exists(withinLimit);
        const normalChunks: Buffer[] = [];
        for await (const chunk of withinLimit!.file) {
          normalChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        assert.ok(!withinLimit!.file.truncated);
        assert.equal(Buffer.concat(normalChunks).length, 512);
      });

      await this.test('DatabaseController.importDatabase returns 413 and cleans up temp dir on truncated upload', async () => {
        const MultipartHelper = (require('../../lib/Helper/http/Multipart.helper.js') as { default: MultipartHelperStatic }).default;
        const DatabaseController = (require('../../lib/server/controller/Database/Databse.controller.js') as {
          default: new () => { importDatabase(req: unknown, reply: unknown): Promise<unknown> };
        }).default;

        const beforeDirs = new Set(
          fs.readdirSync(os.tmpdir()).filter((entry) => entry.startsWith('axiodb-import-')),
        );
        const boundary = 'controller-limit-boundary';
        const body = Buffer.concat([
          Buffer.from(`Content-Disposition: form-data; name="file"; filename="oversize.tar.gz"\r\nContent-Type: application/gzip\r\n\r\n`),
          Buffer.alloc(2048, 'B'),
          Buffer.from(`\r\n--${boundary}--\r\n`),
        ]);

        let statusSent = 0;
        const sentPayloads: Array<{ success?: boolean; message?: string }> = [];
        const reply = {
          status(code: number) {
            statusSent = code;
            return this;
          },
          send(payload: { success?: boolean; message?: string }) {
            sentPayloads.push(payload);
            return payload;
          },
        };
        const controller = new DatabaseController();
        await controller.importDatabase(
          {
            authUser: { username: 'admin', role: 'Super Admin' },
            file: () => MultipartHelper.parseFile(Readable.from([body]), boundary, 1024),
          },
          reply,
        );

        assert.equal(statusSent, 413);
        assert.equal(sentPayloads[0]?.success, false);
        assert.equal(sentPayloads[0]?.message, 'Upload was truncated before it finished.');

        const afterDirs = fs.readdirSync(os.tmpdir()).filter((entry) => entry.startsWith('axiodb-import-'));
        const leakedDirs = afterDirs.filter((entry) => !beforeDirs.has(entry));
        assert.equal(leakedDirs.length, 0, `Expected no leaked temp dirs, found: ${leakedDirs.join(', ')}`);
      });
    });

    await this.describe('Self-deletion guard', async () => {
      await this.test('A user cannot delete their own account', async () => {
        const res = await fetch(`${BASE_URL}/auth/users/admin`, {
          method: 'DELETE',
          headers: authCookieHeader(this.adminCookie),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.ok((body.message ?? '').includes('cannot delete your own account'), `Expected message to include "cannot delete your own account", got "${body.message ?? ''}"`);
      });

      await this.test('Deleting somebody else is still allowed', async () => {
        await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'disposable', password: 'Disposable1', role: 'View' }),
        });

        const res = await fetch(`${BASE_URL}/auth/users/disposable`, {
          method: 'DELETE',
          headers: authCookieHeader(this.adminCookie),
        });
        assert.equal(res.status, 200);
      });
    });

    await this.describe('Self-role-change guard', async () => {
      await this.test('A user cannot change their own assigned role', async () => {
        const res = await fetch(`${BASE_URL}/auth/users/admin/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ role: 'View' }),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.ok((body.message ?? '').includes('cannot change your own assigned role'), `Expected message to include "cannot change your own assigned role", got "${body.message ?? ''}"`);
      });

      await this.test("Updating somebody else's role is still allowed", async () => {
        await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'role_target', password: 'Target1Password', role: 'View' }),
        });

        const res = await fetch(`${BASE_URL}/auth/users/role_target/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ role: 'Super Admin' }),
        });
        assert.equal(res.status, 200);

        // Clean up
        await fetch(`${BASE_URL}/auth/users/role_target`, {
          method: 'DELETE',
          headers: authCookieHeader(this.adminCookie),
        });
      });
    });

    await this.describe('Last remaining Super Admin guard', async () => {
      await this.test('A delegated role cannot delete the only Super Admin', async () => {
        // Reachable only from a non-Super-Admin holder of user:delete - a Super Admin
        // deleting the last Super Admin would be deleting itself, which is refused above.
        await fetch(`${BASE_URL}/auth/roles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ roleName: 'UserRemover', permissions: ['user:delete'] }),
        });
        await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'remover', password: 'Remover1', role: 'UserRemover' }),
        });
        const removerCookie = await this.loginFlow('remover', 'Remover1', 'Remover1New');

        const res = await fetch(`${BASE_URL}/auth/users/admin`, {
          method: 'DELETE',
          headers: authCookieHeader(removerCookie),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.ok((body.message ?? '').toLowerCase().includes('super admin'), `Expected message to include "super admin", got "${body.message ?? ''}"`);
      });
    });

    await this.describe('Privilege escalation prevention (SEC-06)', async () => {
      let subAdminCookie: string | null = null;

      await this.test('Create delegated manager role with user management permissions', async () => {
        await fetch(`${BASE_URL}/auth/roles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({
            roleName: 'DelegatedManager',
            permissions: ['user:view', 'user:create', 'user:reset-password', 'user:update-role', 'user:delete'],
          }),
        });

        await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'subadmin', password: 'SubAdminPass1', role: 'DelegatedManager' }),
        });

        subAdminCookie = await this.loginFlow('subadmin', 'SubAdminPass1', 'SubAdminPass2');
        assert.ok(subAdminCookie);
      });

      await this.test('Delegated manager cannot create a Super Admin user', async () => {
        const res = await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(subAdminCookie) },
          body: JSON.stringify({ username: 'fake_superadmin', password: 'FakeSuperPass1!', role: 'Super Admin' }),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.ok((body.message ?? '').includes('Only a Super Admin can create a Super Admin user'), `Expected message to include "Only a Super Admin can create a Super Admin user", got "${body.message ?? ''}"`);
      });

      await this.test('Delegated manager CAN create a normal user', async () => {
        const res = await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(subAdminCookie) },
          body: JSON.stringify({ username: 'normal_created', password: 'NormalPass123!', role: 'View' }),
        });
        const body = await readJson(res);
        assert.equal(res.status, 201);
        assert.equal(body.statusCode, 201);
      });

      await this.test('Super Admin CAN create another Super Admin user', async () => {
        const res = await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'second_superadmin', password: 'SecondSuperPass1!', role: 'Super Admin' }),
        });
        const body = await readJson(res);
        assert.equal(res.status, 201);
        assert.equal(body.statusCode, 201);
      });

      await this.test('Direct AuthService calls without actor cannot create or reset Super Admin', async () => {
        const { CoreDBMS: Core } = require('../../axiodb.js') as AxioDBModule;
        const authService = new Core.AuthService();
        const createResult = await authService.createUser('no_actor_super', 'NoActorPass1!', 'Super Admin');
        assert.equal(createResult.success, false);
        assert.ok((createResult.message ?? '').includes('Only a Super Admin can create a Super Admin user'), `Expected message to include "Only a Super Admin can create a Super Admin user", got "${createResult.message ?? ''}"`);

        const resetResult = await authService.resetUserPassword('admin', 'NoActorReset1!');
        assert.equal(resetResult.success, false);
        assert.ok((resetResult.message ?? '').includes('Only a Super Admin can reset the password of a Super Admin'), `Expected message to include "Only a Super Admin can reset the password of a Super Admin", got "${resetResult.message ?? ''}"`);
      });

      await this.test('Delegated manager cannot reset SuperAdmin password', async () => {
        const res = await fetch(`${BASE_URL}/auth/users/admin/reset-password`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(subAdminCookie) },
          body: JSON.stringify({ newPassword: 'NewHackedPass1!' }),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.ok((body.message ?? '').includes('Only a Super Admin can reset the password of a Super Admin'), `Expected message to include "Only a Super Admin can reset the password of a Super Admin", got "${body.message ?? ''}"`);
      });

      await this.test('Delegated manager cannot promote a user to SuperAdmin', async () => {
        await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'target_peer', password: 'PeerPass123!', role: 'View' }),
        });

        const res = await fetch(`${BASE_URL}/auth/users/target_peer/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(subAdminCookie) },
          body: JSON.stringify({ role: 'Super Admin' }),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.ok((body.message ?? '').includes('Only a Super Admin can assign or modify the Super Admin role'), `Expected message to include "Only a Super Admin can assign or modify the Super Admin role", got "${body.message ?? ''}"`);
      });

      await this.test('Delegated manager cannot delete a SuperAdmin', async () => {
        const res = await fetch(`${BASE_URL}/auth/users/admin`, {
          method: 'DELETE',
          headers: authCookieHeader(subAdminCookie),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.ok((body.message ?? '').includes('Only a Super Admin can delete a Super Admin'), `Expected message to include "Only a Super Admin can delete a Super Admin", got "${body.message ?? ''}"`);
      });

      await this.test('SuperAdmin CAN reset another user password', async () => {
        const res = await fetch(`${BASE_URL}/auth/users/target_peer/reset-password`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ newPassword: 'ResetByAdmin1!' }),
        });
        const body = await readJson(res);
        assert.equal(res.status, 200);
        assert.ok((body.message ?? '').includes('Password reset successfully'), `Expected message to include "Password reset successfully", got "${body.message ?? ''}"`);
      });

      await this.test('Direct AuthService.createRole without actor is rejected', async () => {
        const { CoreDBMS: Core } = require('../../axiodb.js') as AxioDBModule;
        const authService = new Core.AuthService();
        const result = await authService.createRole('NoActorRole', ['db:view']);
        assert.equal(result.success, false);
      });

      await this.test('Delegated role with role:create cannot escalate permissions via custom role creation', async () => {
        await fetch(`${BASE_URL}/auth/roles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({
            roleName: 'TeamLead',
            permissions: ['role:create', 'user:create'],
          }),
        });

        await fetch(`${BASE_URL}/auth/users`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ username: 'teamlead', password: 'TeamLeadPass1', role: 'TeamLead' }),
        });

        const teamLeadCookie = await this.loginFlow('teamlead', 'TeamLeadPass1', 'TeamLeadPass2');

        const escalateRes = await fetch(`${BASE_URL}/auth/roles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(teamLeadCookie) },
          body: JSON.stringify({
            roleName: 'AlmostSuperAdmin',
            permissions: ['role:create', 'user:delete', 'db:delete'],
          }),
        });
        const escalateBody = await readJson(escalateRes);
        assert.equal(escalateRes.status, 400);
        assert.ok(
          (escalateBody.message ?? '').includes('Cannot grant permission(s) you do not hold'),
          `Expected unheld permission rejection, got "${escalateBody.message ?? ''}"`,
        );

        const subsetRes = await fetch(`${BASE_URL}/auth/roles`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(teamLeadCookie) },
          body: JSON.stringify({
            roleName: 'UserCreator',
            permissions: ['user:create'],
          }),
        });
        const subsetBody = await readJson(subsetRes);
        assert.equal(subsetRes.status, 201);
        assert.equal(subsetBody.statusCode, 201);
      });
    });

    await this.describe('Route parameter validation', async () => {
      await this.test('Reset password with whitespace username returns 400', async () => {
        const res = await fetch(`${BASE_URL}/auth/users/%20/reset-password`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ newPassword: 'NewPassword123!' }),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.equal(body.message, 'Username is required');
      });

      await this.test('Update role with whitespace username returns 400', async () => {
        const res = await fetch(`${BASE_URL}/auth/users/%20/role`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...authCookieHeader(this.adminCookie) },
          body: JSON.stringify({ role: 'View' }),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.equal(body.message, 'Username is required');
      });

      await this.test('Delete user with whitespace username returns 400', async () => {
        const res = await fetch(`${BASE_URL}/auth/users/%20`, {
          method: 'DELETE',
          headers: authCookieHeader(this.adminCookie),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.equal(body.message, 'Username is required');
      });

      await this.test('Delete role with whitespace roleName returns 400', async () => {
        const res = await fetch(`${BASE_URL}/auth/roles/%20`, {
          method: 'DELETE',
          headers: authCookieHeader(this.adminCookie),
        });
        const body = await readJson(res);
        assert.equal(res.status, 400);
        assert.equal(body.message, 'Role name is required');
      });
    });
  }
}

export = AuthTests;
