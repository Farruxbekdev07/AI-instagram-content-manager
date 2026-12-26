import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/server/db/client";
import { logger } from "@/server/logger";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const timeoutMs = 3000;
/** The endpoint is public, so the database is probed at most this often per instance. */
const cacheMs = 10_000;
let cached: { at: number; healthy: Promise<boolean> } | null = null;

async function probe(): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      getDb().execute(sql`select 1`),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), timeoutMs); }),
    ]);
    return true;
  } catch (error) {
    logger.error("health_check_failed", error);
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function GET() {
  if (!cached || Date.now() - cached.at >= cacheMs) cached = { at: Date.now(), healthy: probe() };
  const healthy = await cached.healthy;
  return NextResponse.json(
    { status: healthy ? "ok" : "unavailable" },
    { status: healthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
