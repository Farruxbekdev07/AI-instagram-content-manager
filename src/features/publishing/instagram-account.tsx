"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { InstagramConnection } from "@/server/publishing/connection";
import { connectInstagramAction, disconnectInstagramAction } from "./actions";

/** Who is connected, with the button that connects, reconnects or disconnects. */
export function InstagramAccount({ account, assetId }: { account: InstagramConnection["account"]; assetId?: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const connect = () => start(async () => {
    const result = await connectInstagramAction(assetId).catch(() => ({ error: "The request did not complete. Try again." }));
    if ("error" in result) setError(result.error);
    else window.location.assign(result.url);
  });
  const disconnect = () => {
    if (!window.confirm(`Disconnect @${account?.username}? Nothing more can be posted until you connect again.`)) return;
    start(async () => {
      const result = await disconnectInstagramAction().catch(() => ({ status: "error", message: "The request did not complete. Try again." }));
      setError(result.status === "error" ? result.message ?? "" : "");
      router.refresh();
    });
  };
  const working = account?.status === "active";
  return <div>
    <p className="text-sm text-muted">{!account ? "Connect a professional (creator or business) account to post from here." : working ? <>Connected as <strong className="text-ink">@{account.username}</strong>.</> : <>The connection to <strong className="text-ink">@{account.username}</strong> has ended. Connect it again to post.</>}</p>
    <div className="mt-3 flex flex-wrap gap-2">
      {!working && <button type="button" onClick={connect} disabled={pending} className="rounded-xl bg-ink px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">{account ? "Connect again" : "Connect Instagram"}</button>}
      {account && <button type="button" onClick={disconnect} disabled={pending} className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium disabled:opacity-50">Disconnect</button>}
    </div>
    {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
  </div>;
}

export function ConnectionNotice({ notice }: { notice?: { ok: boolean; text: string } }) {
  return notice ? <p role={notice.ok ? "status" : "alert"} className={`rounded-xl border px-4 py-3 text-sm ${notice.ok ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-red-200 bg-red-50 text-red-700"}`}>{notice.text}</p> : null;
}
