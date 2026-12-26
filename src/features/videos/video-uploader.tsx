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
    setMessage("Preparing upload…");
    try {
      const prepared = await fetch("/api/videos/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "prepare", fileName: file.name, contentType: file.type, sizeBytes: file.size }) });
      if (!prepared.ok) throw new Error((await prepared.json()).error || "Could not prepare upload.");
      const { assetId, uploadUrl } = await prepared.json();
      setMessage("Uploading video…");
      const uploaded = await fetch(uploadUrl, { method: "PUT", headers: { "content-type": file.type, "if-none-match": "*" }, body: file });
      if (!uploaded.ok) throw new Error("Object storage rejected the upload. Check the bucket CORS configuration.");
      setMessage("Verifying uploaded file…");
      const completed = await fetch("/api/videos/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "complete", assetId }) });
      if (!completed.ok) throw new Error((await completed.json()).error || "Could not verify the uploaded video.");
      setMessage("Video uploaded. Media details will be checked during processing.");
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Video upload failed.");
    } finally {
      setPending(false);
    }
  }

  return <div className="rounded-2xl border border-line bg-white p-6 shadow-panel"><h2 className="font-semibold">Upload a video</h2><p className="mt-1 text-sm text-muted">MP4, MOV, or WebM · up to 250 MB. Files go directly to private object storage.</p><label className="mt-5 inline-flex cursor-pointer rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white">{pending ? "Working…" : "Choose video"}<input className="sr-only" type="file" accept="video/mp4,video/quicktime,video/webm" disabled={pending} onChange={(event) => { void upload(event.target.files?.[0]); event.currentTarget.value = ""; }} /></label>{message && <p className="mt-3 text-sm text-muted" role="status">{message}</p>}</div>;
}
