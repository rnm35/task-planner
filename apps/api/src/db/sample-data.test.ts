import { describe, expect, it } from "vitest";
import { addDays, daysBetween } from "./sample-data";

describe("calendar-date arithmetic", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2024-05-15", 0)).toBe("2024-05-15");
    expect(addDays("2024-05-31", 1)).toBe("2024-06-01");
    expect(addDays("2024-12-31", 1)).toBe("2025-01-01");
    expect(addDays("2024-03-01", -1)).toBe("2024-02-29"); // leap year
  });

  it("counts days between dates, across a daylight-saving change", () => {
    expect(daysBetween("2024-05-15", "2024-05-24")).toBe(9);
    expect(daysBetween("2024-03-30", "2024-04-01")).toBe(2); // EU clocks go forward 31 March
    expect(daysBetween("2026-10-23", "2024-05-15")).toBe(-891);
  });

  it("round-trips", () => {
    expect(addDays("2024-05-15", daysBetween("2024-05-15", "2026-10-23"))).toBe("2026-10-23");
  });
});
