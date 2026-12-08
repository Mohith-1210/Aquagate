interface SlidingWindowEntry {
  timestamps: number[];
}

interface DailyQuotaEntry {
  dayKey: string;
  count: number;
}

const MAX_TRACKED_KEYS = 5000;
const rateBuckets = new Map<string, SlidingWindowEntry>();
const dailyGeminiBuckets = new Map<string, DailyQuotaEntry>();

/** Standardized rate-limit & quota check result surfaced in API responses and headers. */
export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

function pruneExpiredSlidingBuckets(windowStart: number): void {
  for (const [k, entry] of rateBuckets.entries()) {
    const active = entry.timestamps.filter((ts) => ts > windowStart);
    if (active.length === 0) {
      rateBuckets.delete(k);
    } else if (active.length !== entry.timestamps.length) {
      rateBuckets.set(k, { timestamps: active });
    }
  }
}

function pruneExpiredDailyBuckets(todayUtc: string): void {
  for (const [k, entry] of dailyGeminiBuckets.entries()) {
    if (entry.dayKey !== todayUtc) {
      dailyGeminiBuckets.delete(k);
    }
  }
}

function ensureBucketCapacity<T>(
  map: Map<string, T>,
  key: string,
  needsSlot: boolean,
  pruneExpired: () => void
): boolean {
  if (!needsSlot || map.size < MAX_TRACKED_KEYS) return true;
  pruneExpired();
  return map.size < MAX_TRACKED_KEYS || map.has(key);
}

/**
 * Sliding-window rate limiter per client IP + route (default: 20 req / 10 minutes).
 * Prunes expired buckets first and fails closed on uncached keys when active
 * tracker capacity is saturated, preserving all active IP rate counters.
 */
export function checkRateLimit(key: string, maxRequests = 20, windowMs = 10 * 60 * 1000): RateLimitResult {
  const now = Date.now();
  const windowStart = now - windowMs;
  const existing = rateBuckets.get(key);

  if (!ensureBucketCapacity(rateBuckets, key, !existing, () => pruneExpiredSlidingBuckets(windowStart))) {
    return {
      allowed: false,
      limit: maxRequests,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)),
    };
  }

  const active = (existing?.timestamps ?? []).filter((ts) => ts > windowStart);

  if (active.length >= maxRequests) {
    const oldest = active[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateBuckets.set(key, { timestamps: active });
    return {
      allowed: false,
      limit: maxRequests,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  active.push(now);
  rateBuckets.set(key, { timestamps: active });

  const oldest = active[0] ?? now;
  return {
    allowed: true,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - active.length),
    retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
  };
}

/**
 * Hard daily quota enforcing the maximum number of **AI-enabled API requests**
 * per client IP per UTC day (configured via `DAILY_GEMINI_CAP` or `MAX_DAILY_AUDITS`,
 * default 500 requests/day). Purges previous-day entries before applying capacity checks.
 */
export function checkDailyGeminiQuota(clientIp: string): RateLimitResult {
  const parsedCap = Number(process.env.DAILY_GEMINI_CAP ?? process.env.MAX_DAILY_AUDITS ?? 500);
  const maxDaily = Number.isFinite(parsedCap) && parsedCap > 0 ? Math.floor(parsedCap) : 500;
  const todayUtc = new Date().toISOString().slice(0, 10);
  const existing = dailyGeminiBuckets.get(clientIp);

  const now = new Date();
  const nextMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0);
  const retryAfterSeconds = Math.max(60, Math.ceil((nextMidnight - now.getTime()) / 1000));

  if (
    !ensureBucketCapacity(dailyGeminiBuckets, clientIp, !existing || existing.dayKey !== todayUtc, () =>
      pruneExpiredDailyBuckets(todayUtc)
    )
  ) {
    return {
      allowed: false,
      limit: maxDaily,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  if (!existing || existing.dayKey !== todayUtc) {
    dailyGeminiBuckets.set(clientIp, { dayKey: todayUtc, count: 1 });
    return {
      allowed: true,
      limit: maxDaily,
      remaining: Math.max(0, maxDaily - 1),
      retryAfterSeconds,
    };
  }

  if (existing.count >= maxDaily) {
    return {
      allowed: false,
      limit: maxDaily,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    limit: maxDaily,
    remaining: Math.max(0, maxDaily - existing.count),
    retryAfterSeconds,
  };
}
