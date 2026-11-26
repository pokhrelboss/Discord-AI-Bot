export interface RateLimitOptions {
  windowMs: number;
  maxRequests: number;
}

interface RateLimitRecord {
  count: number;
  resetAt: number;
}

export class MemoryRateLimiter {
  private store = new Map<string, RateLimitRecord>();
  private defaultOptions: RateLimitOptions;

  constructor(options: RateLimitOptions = { windowMs: 60000, maxRequests: 20 }) {
    this.defaultOptions = options;

    // Periodic cleanup of expired records every 5 minutes
    setInterval(() => this.cleanup(), 5 * 60 * 1000).unref();
  }

  public check(
    key: string,
    options?: Partial<RateLimitOptions>
  ): {
    allowed: boolean;
    remaining: number;
    resetAt: number;
  } {
    const opts = { ...this.defaultOptions, ...options };
    const now = Date.now();
    const record = this.store.get(key);

    if (!record || now >= record.resetAt) {
      const resetAt = now + opts.windowMs;
      this.store.set(key, { count: 1, resetAt });
      return {
        allowed: true,
        remaining: opts.maxRequests - 1,
        resetAt,
      };
    }

    if (record.count >= opts.maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        resetAt: record.resetAt,
      };
    }

    record.count += 1;
    return {
      allowed: true,
      remaining: opts.maxRequests - record.count,
      resetAt: record.resetAt,
    };
  }

  public reset(key: string): void {
    this.store.delete(key);
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, record] of this.store.entries()) {
      if (now >= record.resetAt) {
        this.store.delete(key);
      }
    }
  }
}

// Global shared limiters for different operations
export const publicChatLimiter = new MemoryRateLimiter({ windowMs: 10000, maxRequests: 3 }); // 3 per 10s
export const askCommandLimiter = new MemoryRateLimiter({ windowMs: 60000, maxRequests: 10 }); // 10 per min
export const ticketCreateLimiter = new MemoryRateLimiter({ windowMs: 60000, maxRequests: 2 }); // 2 tickets per min
export const apiRequestLimiter = new MemoryRateLimiter({ windowMs: 60000, maxRequests: 100 }); // 100 req per min
