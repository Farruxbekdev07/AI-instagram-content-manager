import { NextResponse } from "next/server";
import { z } from "zod";
import { listPublications } from "@/server/publishing/service";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

/** Polled by the publish page while a video is being posted. */
export async function GET(_request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const id = z.string().uuid().safeParse((await params).assetId);
  return NextResponse.json({ publications: id.success ? await listPublications(context.workspace.id, id.data) : [] }, { headers: { "Cache-Control": "no-store" } });
}
