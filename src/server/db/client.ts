import "server-only";
import postgres from "postgres";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import * as schema from "./schema";

type Database = PostgresJsDatabase<typeof schema>;
/** Inside a transaction use only this: production has one connection, so `getDb()` there would wait forever. */
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type DatabaseCache = typeof globalThis & { __aiInstagramSql?: ReturnType<typeof postgres> };

export function getDb(): Database {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is required. Configure Neon and add the pooled URL to .env.local.");
  }

  const cache = globalThis as DatabaseCache;
  const client = cache.__aiInstagramSql ?? postgres(connectionString, {
    max: process.env.NODE_ENV === "production" ? 1 : 5,
    idle_timeout: 20,
    connect_timeout: 10,
    prepare: false,
  });

  // Reuse one client per server runtime in every environment. Creating a new
  // pool on each getDb() call can leak connections and exhaust the DB limit.
  cache.__aiInstagramSql = client;

  return drizzle(client, { schema });
}
