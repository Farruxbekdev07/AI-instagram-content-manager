import { deleteIdeaAction } from "./actions";
import { ConfirmButton } from "@/features/forms/confirm-button";

export function DeleteIdeaForm({ id }: { id: string }) {
  return <form action={deleteIdeaAction}><input type="hidden" name="id" value={id} /><ConfirmButton confirmMessage="Delete this idea? This cannot be undone." className="text-xs font-medium text-red-600 hover:underline">Delete</ConfirmButton></form>;
}
