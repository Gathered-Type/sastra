/**
 * Fixed-window request limiter for the connector endpoint.
 *
 * Counters live in this process. That bounds a runaway or abusive assistant on
 * a single-container deployment, which is how Sastra runs. With several
 * replicas each one counts separately, so the effective limit scales with the
 * replica count; sign-in endpoints keep Better Auth's database-backed limits.
 */

type Window = { startedAt: number; count: number };

const MAX_KEYS = 5000;

export function createRateLimiter(options: { windowMs: number; max: number }) {
  const windows = new Map<string, Window>();

  return function check(
    key: string,
    now = Date.now()
  ): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const current = windows.get(key);
    if (!current || now - current.startedAt >= options.windowMs) {
      // Bound memory: drop expired windows, then the oldest, before adding one.
      if (windows.size >= MAX_KEYS) {
        for (const [existing, window] of windows) {
          if (now - window.startedAt >= options.windowMs) windows.delete(existing);
        }
        while (windows.size >= MAX_KEYS) {
          const oldest = windows.keys().next().value;
          if (oldest === undefined) break;
          windows.delete(oldest);
        }
      }
      windows.set(key, { startedAt: now, count: 1 });
      return { allowed: true };
    }
    if (current.count >= options.max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((current.startedAt + options.windowMs - now) / 1000)
        ),
      };
    }
    current.count += 1;
    return { allowed: true };
  };
}
