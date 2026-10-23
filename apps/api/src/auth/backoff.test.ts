import { describe, expect, it } from "vitest";
import { backoffSeconds } from "./backoff";

describe("backoffSeconds", () => {
  it("lets the first four failures through", () => {
    for (const failures of [0, 1, 2, 3, 4]) expect(backoffSeconds(failures)).toBe(0);
  });

  it("pauses for a minute at the fifth failure, doubling after that", () => {
    expect(backoffSeconds(5)).toBe(60);
    expect(backoffSeconds(6)).toBe(120);
    expect(backoffSeconds(7)).toBe(240);
    expect(backoffSeconds(8)).toBe(480);
  });

  it("never pauses for more than 15 minutes", () => {
    expect(backoffSeconds(9)).toBe(900);
    expect(backoffSeconds(50)).toBe(900);
  });
});
