import { NextResponse } from "next/server";
import { z } from "zod";
import { listReels } from "@/server/reels/service";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

/** Polled by the episode page while a Reel is being made. */
export async function GET(_request: Request, { params }: { params: Promise<{ episodeId: string }> }) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const id = z.string().uuid().safeParse((await params).episodeId);
  return NextResponse.json({ reels: id.success ? await listReels(context.workspace.id, id.data) : [] }, { headers: { "Cache-Control": "no-store" } });
}
