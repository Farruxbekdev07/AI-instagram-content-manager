import { describe, expect, it } from "vitest";
import { addDays, addMonths, dayStart, fromLocal, isDay, isMonth, isTimeZone, monthDays, toLocal } from "@/features/calendar/time";

describe("calendar times", () => {
  it("turns a local time into a moment and back", () => {
    expect(fromLocal("2027-01-31T09:30", "Asia/Tashkent")!.toISOString()).toBe("2027-01-31T04:30:00.000Z");
    expect(toLocal(new Date("2027-01-31T20:00:00Z"), "Asia/Tashkent")).toBe("2027-02-01T01:00");
    for (const zone of ["Asia/Tashkent", "America/New_York", "Pacific/Auckland", "Asia/Kolkata"]) for (const local of ["2027-03-28T12:00", "2027-07-01T00:00", "2027-12-31T23:59"]) expect(toLocal(fromLocal(local, zone)!, zone)).toBe(local);
  });

  it("handles the change of clocks", () => {
    // Berlin skips 02:00 to 03:00 on 28 March 2027 and repeats it on 31 October.
    expect(fromLocal("2027-03-28T02:30", "Europe/Berlin")).toBeNull();
    expect(fromLocal("2027-03-28T01:59", "Europe/Berlin")!.toISOString()).toBe("2027-03-28T00:59:00.000Z");
    expect(fromLocal("2027-03-28T03:00", "Europe/Berlin")!.toISOString()).toBe("2027-03-28T01:00:00.000Z");
    expect(toLocal(fromLocal("2027-10-31T02:30", "Europe/Berlin")!, "Europe/Berlin")).toBe("2027-10-31T02:30");
    // Cairo starts summer time at midnight.
    expect(toLocal(dayStart("2027-04-30", "Africa/Cairo"), "Africa/Cairo")).toBe("2027-04-30T01:00");
  });

  it("refuses what is not a time", () => {
    for (const value of ["", "2027-02-30T10:00", "2027-01-01T25:00", "2027-01-01", "tomorrow"]) expect(fromLocal(value, "Asia/Tashkent"), value).toBeNull();
    expect([isDay("2027-02-28"), isDay("2027-02-30"), isDay("x")]).toEqual([true, false, false]);
    expect([isMonth("2027-12"), isMonth("2027-13"), isMonth("")]).toEqual([true, false, false]);
    expect([isTimeZone("Asia/Tashkent"), isTimeZone("Mars/Base"), isTimeZone("")]).toEqual([true, false, false]);
  });

  it("covers a month with whole weeks from Monday", () => {
    const january = monthDays("2027-01");
    expect([january[0], january.at(-1), january.length]).toEqual(["2026-12-28", "2027-01-31", 35]);
    const february = monthDays("2027-02");
    expect([february[0], february.at(-1), february.length]).toEqual(["2027-02-01", "2027-02-28", 28]);
    expect([addMonths("2027-01", -1), addMonths("2027-12", 1), addDays("2027-12-31", 1)]).toEqual(["2026-12", "2028-01", "2028-01-01"]);
  });
});
