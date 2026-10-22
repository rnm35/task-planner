import { afterEach, describe, expect, it } from "vitest";
import { fromIsoDate, monthRange, toIsoDate } from "./dates";

// Regression tests: due dates must not shift by a day depending on the timezone.
// Node re-reads process.env.TZ on change, so each case really runs in that zone.
const ZONES = [
  "UTC",
  "America/Los_Angeles",
  "Asia/Kolkata",
  "Pacific/Kiritimati",
  "Pacific/Pago_Pago",
];
const originalTz = process.env.TZ;

afterEach(() => {
  process.env.TZ = originalTz;
});

describe.each(ZONES)("date helpers in %s", (zone) => {
  it("round-trips a date the user picked", () => {
    process.env.TZ = zone;
    const picked = new Date(2024, 4, 15); // what a date picker gives: local midnight, 15 May
    expect(toIsoDate(picked)).toBe("2024-05-15");
    expect(toIsoDate(fromIsoDate("2024-05-15"))).toBe("2024-05-15");
  });

  it("parses to the same local calendar day", () => {
    process.env.TZ = zone;
    const date = fromIsoDate("2024-12-31");
    expect([date.getFullYear(), date.getMonth(), date.getDate()]).toEqual([2024, 11, 31]);
  });

  it("uses local fields even late in the evening", () => {
    process.env.TZ = zone;
    // West of UTC, 23:30 local on 15 May is already 16 May in UTC; toISOString would say the 16th.
    expect(toIsoDate(new Date(2024, 4, 15, 23, 30))).toBe("2024-05-15");
  });
});

describe("fromIsoDate", () => {
  it("rejects malformed input", () => {
    expect(() => fromIsoDate("2024-5-1")).toThrow(RangeError);
    expect(() => fromIsoDate("2024-05-15T00:00:00Z")).toThrow(RangeError);
  });
});

describe("monthRange", () => {
  it("handles month lengths and leap years", () => {
    expect(monthRange(2024, 2)).toEqual({ from: "2024-02-01", to: "2024-02-29" });
    expect(monthRange(2023, 2)).toEqual({ from: "2023-02-01", to: "2023-02-28" });
    expect(monthRange(2024, 4)).toEqual({ from: "2024-04-01", to: "2024-04-30" });
    expect(monthRange(2024, 12)).toEqual({ from: "2024-12-01", to: "2024-12-31" });
  });

  it("rejects invalid months", () => {
    expect(() => monthRange(2024, 0)).toThrow(RangeError);
    expect(() => monthRange(2024, 13)).toThrow(RangeError);
  });
});
