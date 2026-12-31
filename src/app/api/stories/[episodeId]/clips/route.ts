import { NextResponse } from "next/server";
import { z } from "zod";
import { listSceneClips } from "@/server/scene-clips";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

/** Polled by the episode page while scene clips are being generated. */
export async function GET(_request: Request, { params }: { params: Promise<{ episodeId: string }> }) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const id = z.string().uuid().safeParse((await params).episodeId);
  return NextResponse.json({ clips: id.success ? await listSceneClips(context.workspace.id, id.data) : [] }, { headers: { "Cache-Control": "no-store" } });
}
