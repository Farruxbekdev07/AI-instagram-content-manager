"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { FormActionState } from "@/features/forms/action-state";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";
import type { VideoJobView } from "@/server/video-generation";
import { cancelVideoAction, generateVideoAction } from "./actions";

const field = "mt-1 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm outline-none focus:border-brand";
const POLL_MS = 5000;
const ACTIVE = ["not_sent", "queued", "running", "canceling"];
const LABELS: Record<string, string> = { not_sent: "Saved, not sent yet", queued: "Waiting to start…", running: "Generating…", canceling: "Canceling…", succeeded: "Ready", failed: "Failed", canceled: "Canceled" };

type Props = { durations: number[]; resolutions: string[]; aspectRatios: string[]; acceptsImage: boolean; initialJobs: VideoJobView[] };

export function VideoGenerator({ durations, resolutions, aspectRatios, acceptsImage, initialJobs }: Props) {
  const [jobs, setJobs] = useState(initialJobs);
  const { state, pending, formProps } = usePreservedActionForm(generateVideoAction);
  const [requestKey, setRequestKey] = useState("");
  // A new key after every answer, so a double click repeats one request.
  useEffect(() => { setRequestKey(crypto.randomUUID()); }, [state]);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/video-jobs", { cache: "no-store" });
      if (!response.ok) return;
      const body = (await response.json()) as { jobs: VideoJobView[] };
      setJobs(body.jobs);
    } catch {
      // Offline for a moment: the next poll tries again.
    }
  }, []);
  useEffect(() => { void refresh(); }, [state, refresh]);
  const active = jobs.some((job) => ACTIVE.includes(job.status));
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  const cancel = async (jobId: string) => {
    await cancelVideoAction(jobId).catch(() => null);
    await refresh();
  };

  return <>
    <section className="mb-6 rounded-2xl border border-line bg-white p-6 shadow-panel">
      <form {...formProps} className="grid gap-4 sm:grid-cols-3">
        <input type="hidden" name="requestKey" value={requestKey} />
        <label className="text-sm font-medium sm:col-span-3">Prompt<textarea className={`${field} min-h-24`} name="prompt" required minLength={3} maxLength={1500} placeholder="A barista pours latte art in a sunlit café, slow close-up" /></label>
        <label className="text-sm font-medium">Duration<select className={field} name="durationSeconds">{durations.map((value) => <option key={value} value={value}>{value} seconds</option>)}</select></label>
        <label className="text-sm font-medium">Resolution<select className={field} name="resolution">{resolutions.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        <label className="text-sm font-medium">Aspect ratio<select className={field} name="aspectRatio" defaultValue={aspectRatios.includes("9:16") ? "9:16" : aspectRatios[0]}>{aspectRatios.map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
        {acceptsImage && <label className="text-sm font-medium sm:col-span-3">Starting image (optional, PNG, JPEG or WebP, up to 2 MB)<input className={field} type="file" name="image" accept="image/png,image/jpeg,image/webp" /><span className="mt-1 block text-xs font-normal text-muted">With an image, the video keeps the image’s shape and the aspect ratio setting is ignored.</span></label>}
        <div className="sm:col-span-3"><button disabled={pending || !requestKey} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-60">{pending ? "Starting…" : "Generate video"}</button></div>
      </form>
      {state.message && <p role={(state as FormActionState).status === "error" ? "alert" : "status"} className={`mt-4 text-sm ${state.status === "error" ? "text-red-600" : "text-emerald-700"}`}>{state.message}</p>}
    </section>
    <section aria-live="polite">
      <h2 className="mb-3 text-lg font-semibold">Your generations</h2>
      {jobs.length === 0 && <p className="text-sm text-muted">Nothing generated yet.</p>}
      <ul className="grid gap-4">{jobs.map((job) => <li key={job.id} className="rounded-2xl border border-line bg-white p-5">
        <div className="flex items-start justify-between gap-4">
          <p className="line-clamp-2 min-w-0 break-words text-sm">{job.prompt}</p>
          <span className="shrink-0 text-xs font-medium text-muted">{LABELS[job.status] ?? job.status}</span>
        </div>
        {["not_sent", "queued", "running"].includes(job.status) && <div className="mt-3 flex items-center gap-4">
          {job.status !== "not_sent" && <div role="progressbar" aria-label="Generating video" className="h-1.5 flex-1 animate-pulse rounded-full bg-brand/40" />}
          <button type="button" onClick={() => void cancel(job.id)} className="text-xs font-medium text-red-600">Cancel</button>
        </div>}
        {job.message && <p className="mt-2 text-sm text-red-600">{job.message}{job.status === "failed" && <span className="block text-xs text-muted">Reference: {job.id}</span>}</p>}
        {job.videoId && <div className="mt-3">
          <video controls preload="none" className="max-h-96 w-full rounded-xl bg-black" src={`/api/videos/${job.videoId}/download`} />
          <div className="mt-2 flex gap-4 text-sm font-medium"><a href={`/api/videos/${job.videoId}/download?download=1`} className="text-brand">Download</a><Link href={`/videos/${job.videoId}`} className="text-brand">Open in library</Link></div>
        </div>}
      </li>)}</ul>
    </section>
  </>;
}
