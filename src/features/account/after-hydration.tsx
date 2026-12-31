"use client";

import { useSyncExternalStore, type ReactNode } from "react";

const subscribe = () => () => undefined;

/**
 * Leaves its children out of the server's HTML and of hydration. Clerk's
 * components need this: they render nothing on the server, but an element at
 * once if Clerk's script loaded before React, and React then discards the page.
 */
export function AfterHydration({ children }: { children: ReactNode }) {
  return useSyncExternalStore(subscribe, () => true, () => false) ? children : null;
}
