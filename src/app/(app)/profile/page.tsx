import { ProfileForm } from "@/features/profile/profile-form";
import { DrizzleContentRepository } from "@/server/content-repository";
import { getDb } from "@/server/db/client";
import { resolveWorkspaceContext } from "@/server/workspace-context";

export default async function CreatorProfilePage() {
  const { workspace } = await resolveWorkspaceContext();
  const profile = await new DrizzleContentRepository(getDb()).getProfile(workspace.id);
  if (!profile) throw new Error("The workspace profile has not been provisioned.");

  return <div className="mx-auto max-w-3xl p-5 pt-20 md:p-10 md:pt-10">
    <header className="mb-7"><p className="text-sm text-muted">Workspace settings</p><h1 className="mt-1 text-3xl font-semibold tracking-tight">Creator profile</h1><p className="mt-2 text-sm text-muted">Tell us about your audience and content preferences. This information is saved to your workspace.</p></header>
    <ProfileForm profile={profile} />
  </div>;
}
