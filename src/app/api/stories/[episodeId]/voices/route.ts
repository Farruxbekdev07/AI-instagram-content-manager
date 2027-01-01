import { NextResponse } from "next/server";
import { z } from "zod";
import { listSceneVoices } from "@/server/scene-voices";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

/** Polled by the episode page while voice-overs are being generated. */
export async function GET(_request: Request, { params }: { params: Promise<{ episodeId: string }> }) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const id = z.string().uuid().safeParse((await params).episodeId);
  return NextResponse.json({ voices: id.success ? await listSceneVoices(context.workspace.id, id.data) : [] }, { headers: { "Cache-Control": "no-store" } });
}
