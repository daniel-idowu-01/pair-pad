/**
 * In-memory fixed-window rate limiter, keyed by an arbitrary string (e.g. client IP).
 *
 * Shortcut: this only limits requests within a single Node process, so it resets on
 * redeploy and does not coordinate across multiple server instances. Fine for a
 * single-instance portfolio deployment; a production multi-instance setup would need
 * a shared store (e.g. Redis) instead. Anything that must survive a restart (the
 * sign-in code lockout, for one) is stored in Mongo instead - see emailOtp.ts.
 */

type Bucket = {
  count: number;
  windowStart: number;
  windowMs: number;
};

const buckets = new Map<string, Bucket>();

// Expired buckets are swept at most this often, on the next call after it
// elapses - no timer to leak or keep the process alive. Without this, every
// key ever seen (one per client IP, email, ...) stayed in memory forever.
const SWEEP_INTERVAL_MS = 60_000;
let lastSweep = Date.now();

function sweepExpired(now: number) {
  if (now - lastSweep < SWEEP_INTERVAL_MS) return;
  lastSweep = now;
  for (const [key, bucket] of buckets) {
    if (now - bucket.windowStart >= bucket.windowMs) buckets.delete(key);
  }
}

export type RateLimitResult = {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
};

export function checkRateLimit(
  key: string,
  { limit, windowMs }: { limit: number; windowMs: number }
): RateLimitResult {
  const now = Date.now();
  sweepExpired(now);
  const bucket = buckets.get(key);

  if (!bucket || now - bucket.windowStart >= windowMs) {
    buckets.set(key, { count: 1, windowStart: now, windowMs });
    return { allowed: true, remaining: limit - 1, retryAfterMs: 0 };
  }

  if (bucket.count >= limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterMs: windowMs - (now - bucket.windowStart),
    };
  }

  bucket.count += 1;
  return { allowed: true, remaining: limit - bucket.count, retryAfterMs: 0 };
}
