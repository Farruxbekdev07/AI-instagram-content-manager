import { NextResponse } from "next/server";
import { listVideoJobs } from "@/server/video-generation";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

/** Polled by the generation page. The workspace comes from the session only. */
export async function GET() {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  return NextResponse.json({ jobs: await listVideoJobs(context.workspace.id) }, { headers: { "Cache-Control": "no-store" } });
}
