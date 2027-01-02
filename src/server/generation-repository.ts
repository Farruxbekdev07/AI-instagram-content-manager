import "server-only";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { ABANDONED_RUN_CATEGORY, STALE_RUN_AFTER_MS } from "./ai/generation-limits";
import { settleTextCredits } from "./billing/credits";
import { getDb } from "./db/client";
import { generationRuns } from "./db/schema";

/** Closes runs whose request was killed before it could record an outcome, and returns their credits. */
export async function failStaleRuns(workspaceId: string, now = Date.now()) {
  await getDb()
    .update(generationRuns)
    .set({ status: "failed", errorCategory: ABANDONED_RUN_CATEGORY })
    .where(and(
      eq(generationRuns.workspaceId, workspaceId),
      inArray(generationRuns.status, ["queued", "running"]),
      lt(generationRuns.createdAt, new Date(now - STALE_RUN_AFTER_MS)),
    ));
  await settleTextCredits(workspaceId);
}

export async function listGenerationRuns(workspaceId: string) {
  await failStaleRuns(workspaceId);
  return getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, workspaceId)).orderBy(desc(generationRuns.createdAt)).limit(50);
}
