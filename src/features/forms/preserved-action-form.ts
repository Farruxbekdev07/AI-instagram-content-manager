"use client";

import { startTransition, useActionState, type FormEvent } from "react";
import { unstable_rethrow } from "next/navigation";
import { idleActionState, type FormActionState } from "./action-state";

type Action = (previous: FormActionState, formData: FormData) => Promise<FormActionState>;

const interruptedMessage = "The request did not complete. Your input is still here, so you can try again.";

/**
 * Turns a thrown action (network drop, server crash) into an error state so the
 * form stays mounted. With `retainData`, a failed attempt also keeps the data of
 * the last successful one.
 */
export function recoverableAction(action: Action, { retainData = false } = {}): Action {
  return async (previous, formData) => {
    let next: FormActionState;
    try {
      next = await action(previous, formData);
    } catch (error) {
      unstable_rethrow(error); // redirects and notFound must still reach Next.js
      next = { status: "error", message: interruptedMessage };
    }
    return retainData && next.status !== "success" ? { ...next, data: previous.data } : next;
  };
}

/**
 * `useActionState` without React's automatic form reset, which also runs when the
 * action returns an error and would discard what the user typed.
 */
export function usePreservedActionForm(action: Action, options?: { retainData?: boolean }) {
  const [state, dispatch, pending] = useActionState(recoverableAction(action, options), idleActionState);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => dispatch(formData));
  }

  return { state, pending, formProps: { action: dispatch, onSubmit } };
}
