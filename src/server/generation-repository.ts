import "server-only";
import { desc, eq } from "drizzle-orm";
import { getDb } from "./db/client";
import { generationRuns } from "./db/schema";

export function listGenerationRuns(workspaceId: string) {
  return getDb().select().from(generationRuns).where(eq(generationRuns.workspaceId, workspaceId)).orderBy(desc(generationRuns.createdAt)).limit(50);
}
