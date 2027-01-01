import { NextResponse } from "next/server";
import { z } from "zod";
import { listVideoEdits } from "@/server/video-edit";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

/** Polled by the edit page while a trimmed copy is being made. */
export async function GET(_request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const id = z.string().uuid().safeParse((await params).assetId);
  return NextResponse.json({ edits: id.success ? await listVideoEdits(context.workspace.id, id.data) : [] }, { headers: { "Cache-Control": "no-store" } });
}
