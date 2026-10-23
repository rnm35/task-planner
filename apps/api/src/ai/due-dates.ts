import { WEEKDAYS, type DueExpression } from "@taskplanner/shared";
import { addDays } from "../db/sample-data";

/*
 * Turns the model's reading of a due date ("next Friday") into a calendar date. Pure calendar
 * arithmetic on "YYYY-MM-DD" strings: deterministic, unit-tested, and independent of the
 * server's timezone, because `today` is the caller's own local date.
 */

/** 0 = Monday ... 6 = Sunday, for a "YYYY-MM-DD" date. */
export function weekdayIndex(date: string): number {
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  // getUTCDay: 0 = Sunday. Shift so the week starts on Monday.
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

export function weekdayName(date: string): string {
  const name = WEEKDAYS[weekdayIndex(date)] ?? "monday";
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function isRealDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [y = 0, m = 1, d = 1] = date.split("-").map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return (
    parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d
  );
}

/** Furthest ahead a relative expression may reach; beyond this it is more likely a misreading. */
const MAX_DAYS_AHEAD = 5 * 366;

/**
 * The due date `due` means, seen from `today`, or null for no (or no sensible) date. Dates in
 * the past are allowed only when written out explicitly ("2026-01-05"), since someone may be
 * recording overdue work; relative expressions never point backwards.
 */
export function resolveDue(due: DueExpression, today: string): string | null {
  switch (due.kind) {
    case "none":
      return null;
    case "date":
      return isRealDate(due.date) ? due.date : null;
    case "in_days":
      return due.days >= 0 && due.days <= MAX_DAYS_AHEAD ? addDays(today, due.days) : null;
    case "weekday": {
      const target = WEEKDAYS.indexOf(due.weekday);
      const current = weekdayIndex(today);
      if (due.week === "this") {
        // The soonest such day after today (Friday on a Friday means a week later).
        const ahead = (target - current + 7) % 7 || 7;
        return addDays(today, ahead);
      }
      // That weekday in the following Monday-start week.
      const nextMonday = addDays(today, 7 - current);
      return addDays(nextMonday, target);
    }
    case "end_of_month": {
      if (due.monthsAhead < 0 || due.monthsAhead > 60) return null;
      const [y = 0, m = 1] = today.split("-").map(Number);
      // Day 0 of the month after the target month is the target month's last day.
      const last = new Date(Date.UTC(y, m + due.monthsAhead, 0));
      return last.toISOString().slice(0, 10);
    }
  }
}
