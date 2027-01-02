/** Same day and time N months later, in UTC; the last day when that month is shorter. */
export function addMonths(date: Date, months: number): Date {
  const result = new Date(date);
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate();
  result.setUTCDate(Math.min(date.getUTCDate(), lastDay));
  return result;
}

export type Period = { key: string; start: Date; end: Date };

/** The month credits and limits are counted in: from the subscription's start, or the calendar month on the Free plan. */
export function currentPeriod(subscription: { id: string; startedAt: Date; months: number } | null, now: Date): Period {
  if (!subscription) {
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    return { key: `free:${start.toISOString().slice(0, 7)}`, start, end: addMonths(start, 1) };
  }
  let index = 0;
  while (index + 1 < subscription.months && addMonths(subscription.startedAt, index + 1) <= now) index += 1;
  return { key: `${subscription.id}:${index}`, start: addMonths(subscription.startedAt, index), end: addMonths(subscription.startedAt, index + 1) };
}
