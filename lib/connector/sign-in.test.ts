import { expect, it } from "vitest";

import { assistantConnectionReturnPath } from "./sign-in";

it("restarts only a signed connection request, and only on this app", () => {
  const page = new URLSearchParams(
    "response_type=code&client_id=abc&redirect_uri=https%3A%2F%2Fchatgpt.com%2Fcb&scope=openid&state=s1&code_challenge=x&code_challenge_method=S256&resource=https%3A%2F%2Fapp.example%2Fapi%2Fmcp&exp=1&sig=zz&ba_param=client_id&redirect=https%3A%2F%2Fevil.example"
  );
  const path = assistantConnectionReturnPath(page);
  expect(path?.startsWith("/api/auth/oauth2/authorize?")).toBe(true);
  const restarted = new URLSearchParams(path?.split("?")[1]);
  expect(restarted.get("client_id")).toBe("abc");
  expect(restarted.get("state")).toBe("s1");
  // Signature fields and unrelated page parameters are not carried forward.
  expect([...restarted.keys()].some((key) => ["sig", "exp", "ba_param", "redirect"].includes(key))).toBe(false);

  // An ordinary login page keeps its normal destination.
  expect(assistantConnectionReturnPath(new URLSearchParams("redirect=%2Fprojects"))).toBeNull();
  expect(assistantConnectionReturnPath(new URLSearchParams("client_id=abc&response_type=code"))).toBeNull();
});
