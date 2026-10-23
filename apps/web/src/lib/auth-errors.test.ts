import { describe, expect, it } from "vitest";
import { authErrorMessage } from "./auth-errors";

describe("authErrorMessage", () => {
  it("uses our wording for known codes", () => {
    expect(authErrorMessage({ code: "INVALID_BACKUP_CODE", status: 401 })).toMatch(/recovery code/);
  });

  it("shows the server's wait time when sign-in is paused", () => {
    const message = "Too many failed attempts. Try again in 2 minutes, or reset your password.";
    expect(authErrorMessage({ code: "SIGN_IN_PAUSED", message, status: 429 })).toBe(message);
  });

  it("has a generic message for other rate limits", () => {
    expect(authErrorMessage({ status: 429 })).toMatch(/wait a moment/);
  });

  it("falls back to the server's message, then a generic one", () => {
    expect(authErrorMessage({ message: "Invalid email or password", status: 401 })).toBe(
      "Invalid email or password",
    );
    expect(authErrorMessage({ status: 500 })).toBe("Something went wrong. Please try again.");
  });
});
