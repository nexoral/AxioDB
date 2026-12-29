import {
  LOGIN_RATE_LIMIT_COOLDOWN_MS,
  LOGIN_RATE_LIMIT_MAX_ATTEMPTS,
  LOGIN_RATE_LIMIT_SWEEP_INTERVAL_MS,
  LOGIN_RATE_LIMIT_WINDOW_MS,
} from "../../config/Keys/Permissions";

export interface AttemptRecord {
  /** Timestamps of failures within the current sliding window, oldest first. */
  failureTimestamps: number[];
  lockedUntil?: number;
}

/**
 * In-memory, per-IP login rate limiter shared by the HTTP API's /auth/login route and the
 * TCP AUTHENTICATE command - one failure counter per client IP regardless of which
 * transport the attempt came in on. Never persisted to disk, reset on process restart,
 * same lifecycle as SessionStore.
 *
 * True sliding window (not fixed): each failure is timestamped, and a lockout triggers
 * once LOGIN_RATE_LIMIT_MAX_ATTEMPTS failures fall within the trailing
 * LOGIN_RATE_LIMIT_WINDOW_MS from "now" - not a fixed bucket that resets wholesale once
 * its start time expires. E.g. 4 failures at minute 0 and a 5th at minute 14 still locks
 * (all 5 are within the trailing 15-minute window), whereas a fixed window anchored at
 * minute 0 would have already rolled over and missed it.
 *
 * Deliberately IP-only (not IP+username): simpler to reason about, at the cost of
 * clients behind a shared/NAT IP being able to lock each other out. Acceptable for the
 * trusted-network deployment model this whole RBAC system targets.
 */
export class LoginRateLimiter {
  private static instance: LoginRateLimiter;
  private readonly attempts: Map<string, AttemptRecord> = new Map();
  private readonly inFlight: Map<string, number> = new Map();
  private sweepIntervalHandle: NodeJS.Timeout | undefined;

  public static getInstance(): LoginRateLimiter {
    if (!LoginRateLimiter.instance) {
      LoginRateLimiter.instance = new LoginRateLimiter();
    }
    return LoginRateLimiter.instance;
  }

  private makeKey(ip: string, username?: string): string {
    const cleanIp = ip ? ip.trim() : "127.0.0.1";
    return username && typeof username === "string" && username.trim().length > 0
      ? `${cleanIp}:${username.trim().toLowerCase()}`
      : cleanIp;
  }

  /** Milliseconds remaining before this client/account may attempt login again, or 0 if it's clear. */
  public getCooldownRemaining(ip: string, username?: string): number {
    const key = this.makeKey(ip, username);
    const record = this.attempts.get(key);
    if (!record?.lockedUntil) {
      return 0;
    }
    const remaining = record.lockedUntil - Date.now();
    if (remaining <= 0) {
      this.attempts.delete(key);
      return 0;
    }
    return remaining;
  }

  /** Records a failed login attempt, locking the client/account out once the threshold is crossed. */
  public recordFailure(ip: string, username?: string): void {
    const key = this.makeKey(ip, username);
    const now = Date.now();
    const record = this.attempts.get(key) ?? { failureTimestamps: [] };

    // Slide the window: drop failures older than the trailing window before counting.
    record.failureTimestamps = record.failureTimestamps.filter(
      (t) => now - t <= LOGIN_RATE_LIMIT_WINDOW_MS,
    );
    record.failureTimestamps.push(now);

    if (record.failureTimestamps.length >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS) {
      record.lockedUntil = now + LOGIN_RATE_LIMIT_COOLDOWN_MS;
    }
    this.attempts.set(key, record);
  }

  /** Clears the failure counter for a client/account following a successful login. */
  public recordSuccess(ip: string, username?: string): void {
    const key = this.makeKey(ip, username);
    this.attempts.delete(key);
  }

  /** Reserves an in-flight attempt slot unless cooldown or window limit is reached. */
  public tryAcquireAttempt(ip: string, username?: string): boolean {
    if (this.getCooldownRemaining(ip, username) > 0) {
      return false;
    }
    const key = this.makeKey(ip, username);
    const now = Date.now();
    const record = this.attempts.get(key);
    const recentFailures = record
      ? record.failureTimestamps.filter((t) => now - t <= LOGIN_RATE_LIMIT_WINDOW_MS).length
      : 0;
    const active = this.inFlight.get(key) ?? 0;
    if (recentFailures + active >= LOGIN_RATE_LIMIT_MAX_ATTEMPTS) {
      return false;
    }
    this.inFlight.set(key, active + 1);
    return true;
  }

  /** Releases a previously reserved in-flight attempt slot. */
  public releaseAttempt(ip: string, username?: string): void {
    const key = this.makeKey(ip, username);
    const active = (this.inFlight.get(key) ?? 0) - 1;
    if (active <= 0) {
      this.inFlight.delete(key);
    } else {
      this.inFlight.set(key, active);
    }
  }

  /** Clears every tracked IP's failure counter and any active lockouts. */
  public clearAll(): void {
    this.attempts.clear();
    this.inFlight.clear();
  }

  public startCleanupSweep(): void {
    if (this.sweepIntervalHandle) {
      return;
    }
    this.sweepIntervalHandle = setInterval(() => {
      const now = Date.now();
      for (const [ip, record] of this.attempts) {
        record.failureTimestamps = record.failureTimestamps.filter(
          (t) => now - t <= LOGIN_RATE_LIMIT_WINDOW_MS,
        );
        const unlocked = !record.lockedUntil || record.lockedUntil <= now;
        if (record.failureTimestamps.length === 0 && unlocked) {
          this.attempts.delete(ip);
        }
      }
    }, LOGIN_RATE_LIMIT_SWEEP_INTERVAL_MS);
    this.sweepIntervalHandle.unref();
  }

  public stopCleanupSweep(): void {
    if (this.sweepIntervalHandle) {
      clearInterval(this.sweepIntervalHandle);
      this.sweepIntervalHandle = undefined;
    }
  }
}

export default LoginRateLimiter.getInstance();
