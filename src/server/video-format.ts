export type SupportedVideoContentType = "video/mp4" | "video/quicktime" | "video/webm";

const mp4Brands = new Set(["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "MSNV"]);
const quickTimeBrands = new Set(["qt  "]);

/**
 * Validate container signatures from the actual object bytes, not its filename
 * or client-supplied Content-Type. Requires the first 12 bytes of the object.
 */
export function matchesVideoSignature(bytes: Uint8Array, contentType: SupportedVideoContentType): boolean {
  if (bytes.byteLength < 12) return false;

  if (contentType === "video/webm") {
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  }

  // ISO Base Media File Format / QuickTime: box size followed by "ftyp".
  if (bytes[4] !== 0x66 || bytes[5] !== 0x74 || bytes[6] !== 0x79 || bytes[7] !== 0x70) {
    return false;
  }

  const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (contentType === "video/quicktime") return quickTimeBrands.has(brand);
  return mp4Brands.has(brand);
}
