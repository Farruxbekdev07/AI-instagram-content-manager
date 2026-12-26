export type FormActionState = {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string[]>;
  redirectTo?: string;
  data?: Record<string, unknown>;
};

export const idleActionState: FormActionState = { status: "idle" };

export function fieldErrorsFromZod(error: { flatten: () => { fieldErrors: Record<string, string[] | undefined> } }) {
  return Object.fromEntries(Object.entries(error.flatten().fieldErrors).filter((entry): entry is [string, string[]] => Boolean(entry[1])));
}

export function lines(value: FormDataEntryValue | null, maxItems = 30): string[] {
  if (typeof value !== "string") return [];
  return [...new Set(value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean))].slice(0, maxItems);
}
