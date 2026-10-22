import type { IsoDate } from "./common";

/*
 * Due dates are calendar dates, not instants. The original app sent `formatISO(date)` (local time
 * plus offset) into a DATE column and got a JS Date back at server-local midnight, so users in a
 * different timezone from the server could see a due date shifted by a day.
 *
 * Rule now: a due date is a "YYYY-MM-DD" string everywhere except inside the date-picker widget,
 * which needs a Date. These two helpers are the only conversions, and both use the *local*
 * calendar fields, so the day the user clicked is the day that gets stored, in any timezone.
 */

/** The local calendar date of `date` as "YYYY-MM-DD". Never uses toISOString (that's UTC). */
export function toIsoDate(date: Date): IsoDate {
  const y = String(date.getFullYear()).padStart(4, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * A Date at local midnight for "YYYY-MM-DD". `new Date("2024-05-15")` would be UTC midnight,
 * which is still the 14th anywhere west of Greenwich.
 */
export function fromIsoDate(value: IsoDate): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) throw new RangeError(`Not a YYYY-MM-DD date: ${value}`);
  const [, y, m, d] = match;
  return new Date(Number(y), Number(m) - 1, Number(d));
}

/** First and last calendar day of a month (month is 1-12). */
export function monthRange(year: number, month: number): { from: IsoDate; to: IsoDate } {
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new RangeError(`Month must be 1-12, got ${month}`);
  }
  // Day 0 of the next month is the last day of this one; computed in UTC to avoid DST edges.
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const yyyy = String(year).padStart(4, "0");
  const mm = String(month).padStart(2, "0");
  return { from: `${yyyy}-${mm}-01`, to: `${yyyy}-${mm}-${String(lastDay).padStart(2, "0")}` };
}
