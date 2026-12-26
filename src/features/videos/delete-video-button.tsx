"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export function DeleteVideoButton({ assetId, fileName }: { assetId: string; fileName: string }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function remove() {
    if (!window.confirm(`Delete "${fileName}"? This cannot be undone.`)) return;
    setPending(true);
    setError("");
    try {
      const response = await fetch(`/api/videos/${assetId}`, { method: "DELETE" });
      // 404 means it is already gone, which is what the user asked for.
      if (!response.ok && response.status !== 404) throw new Error();
      router.refresh();
    } catch {
      setError("Could not delete the video. Try again.");
    } finally {
      setPending(false);
    }
  }

  return <span><button type="button" onClick={() => void remove()} disabled={pending} className="text-sm font-semibold text-red-600 hover:underline disabled:opacity-50">{pending ? "Deleting…" : "Delete"}</button>{error && <span role="alert" className="ml-2 text-xs text-red-600">{error}</span>}</span>;
}
