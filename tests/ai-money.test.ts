import { describe, expect, it } from "vitest";
import { formatPriceMicros, parsePriceMicros, toFixedInteger, toQuantity, totalMicros } from "@/server/ai/money";

const line = (quantity: number, microsPerUnit: string) => ({ quantity: toQuantity(quantity), price: parsePriceMicros(microsPerUnit) });

describe("money arithmetic", () => {
  it("reads decimals exactly, including exponent notation", () => {
    expect(toFixedInteger(1.005, 6, "down")).toBe(BigInt(1_005_000)); // 1.005 * 1e6 is 1004999.99... in floating point
    expect(toFixedInteger("0.1", 12)).toBe(BigInt("100000000000"));
    expect(toFixedInteger(1.6e-7, 12)).toBe(BigInt(160_000));
    expect(toFixedInteger(1e21, 0)).toBe(BigInt("1000000000000000000000"));
  });

  it("rounds extra digits in the stated direction and refuses bad values", () => {
    expect(toFixedInteger("0.0000015", 6)).toBe(BigInt(2));
    expect(toFixedInteger("0.0000015", 6, "down")).toBe(BigInt(1));
    for (const value of [-1, Number.NaN, Number.POSITIVE_INFINITY, "", "1,5"]) expect(() => toFixedInteger(value, 6)).toThrow(RangeError);
  });

  it("round-trips the stored form, including what PostgreSQL returns", () => {
    for (const stored of ["0.000000", "0.300000", "100000.000000", "999999999999999999.999999"]) expect(formatPriceMicros(parsePriceMicros(stored))).toBe(stored);
  });

  it("does not add a micro-dollar for binary noise", () => {
    // In floating point 70 * 0.1 is 7.000000000000001, which rounds up to 8.
    expect(totalMicros([line(70, "0.1")])).toBe(7);
    expect(totalMicros([line(0.1 + 0.2, "10")])).toBe(3);
  });

  it("handles fractional quantities and sub-micro prices, rounding up once", () => {
    expect(totalMicros([line(12.345, "100000")])).toBe(1_234_500);
    expect(totalMicros([line(1_000_001, "0.3")])).toBe(300_001);
    expect(totalMicros([line(1, "0.4"), line(1, "0.4")])).toBe(1);
    expect(totalMicros([line(0.000001, "0.000001")])).toBe(1);
    expect(totalMicros([line(0, "5")])).toBe(0);
  });

  it("refuses a total too large to store exactly", () => {
    expect(() => totalMicros([line(1e12, "1000000")])).toThrow(RangeError);
  });
});
