"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

const maxBytes = 250 * 1024 * 1024;
const types = new Set(["video/mp4", "video/quicktime", "video/webm"]);

export function VideoUploader() {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function upload(file: File | undefined) {
    if (!file) return;
    if (!types.has(file.type) || file.size < 1 || file.size > maxBytes) {
      setMessage("Choose an MP4, MOV, or WebM video up to 250 MB.");
      return;
    }
    setPending(true);
    setMessage("Reading video metadata…");
    try {
      const metadata = await new Promise<{ durationSeconds: number; width: number; height: number }>((resolve, reject) => {
        const video = document.createElement("video");
        const url = URL.createObjectURL(file);
        video.preload = "metadata";
        video.onloadedmetadata = () => {
          const result = { durationSeconds: Math.ceil(video.duration), width: video.videoWidth, height: video.videoHeight };
          URL.revokeObjectURL(url);
          if (!Number.isFinite(video.duration) || result.width < 1 || result.height < 1) reject(new Error("Could not read video metadata."));
          else resolve(result);
        };
        video.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read video metadata.")); };
        video.src = url;
      });
      const prepared = await fetch("/api/videos/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "prepare", fileName: file.name, contentType: file.type, sizeBytes: file.size }) });
      if (!prepared.ok) throw new Error((await prepared.json()).error || "Could not prepare upload.");
      const { assetId, uploadUrl } = await prepared.json();
      setMessage("Uploading video…");
      const uploaded = await fetch(uploadUrl, { method: "PUT", headers: { "content-type": file.type }, body: file });
      if (!uploaded.ok) throw new Error("Object storage rejected the upload. Check the bucket CORS configuration.");
      setMessage("Verifying upload…");
      const completed = await fetch("/api/videos/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "complete", assetId, ...metadata }) });
      if (!completed.ok) throw new Error((await completed.json()).error || "Could not verify the uploaded video.");
      setMessage("Video uploaded and verified.");
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Video upload failed.");
    } finally {
      setPending(false);
    }
  }

  return <div className="rounded-2xl border border-line bg-white p-6 shadow-panel"><h2 className="font-semibold">Upload a video</h2><p className="mt-1 text-sm text-muted">MP4, MOV, or WebM · up to 250 MB. Files go directly to private object storage.</p><label className="mt-5 inline-flex cursor-pointer rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white">{pending ? "Working…" : "Choose video"}<input className="sr-only" type="file" accept="video/mp4,video/quicktime,video/webm" disabled={pending} onChange={(event) => { void upload(event.target.files?.[0]); event.currentTarget.value = ""; }} /></label>{message && <p className="mt-3 text-sm text-muted" role="status">{message}</p>}</div>;
}
