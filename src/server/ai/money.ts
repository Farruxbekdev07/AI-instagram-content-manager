/**
 * Exact money arithmetic on whole numbers. Amounts are read from their decimal
 * form, never multiplied as floating point, where 3 x 0.1 is more than 0.3.
 */
const SCALE = 6;
const unitsPerOne = BigInt(10) ** BigInt(SCALE);
const zero = BigInt(0);
const one = BigInt(1);

/**
 * `value x 10^shift` as a whole number. Digits beyond that are rounded up, or
 * dropped when `round` is "down". Negative and non-finite values are refused.
 */
export function toFixedInteger(value: number | string, shift: number, round: "up" | "down" = "up"): bigint {
  const match = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(String(value));
  if (!match) throw new RangeError("Expected a non-negative decimal number.");
  const [, whole, fraction = "", exponent = "0"] = match;
  const digits = BigInt(whole + fraction);
  const power = Number(exponent) - fraction.length + shift;
  if (power >= 0) return digits * BigInt(10) ** BigInt(power);
  const divisor = BigInt(10) ** BigInt(-power);
  return digits / divisor + (round === "up" && digits % divisor !== zero ? one : zero);
}

/** A price in micro-dollars per unit, held in millionths, as `numeric(24, 6)` text. */
export function formatPriceMicros(price: bigint): string {
  return `${price / unitsPerOne}.${String(price % unitsPerOne).padStart(SCALE, "0")}`;
}

export const parsePriceMicros = (stored: string) => toFixedInteger(stored, SCALE);

/** A measured quantity in millionths. Binary noise (0.1 + 0.2) is removed first. */
export const toQuantity = (quantity: number) => toFixedInteger(Number(quantity.toPrecision(15)), SCALE);

/** Whole micro-dollars for the summed lines, rounded up once. */
export function totalMicros(lines: ReadonlyArray<{ quantity: bigint; price: bigint }>): number {
  const sum = lines.reduce((total, line) => total + line.quantity * line.price, zero);
  const divisor = unitsPerOne * unitsPerOne;
  const micros = Number(sum / divisor + (sum % divisor === zero ? zero : one));
  if (!Number.isSafeInteger(micros)) throw new RangeError("Cost is too large to record.");
  return micros;
}
