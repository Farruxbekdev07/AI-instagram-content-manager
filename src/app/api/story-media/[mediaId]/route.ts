import { NextResponse } from "next/server";
import { z } from "zod";
import { findUploadedMedia } from "@/server/story-media";
import { createPresignedObjectUrl, getObjectStorageConfig } from "@/server/video-storage";
import { resolveApiWorkspaceContext } from "@/server/workspace-context";

/** Preview of a scene's file through a short-lived link to private storage. */
export async function GET(_request: Request, { params }: { params: Promise<{ mediaId: string }> }) {
  const context = await resolveApiWorkspaceContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const id = z.string().uuid().safeParse((await params).mediaId);
  const [media] = id.success ? await findUploadedMedia(context.workspace.id, [id.data]) : [];
  if (!media) return NextResponse.json({ error: "File not found." }, { status: 404 });
  return NextResponse.redirect(createPresignedObjectUrl(getObjectStorageConfig(), { key: media.storageKey, method: "GET", expiresSeconds: 300 }), { headers: { "Cache-Control": "no-store" } });
}
