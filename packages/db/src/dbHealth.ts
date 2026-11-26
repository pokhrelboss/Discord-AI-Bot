import net from 'node:net';

interface DbHealthState {
  available: boolean;
  lastCheckedAt: number;
  lastFailureAt: number;
  cooldownMs: number;
  checkingPromise: Promise<boolean> | null;
}

const state: DbHealthState = {
  available: true,
  lastCheckedAt: 0,
  lastFailureAt: 0,
  cooldownMs: 30_000, // Retry PostgreSQL at most once every 30s when down
  checkingPromise: null,
};

function parseDbHostPort(): { host: string; port: number } | null {
  const urlStr = process.env['DATABASE_URL'];
  if (!urlStr) return null;
  try {
    const parsed = new URL(urlStr);
    return {
      host: parsed.hostname || '127.0.0.1',
      port: parsed.port ? parseInt(parsed.port, 10) : 5432,
    };
  } catch {
    return null;
  }
}

/**
 * Fast non-blocking TCP probe (< 250ms max, < 2ms on local ECONNREFUSED)
 * Prevents Prisma from blocking event handlers for 4+ seconds per query when DB is down.
 */
export async function probeDbConnection(timeoutMs = 250): Promise<boolean> {
  if (state.checkingPromise) {
    return state.checkingPromise;
  }

  const target = parseDbHostPort();
  if (!target) {
    state.available = false;
    state.lastCheckedAt = Date.now();
    state.lastFailureAt = state.lastCheckedAt;
    return false;
  }

  state.checkingPromise = new Promise<boolean>((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      state.available = ok;
      state.lastCheckedAt = Date.now();
      if (!ok) state.lastFailureAt = state.lastCheckedAt;
      state.checkingPromise = null;
      socket.destroy();
      resolve(ok);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    socket.connect(target.port, target.host);
  });

  return state.checkingPromise;
}

/**
 * Synchronous hot-path check (< 0.01ms).
 * On first call, triggers background probe if DATABASE_URL isn't verified yet,
 * or fast-checks once; when DB is known down, short-circuits immediately during cooldown.
 */
export function isDbCircuitOpen(): boolean {
  if (!process.env['DATABASE_URL']) {
    return true;
  }
  if (!state.available) {
    const elapsed = Date.now() - state.lastFailureAt;
    if (elapsed < state.cooldownMs) {
      return true;
    }
    // Cooldown elapsed: allow a non-blocking background probe without stalling hot path
    void probeDbConnection(200);
    return true;
  }
  return false;
}

export function markDbFailed(): void {
  state.available = false;
  state.lastFailureAt = Date.now();
}

export function markDbHealthy(): void {
  state.available = true;
  state.lastCheckedAt = Date.now();
}

export function getDbHealthStatus() {
  return {
    available: state.available,
    circuitOpen: isDbCircuitOpen(),
    lastCheckedAt: state.lastCheckedAt,
    lastFailureAt: state.lastFailureAt,
  };
}

/**
 * Executes a Prisma operation only if DB circuit is closed (healthy).
 * Automatically trips circuit breaker on connection failure and executes local fallback in < 1ms.
 */
export async function withDbFallback<T>(
  dbOperation: () => Promise<T>,
  fallbackOperation: () => T | Promise<T>
): Promise<T> {
  if (isDbCircuitOpen()) {
    return fallbackOperation();
  }

  // On cold process start, perform fast TCP check once so first Discord message never eats 4s Prisma timeout
  if (state.lastCheckedAt === 0) {
    const ok = await probeDbConnection(250);
    if (!ok) {
      return fallbackOperation();
    }
  }

  try {
    const res = await dbOperation();
    markDbHealthy();
    return res;
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (
      err?.code === 'P1001' ||
      err?.code === 'P1002' ||
      msg.includes("Can't reach database server") ||
      msg.includes('Environment variable not found') ||
      msg.includes('ECONNREFUSED')
    ) {
      markDbFailed();
    }
    return fallbackOperation();
  }
}
