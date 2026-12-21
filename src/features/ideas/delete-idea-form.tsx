import { deleteIdeaAction } from "./actions";

export function DeleteIdeaForm({ id }: { id: string }) {
  return <form action={deleteIdeaAction}><input type="hidden" name="id" value={id} /><button className="text-xs font-medium text-red-600 hover:underline">Delete</button></form>;
}
