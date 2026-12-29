import { VideoGenerator } from "@/features/video-generation/video-generator";
import { logger } from "@/server/logger";
import { listVideoJobs, videoGenerationStatus } from "@/server/video-generation";
import { resolveWorkspaceContext } from "@/server/workspace-context";

export default async function VideoGenerationPage() {
  const { workspace } = await resolveWorkspaceContext();
  const status = videoGenerationStatus();
  if (!status.ready) logger.warn("video_generation_not_configured", { missing: status.missing.join(", ") });
  const jobs = await listVideoJobs(workspace.id);
  return (
    <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
      <h1 className="text-2xl font-semibold tracking-tight">Video generation</h1>
      <p className="mb-6 mt-1 text-sm text-muted">Create a short clip from a text prompt. Finished videos are saved to your private video library.</p>
      {status.ready
        ? <VideoGenerator durations={status.durations} resolutions={status.resolutions} aspectRatios={status.aspectRatios} acceptsImage={status.acceptsImage} initialJobs={jobs} />
        : <p role="status" className="rounded-2xl border border-line bg-white p-6 text-sm text-muted">Video generation is not set up on this server yet.</p>}
    </div>
  );
}
