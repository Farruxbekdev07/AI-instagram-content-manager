import { deleteDraftAction, duplicateDraftAction, restoreDraftRevisionAction } from "./actions";
import { ConfirmButton } from "@/features/forms/confirm-button";

export function DraftActions({ draftId }: { draftId: string }) {
  return <div className="flex flex-wrap gap-3">
    <form action={duplicateDraftAction}><input type="hidden" name="id" value={draftId} /><button className="rounded-lg border border-line px-3 py-2 text-xs font-medium">Duplicate</button></form>
    <form action={deleteDraftAction}><input type="hidden" name="id" value={draftId} /><ConfirmButton confirmMessage="Delete this draft and its version history? This cannot be undone." className="rounded-lg px-3 py-2 text-xs font-medium text-red-600">Delete</ConfirmButton></form>
  </div>;
}

export function RestoreRevisionForm({ draftId, revisionId }: { draftId: string; revisionId: string }) {
  return <form action={restoreDraftRevisionAction}><input type="hidden" name="draftId" value={draftId} /><input type="hidden" name="revisionId" value={revisionId} /><button className="text-xs font-semibold text-brand hover:underline">Restore this version</button></form>;
}
