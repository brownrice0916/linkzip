export interface FixedWindowRateLimitInput {
  nowMs: number;
  windowMs: number;
  maxRequests: number;
  windowStartedAtMs?: number;
  count?: number;
}

export interface FixedWindowRateLimitDecision {
  allowed: boolean;
  count: number;
  windowStartedAtMs: number;
  retryAfterSeconds: number;
}

/**
 * Advances a fixed-window counter without depending on Firestore. Keeping the
 * decision pure makes boundary behaviour testable; callers persist the result
 * transactionally so concurrent requests cannot bypass the limit.
 */
export const advanceFixedWindowRateLimit = ({
  nowMs,
  windowMs,
  maxRequests,
  windowStartedAtMs = 0,
  count = 0,
}: FixedWindowRateLimitInput): FixedWindowRateLimitDecision => {
  const validWindow = Number.isFinite(windowStartedAtMs) &&
    windowStartedAtMs > 0 &&
    nowMs >= windowStartedAtMs &&
    nowMs - windowStartedAtMs < windowMs;
  const activeWindowStartedAtMs = validWindow ? windowStartedAtMs : nowMs;
  const activeCount = validWindow ? Math.max(0, Math.floor(count)) : 0;
  const allowed = activeCount < maxRequests;
  const remainingMs = Math.max(0, windowMs - (nowMs - activeWindowStartedAtMs));

  return {
    allowed,
    count: allowed ? activeCount + 1 : activeCount,
    windowStartedAtMs: activeWindowStartedAtMs,
    retryAfterSeconds: allowed ? 0 : Math.max(1, Math.ceil(remainingMs / 1000)),
  };
};
