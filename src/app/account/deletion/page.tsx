import { SignOutButton } from "@clerk/nextjs";
import { redirect } from "next/navigation";
import { restoreAccountAction } from "@/features/account/actions";
import { resolveAccountContext } from "@/server/workspace-context";

export default async function AccountDeletionPage() {
  const { deletion } = await resolveAccountContext();
  if (!deletion) redirect("/dashboard");
  const date = deletion.purgeAfter.toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "Asia/Tashkent" });
  return <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center px-6 py-16">
    <h1 className="text-3xl font-semibold tracking-tight">Your account is scheduled for deletion</h1>
    <p className="mt-4 text-sm leading-6 text-muted">{deletion.restorable
      ? `Your workspace is locked. Your content and videos will be permanently removed after ${date}. You can restore the account until then.`
      : "The recovery period has ended. Your data is being removed and the account can no longer be restored."}</p>
    <div className="mt-8 flex flex-wrap gap-3">
      {deletion.restorable && <form action={restoreAccountAction}><button className="rounded-xl bg-ink px-4 py-3 text-sm font-medium text-white">Restore my account</button></form>}
      <SignOutButton><button className="rounded-xl border border-line px-4 py-3 text-sm font-medium">Sign out</button></SignOutButton>
    </div>
  </main>;
}
