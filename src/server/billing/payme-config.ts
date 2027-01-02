import "server-only";

/**
 * Payme has two products with different contracts, keys and protocols:
 * the Merchant API (developer.help.paycom.uz) and the payment page API
 * (docs.payme.uz). A merchant normally has one of them.
 */

/** "test" uses Payme's sandbox and is offered to billing administrators only. Anything but "test" or "live" switches Payme off. */
export function paymeMode(): "test" | "live" | null {
  const mode = process.env.PAYME_MODE?.trim();
  return mode === "test" || mode === "live" ? mode : null;
}

/** So'm to tiyin, in which Payme counts. Whole numbers only, so nothing is ever rounded. */
export function toTiyin(amountUzs: number): number {
  const tiyin = amountUzs * 100;
  if (!Number.isSafeInteger(amountUzs) || amountUzs <= 0 || !Number.isSafeInteger(tiyin)) throw new Error("The amount is not a whole number of so'm.");
  return tiyin;
}

/** Address of this site for links that leave it. Null if it is not set to one that others can open safely. */
export function siteUrl(path: string): string | null {
  const url = URL.parse(path, process.env.NEXT_PUBLIC_APP_URL?.trim() || undefined);
  return url && (url.protocol === "https:" || (paymeMode() === "test" && url.hostname === "localhost")) ? url.href : null;
}
