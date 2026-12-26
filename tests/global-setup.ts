import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

/** Applies the migrations once, before the database integration tests. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    // CI must never silently skip the quota and concurrency tests.
    if (process.env.CI) throw new Error("TEST_DATABASE_URL is required in CI.");
    return;
  }
  const client = postgres(url, { max: 1, onnotice: () => undefined });
  try {
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
  } finally {
    await client.end();
  }
}
