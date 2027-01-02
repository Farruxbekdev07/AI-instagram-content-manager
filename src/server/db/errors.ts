/**
 * PostgreSQL "undefined_table" or "undefined_column". Code is deployed before migrations are applied in
 * some environments, so features backed by a new table or column must tolerate its absence.
 */
export function isMissingTable(error: unknown): boolean {
  const source = error as { code?: unknown; cause?: { code?: unknown } | null } | null;
  return [source?.code, source?.cause?.code].some((code) => code === "42P01" || code === "42703");
}
