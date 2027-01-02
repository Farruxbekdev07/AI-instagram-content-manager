/** Times are stored as moments and shown in the workspace's time zone. Days are "2027-01-31", months "2027-01". */

export const DEFAULT_TIME_ZONE = "Asia/Tashkent";

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return value.length <= 64;
  } catch {
    return false;
  }
}

const two = (value: number) => String(value).padStart(2, "0");

/** "2027-01-31T09:30", as a date and time field holds it. */
export function toLocal(moment: Date, timeZone: string): string {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(moment).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Null for a time that does not exist: malformed, or skipped when clocks go forward. */
export function fromLocal(local: string, timeZone: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  const wall = Date.parse(`${local}:00Z`);
  if (Number.isNaN(wall)) return null;
  // The offset is looked up near the moment; the second guess corrects a change of clocks in between.
  const offsetAt = (ms: number) => Date.parse(`${toLocal(new Date(ms), timeZone)}:00Z`) - ms;
  const first = wall - offsetAt(wall);
  return [first, wall - offsetAt(first)].map((ms) => new Date(ms)).find((moment) => toLocal(moment, timeZone) === local) ?? null;
}

export const isDay = (value: string) => /^20\d{2}-\d{2}-\d{2}$/.test(value) && addDays(value, 0) === value;
export const isMonth = (value: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "";
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function addMonths(month: string, months: number): string {
  const [year, number] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, number - 1 + months, 1));
  return `${date.getUTCFullYear()}-${two(date.getUTCMonth() + 1)}`;
}

/** Whole weeks from Monday that cover the month. */
export function monthDays(month: string): string[] {
  const first = `${month}-01`;
  const start = addDays(first, -((new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7));
  const end = `${addMonths(month, 1)}-01`;
  const days: string[] = [];
  for (let day = start; day < end || days.length % 7; day = addDays(day, 1)) days.push(day);
  return days;
}

/** The first moment of a day. Where midnight is skipped, the day starts an hour later. */
export const dayStart = (day: string, timeZone: string) => fromLocal(`${day}T00:00`, timeZone) ?? fromLocal(`${day}T01:00`, timeZone) ?? new Date(`${day}T00:00:00Z`);
