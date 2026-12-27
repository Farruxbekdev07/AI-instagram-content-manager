/**
 * PostgreSQL "undefined_table". Code is deployed before migrations are applied in
 * some environments, so features backed by a new table must tolerate its absence.
 */
export function isMissingTable(error: unknown): boolean {
  const source = error as { code?: unknown; cause?: { code?: unknown } | null } | null;
  return source?.code === "42P01" || source?.cause?.code === "42P01";
}
