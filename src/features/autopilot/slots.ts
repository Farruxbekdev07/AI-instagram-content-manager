import { addDays, fromLocal, toLocal } from "@/features/calendar/time";

/** When videos go out. Shared by the browser and the server. */
export type Rhythm = { /** 1 is Monday, 7 is Sunday. */ weekdays: number[]; /** "18:00" */ postTime: string };

const weekdayOf = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() || 7;

/** Every posting time after `from` and up to `until`, in order. */
export function postingTimes({ weekdays, postTime }: Rhythm, timeZone: string, from: Date, until: Date): Date[] {
  const times: Date[] = [];
  const last = toLocal(until, timeZone).slice(0, 10);
  for (let day = toLocal(from, timeZone).slice(0, 10); day <= last; day = addDays(day, 1)) {
    if (!weekdays.includes(weekdayOf(day))) continue;
    // Where the clocks skip this time, the post goes out an hour later that day.
    const at = fromLocal(`${day}T${postTime}`, timeZone) ?? fromLocal(`${day}T${String(Math.min(23, Number(postTime.slice(0, 2)) + 1)).padStart(2, "0")}${postTime.slice(2)}`, timeZone);
    if (at && at > from && at <= until) times.push(at);
  }
  return times;
}
