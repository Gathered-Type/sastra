import { expect, it } from "vitest";

import { createRateLimiter } from "./rate-limit";

it("stops a caller at the limit and lets it resume in the next window", () => {
  const allow = createRateLimiter({ windowMs: 60_000, max: 2 });
  expect(allow("user:client", 1_000)).toEqual({ allowed: true });
  expect(allow("user:client", 2_000)).toEqual({ allowed: true });
  expect(allow("user:client", 3_000)).toEqual({ allowed: false, retryAfterSeconds: 58 });
  // Another assistant is counted separately.
  expect(allow("user:other", 3_000)).toEqual({ allowed: true });
  expect(allow("user:client", 61_000)).toEqual({ allowed: true });
});
