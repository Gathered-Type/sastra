import { describe, expect, it } from "vitest";

import {
  canUseConnector,
  connectorResourceUrl,
  isConnectorHostAllowed,
  normalizeConnectorHost,
} from "./config";

describe("who may use the connector", () => {
  // The connector returns payment amounts, which are manager-only in the app.
  it("requires an active manager or higher", () => {
    expect(canUseConnector({ role: "manager", isActive: true })).toBe(true);
    expect(canUseConnector({ role: "super_admin", isActive: true })).toBe(true);
    expect(canUseConnector({ role: "member", isActive: true })).toBe(false);
    expect(canUseConnector({ role: "admin", isActive: false })).toBe(false);
    expect(canUseConnector({ role: "owner", isActive: true })).toBe(false);
    expect(canUseConnector(null)).toBe(false);
  });
});

describe("allowed return hosts", () => {
  const allowed = ["chatgpt.com"];

  it("accepts only an exact host an admin allowed", () => {
    expect(isConnectorHostAllowed("https://chatgpt.com/connector/oauth/abc", allowed)).toBe(true);
    expect(isConnectorHostAllowed("https://CHATGPT.com/callback", allowed)).toBe(true);
  });

  it("rejects look-alike, sub-domain, and credential-bearing addresses", () => {
    // Tokens follow the return address, so each of these would send them elsewhere.
    for (const uri of [
      "https://chatgpt.com.evil.example/callback",
      "https://evil.chatgpt.com/callback",
      "https://evil.example/chatgpt.com",
      "https://chatgpt.com@evil.example/callback",
      "https://evil.example/?next=https://chatgpt.com/",
      "com.example.app:/callback",
      "javascript:alert(1)",
      "",
      null,
    ]) {
      expect(isConnectorHostAllowed(uri, allowed), String(uri)).toBe(false);
    }
  });

  it("allows nothing while the list is empty", () => {
    expect(isConnectorHostAllowed("https://chatgpt.com/callback", [])).toBe(false);
  });
});

describe("host input from an admin", () => {
  it("reduces a pasted address to its host", () => {
    expect(normalizeConnectorHost(" https://ChatGPT.com/connector/oauth/x ")).toBe("chatgpt.com");
    expect(normalizeConnectorHost("grok.com:443/path")).toBe("grok.com");
    expect(normalizeConnectorHost("localhost")).toBe("localhost");
  });

  it("refuses values that are not one host", () => {
    for (const value of ["", "chatgpt", "*.example.com", "a b.com", "https://", "exa_mple.com", "1.2.3.4"]) {
      expect(normalizeConnectorHost(value), value).toBeNull();
    }
  });
});

describe("connector address", () => {
  it("is offered only over HTTPS, or HTTP on this machine", () => {
    expect(connectorResourceUrl({ BETTER_AUTH_URL: "https://sastra.example.org" })).toBe(
      "https://sastra.example.org/api/mcp"
    );
    expect(connectorResourceUrl({ BETTER_AUTH_URL: "http://localhost:3243" })).toBe(
      "http://localhost:3243/api/mcp"
    );
    // A plain-HTTP LAN install must not expose tokens, and must not crash at startup.
    expect(connectorResourceUrl({ BETTER_AUTH_URL: "http://192.168.1.20:3000" })).toBeNull();
    expect(connectorResourceUrl({ BETTER_AUTH_URL: "not a url" })).toBeNull();
    expect(connectorResourceUrl({})).toBeNull();
  });
});
