"use client";

import { deleteIdeaAction } from "./actions";
import { ConfirmButton } from "@/features/forms/confirm-button";
import { usePreservedActionForm } from "@/features/forms/preserved-action-form";

export function DeleteIdeaForm({ id }: { id: string }) {
  const { state, pending, formProps } = usePreservedActionForm(deleteIdeaAction);
  // The confirm button cancels the submit event itself, so no onSubmit is needed when declined.
  return <form {...formProps} className="text-right"><input type="hidden" name="id" value={id} /><ConfirmButton confirmMessage="Delete this idea? This cannot be undone." disabled={pending} className="text-xs font-medium text-red-600 hover:underline disabled:opacity-50">{pending ? "Deleting…" : "Delete"}</ConfirmButton>{state.status === "error" && <p role="alert" className="mt-1 text-xs text-red-600">{state.message}</p>}</form>;
}
