"use client";

import type { ButtonHTMLAttributes } from "react";

/** A submit button for actions that cannot be undone. */
export function ConfirmButton({ confirmMessage, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { confirmMessage: string }) {
  return <button type="submit" {...props} onClick={(event) => { if (!window.confirm(confirmMessage)) event.preventDefault(); }} />;
}
