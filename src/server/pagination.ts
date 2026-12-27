export const PAGE_SIZE = 20;

/** Reads `?page=`; anything unusable is page 1. Capped so offsets stay cheap. */
export function parsePage(value: string | string[] | undefined): number {
  const page = Number(Array.isArray(value) ? value[0] : value);
  return Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1;
}

/** Fetch one row more than a page to learn whether another page exists. */
export const pageQuery = (page: number) => ({ limit: PAGE_SIZE + 1, offset: (page - 1) * PAGE_SIZE });
export const pageSlice = <T>(rows: T[]) => ({ items: rows.slice(0, PAGE_SIZE), hasNext: rows.length > PAGE_SIZE });
