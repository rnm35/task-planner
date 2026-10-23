import { describe, expect, it } from "vitest";
import { generateInviteToken, hashInviteToken, inviteUrl } from "./invite-tokens";

describe("invite tokens", () => {
  it("are 43 URL-safe characters (32 random bytes) and never repeat", () => {
    const tokens = Array.from({ length: 1000 }, generateInviteToken);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(new Set(tokens).size).toBe(tokens.length);
  });

  it("are stored as a SHA-256 hash that doesn't contain the token", () => {
    const token = generateInviteToken();
    const hash = hashInviteToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashInviteToken(token));
    expect(hash).not.toContain(token);
  });

  it("travel in the URL fragment, which browsers never send to the server", () => {
    const url = new URL(inviteUrl("https://tasks.example.com", "abc"));
    expect(url.pathname).toBe("/invite");
    expect(url.search).toBe("");
    expect(url.hash).toBe("#abc");
  });
});
