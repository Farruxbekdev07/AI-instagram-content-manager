import { NextResponse } from "next/server";
import { z } from "zod";
import { toScript, toSrt } from "@/features/stories/story-format";
import { getEpisode } from "@/server/story-repository";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

export async function GET(request: Request, { params }: { params: Promise<{ episodeId: string }> }) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const id = z.string().uuid().safeParse((await params).episodeId);
  const format = z.enum(["txt", "srt"]).safeParse(new URL(request.url).searchParams.get("format") ?? "txt");
  if (!format.success) return NextResponse.json({ error: "Unknown format." }, { status: 400 });
  // Scoped by the session's workspace: another workspace's episode does not exist here.
  const found = id.success ? await getEpisode(context.workspace.id, id.data) : null;
  if (!found) return NextResponse.json({ error: "Episode not found." }, { status: 404 });
  const { series, episode } = found;
  return new NextResponse(format.data === "srt" ? toSrt(episode.scenes) : toScript(series, episode), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      // Built from numbers only, so nothing a user typed reaches the header.
      "Content-Disposition": `attachment; filename="episode-${episode.number}.${format.data}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
