"use client";

import { useState } from "react";

export function CopyButton({ text }: { text: string }) {
  const [label, setLabel] = useState("Copy caption");
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setLabel("Copied");
    } catch {
      setLabel("Copy failed — select the text instead");
    }
  }
  return <button type="button" onClick={() => void copy()} className="rounded-xl border border-line px-3 py-2 text-sm font-semibold hover:bg-neutral-50">{label}</button>;
}
