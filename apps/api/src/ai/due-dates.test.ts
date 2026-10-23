import { describe, expect, it } from "vitest";
import { resolveDue, weekdayIndex, weekdayName } from "./due-dates";

// 2026-10-23 is a Friday.
const FRIDAY = "2026-10-23";
const WEDNESDAY = "2026-10-21";

describe("weekday helpers", () => {
  it("knows the day of the week (Monday = 0)", () => {
    expect(weekdayIndex("2026-10-19")).toBe(0);
    expect(weekdayIndex(FRIDAY)).toBe(4);
    expect(weekdayIndex("2026-10-25")).toBe(6);
    expect(weekdayName(FRIDAY)).toBe("Friday");
  });
});

describe("resolveDue", () => {
  it("handles no date, explicit dates, and rejects impossible ones", () => {
    expect(resolveDue({ kind: "none" }, FRIDAY)).toBeNull();
    expect(resolveDue({ kind: "date", date: "2026-11-05" }, FRIDAY)).toBe("2026-11-05");
    expect(resolveDue({ kind: "date", date: "2026-02-30" }, FRIDAY)).toBeNull();
    expect(resolveDue({ kind: "date", date: "next week" }, FRIDAY)).toBeNull();
  });

  it("counts days forward: today, tomorrow, in two weeks, across a year end", () => {
    expect(resolveDue({ kind: "in_days", days: 0 }, FRIDAY)).toBe(FRIDAY);
    expect(resolveDue({ kind: "in_days", days: 1 }, FRIDAY)).toBe("2026-10-24");
    expect(resolveDue({ kind: "in_days", days: 14 }, FRIDAY)).toBe("2026-11-06");
    expect(resolveDue({ kind: "in_days", days: 3 }, "2026-12-30")).toBe("2027-01-02");
  });

  it("never points a relative date backwards or absurdly far ahead", () => {
    expect(resolveDue({ kind: "in_days", days: -1 }, FRIDAY)).toBeNull();
    expect(resolveDue({ kind: "in_days", days: 10_000 }, FRIDAY)).toBeNull();
  });

  it("'Friday' / 'this Friday' is the soonest one after today", () => {
    const friday = { kind: "weekday", weekday: "friday", week: "this" } as const;
    expect(resolveDue(friday, WEDNESDAY)).toBe("2026-10-23");
    // Said on a Friday, it means a week later, not today.
    expect(resolveDue(friday, FRIDAY)).toBe("2026-10-30");
    const monday = { kind: "weekday", weekday: "monday", week: "this" } as const;
    expect(resolveDue(monday, FRIDAY)).toBe("2026-10-26");
  });

  it("'next Friday' is the Friday of the following Monday-start week", () => {
    const nextFriday = { kind: "weekday", weekday: "friday", week: "next" } as const;
    expect(resolveDue(nextFriday, WEDNESDAY)).toBe("2026-10-30");
    expect(resolveDue(nextFriday, FRIDAY)).toBe("2026-10-30");
    // From a Sunday, next week starts tomorrow.
    expect(resolveDue(nextFriday, "2026-10-25")).toBe("2026-10-30");
    const nextMonday = { kind: "weekday", weekday: "monday", week: "next" } as const;
    expect(resolveDue(nextMonday, FRIDAY)).toBe("2026-10-26");
  });

  it("end of this month and next, including February in a leap year", () => {
    expect(resolveDue({ kind: "end_of_month", monthsAhead: 0 }, FRIDAY)).toBe("2026-10-31");
    expect(resolveDue({ kind: "end_of_month", monthsAhead: 1 }, FRIDAY)).toBe("2026-11-30");
    expect(resolveDue({ kind: "end_of_month", monthsAhead: 0 }, "2028-02-10")).toBe("2028-02-29");
    expect(resolveDue({ kind: "end_of_month", monthsAhead: 3 }, "2026-11-15")).toBe("2027-02-28");
    expect(resolveDue({ kind: "end_of_month", monthsAhead: -1 }, FRIDAY)).toBeNull();
  });
});
