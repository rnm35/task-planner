import { describe, expect, it } from "vitest";
import {
  recoveryCodeSchema,
  resetPasswordFormSchema,
  signUpBodySchema,
  totpCodeSchema,
} from "./auth";

describe("signUpBodySchema", () => {
  it("enforces the password length policy without composition rules", () => {
    const base = { name: "Ada", email: "ada@example.test" };
    expect(signUpBodySchema.safeParse({ ...base, password: "all lowercase words" }).success).toBe(
      true,
    );
    expect(signUpBodySchema.safeParse({ ...base, password: "short" }).success).toBe(false);
    expect(signUpBodySchema.safeParse({ ...base, password: "x".repeat(129) }).success).toBe(false);
  });
});

describe("totpCodeSchema", () => {
  it("accepts 6 digits, tolerating spaces", () => {
    expect(totpCodeSchema.parse("123456")).toBe("123456");
    expect(totpCodeSchema.parse(" 123 456 ")).toBe("123456");
  });

  it.each(["12345", "1234567", "12345a", ""])("rejects %j", (value) => {
    expect(totpCodeSchema.safeParse(value).success).toBe(false);
  });
});

describe("recoveryCodeSchema", () => {
  it("accepts the generated format and trims whitespace", () => {
    expect(recoveryCodeSchema.parse("  aB3dE-9xYz1 ")).toBe("aB3dE-9xYz1");
  });

  it.each(["aB3dE9xYz1", "aB3d-9xYz1", "aB3dE-9xYz1!", "123456"])("rejects %j", (value) => {
    expect(recoveryCodeSchema.safeParse(value).success).toBe(false);
  });
});

describe("resetPasswordFormSchema", () => {
  it("applies the password policy and requires both entries to match", () => {
    const ok = { password: "a long enough phrase", confirmPassword: "a long enough phrase" };
    expect(resetPasswordFormSchema.safeParse(ok).success).toBe(true);
    expect(resetPasswordFormSchema.safeParse({ ...ok, confirmPassword: "different" }).success).toBe(
      false,
    );
    expect(
      resetPasswordFormSchema.safeParse({ password: "short", confirmPassword: "short" }).success,
    ).toBe(false);
  });
});
