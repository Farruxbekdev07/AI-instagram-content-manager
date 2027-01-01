import "server-only";

/** Where jobs are sent to run. Only this file and `trigger/` know the runner. */
export type JobQueue = {
  isConfigured(): boolean;
  dispatch(job: { id: string; workspaceId: string; dispatches: number }): Promise<string>;
  cancel(runId: string): Promise<void>;
};

export const triggerQueue: JobQueue = {
  isConfigured: () => Boolean(process.env.TRIGGER_SECRET_KEY?.trim()),
  async dispatch({ id, workspaceId, dispatches }) {
    const { idempotencyKeys, tasks } = await import("@trigger.dev/sdk");
    // Global scope: repeating this dispatch from any process returns the same run.
    const idempotencyKey = await idempotencyKeys.create(`ai-job:${id}:${dispatches}`, { scope: "global" });
    const handle = await tasks.trigger("ai-generation-job", { jobId: id, workspaceId }, { idempotencyKey, concurrencyKey: workspaceId, tags: [`job_${id}`] });
    return handle.id;
  },
  async cancel(runId) {
    const { runs } = await import("@trigger.dev/sdk");
    await runs.cancel(runId);
  },
};

export type VideoEditQueue = Omit<ReelQueue, "cancel">;

export const videoEditQueue: VideoEditQueue = {
  isConfigured: triggerQueue.isConfigured,
  async dispatch({ id, workspaceId }) {
    const { idempotencyKeys, tasks } = await import("@trigger.dev/sdk");
    const idempotencyKey = await idempotencyKeys.create(`video-edit:${id}`, { scope: "global" });
    const handle = await tasks.trigger("video-edit", { assetId: id, workspaceId }, { idempotencyKey, tags: [`video_${id}`] });
    return handle.id;
  },
};

export type PublicationQueue = ReelQueue;

export const publicationQueue: PublicationQueue = {
  isConfigured: triggerQueue.isConfigured,
  cancel: triggerQueue.cancel,
  async dispatch({ id, workspaceId }) {
    const { idempotencyKeys, tasks } = await import("@trigger.dev/sdk");
    const idempotencyKey = await idempotencyKeys.create(`publication:${id}`, { scope: "global" });
    const handle = await tasks.trigger("instagram-publish", { publicationId: id, workspaceId }, { idempotencyKey, tags: [`publication_${id}`] });
    return handle.id;
  },
};

export type ReelQueue = Omit<JobQueue, "dispatch"> & { dispatch(render: { id: string; workspaceId: string }): Promise<string> };

export const reelQueue: ReelQueue = {
  isConfigured: triggerQueue.isConfigured,
  cancel: triggerQueue.cancel,
  async dispatch({ id, workspaceId }) {
    const { idempotencyKeys, tasks } = await import("@trigger.dev/sdk");
    const idempotencyKey = await idempotencyKeys.create(`reel:${id}`, { scope: "global" });
    const handle = await tasks.trigger("reel-render", { renderId: id, workspaceId }, { idempotencyKey, tags: [`reel_${id}`] });
    return handle.id;
  },
};
