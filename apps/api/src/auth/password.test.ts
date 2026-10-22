import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password";

describe("password hashing", () => {
  it("produces an Argon2id PHC string with OWASP parameters and a random salt", async () => {
    const a = await hashPassword("correct horse battery staple");
    const b = await hashPassword("correct horse battery staple");
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{22}\$[A-Za-z0-9+/]{43}$/);
    // Same password, different salt → different hash, so equal passwords aren't visible in the DB.
    expect(a).not.toBe(b);
    expect(a).not.toContain("horse");
  });

  it("verifies the right password and rejects a wrong one", async () => {
    const stored = await hashPassword("correct horse battery staple");
    await expect(
      verifyPassword({ hash: stored, password: "correct horse battery staple" }),
    ).resolves.toBe(true);
    await expect(
      verifyPassword({ hash: stored, password: "Correct horse battery staple" }),
    ).resolves.toBe(false);
  });

  it("treats a malformed stored hash as a failed check, not a crash", async () => {
    await expect(verifyPassword({ hash: "not-a-hash", password: "anything" })).resolves.toBe(false);
  });
});
