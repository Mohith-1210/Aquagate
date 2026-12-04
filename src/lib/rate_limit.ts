interface RateWindowEntry {
  count: number;
  resetAt: number;
}

interface DailyQuotaEntry {
  dayKey: string;
  count: number;
}

const rateBuckets = new Map<string, RateWindowEntry>();
const dailyGeminiBuckets = new Map<string, DailyQuotaEntry>();

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

/**
 * Sliding/fixed-window rate limiter per IP + route (default: 20 req / 10 minutes).
 */
export function checkRateLimit(
  key: string,
  maxRequests = 20,
  windowMs = 10 * 60 * 1000
): RateLimitResult {
  const now = Date.now();
  const existing = rateBuckets.get(key);

  if (!existing || now >= existing.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - 1),
      retryAfterSeconds: Math.ceil(windowMs / 1000),
    };
  }

  if (existing.count >= maxRequests) {
    const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return {
      allowed: false,
      limit: maxRequests,
      remaining: 0,
      retryAfterSeconds,
    };
  }

  existing.count += 1;
  return {
    allowed: true,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - existing.count),
    retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
  };
}

/**
 * Hard daily Gemini API call cap per client/IP (configurable via MAX_DAILY_AUDITS, default 50).
 */
export function checkDailyGeminiQuota(clientIp: string): RateLimitResult {
  const parsedCap = Number(process.env.MAX_DAILY_AUDITS ?? 50);
  const maxDaily = Number.isFinite(parsedCap) && parsedCap > 0 ? Math.floor(parsedCap) : 50;
  const todayUtc = new Date().toISOString().slice(0, 10);
  const existing = dailyGeminiBuckets.get(clientIp);

  // Seconds remaining until next UTC midnight
  const now = new Date();
  const nextMidnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
    0,
    0,
    0
  );
  const retryAfterSeconds = Math.max(60, Math.ceil((nextMidnight - now.getTime()) / 1000));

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
