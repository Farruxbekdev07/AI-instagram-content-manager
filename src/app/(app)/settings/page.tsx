import { SignOutButton } from "@clerk/nextjs";
import { DeleteAccountForm } from "@/features/account/delete-account-form";
import { ConnectionNotice, InstagramAccount } from "@/features/publishing/instagram-account";
import { CONNECTION_NOTICES } from "@/features/publishing/oauth-cookie";
import { getInstagramConnection } from "@/server/publishing/connection";
import { resolveWorkspaceContext } from "@/server/workspace-context";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ instagram?: string }> }) {
  const { user, workspace } = await resolveWorkspaceContext();
  const instagram = await getInstagramConnection(workspace.id);
  const notice = (await searchParams).instagram;
  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <header className="mb-7"><p className="text-sm text-muted">Account</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Settings</h1><p className="mt-2 text-sm text-muted">Account details are synchronized from your sign-in provider.</p></header>
    <section className="rounded-2xl border border-line bg-white p-6 shadow-panel"><dl className="divide-y divide-line"><Setting label="Name" value={user.name ?? "Not provided"} /><Setting label="Email" value={user.email ?? "Not provided"} /><Setting label="Account ID" value={user.authSubject} /></dl><div className="mt-6 border-t border-line pt-5"><SignOutButton><button className="rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-neutral-50">Sign out</button></SignOutButton></div></section>
    {instagram.ready && <section className="mt-6 rounded-2xl border border-line bg-white p-6 shadow-panel"><h2 className="mb-2 font-semibold">Instagram</h2><InstagramAccount account={instagram.account} />{notice && <div className="mt-4"><ConnectionNotice notice={CONNECTION_NOTICES[notice]} /></div>}</section>}
    <section className="mt-6 rounded-2xl border border-red-200 bg-white p-6 shadow-panel"><h2 className="font-semibold">Delete account</h2><p className="mt-1 text-sm text-muted">Your workspace is locked at once and permanently deleted after 30 days. Until then you can sign in and restore it.</p><DeleteAccountForm /></section>
  </div>;
}

function Setting({ label, value }: { label: string; value: string }) {
  return <div className="grid gap-1 py-4 sm:grid-cols-[150px_1fr]"><dt className="text-sm text-muted">{label}</dt><dd className="break-all text-sm font-medium">{value}</dd></div>;
}
