import type { ConnectedAccount, PublishingMode } from "./types";

/**
 * Permission recorded from a person. `fingerprint` identifies the exact caption
 * and media they saw, so editing the content withdraws it.
 */
export type PublishAuthorization =
  | { kind: "publish_now"; userId: string; accountId: string; fingerprint: string }
  | { kind: "approval"; userId: string; accountId: string; fingerprint: string; revoked: boolean }
  /** Covers content the user has not reviewed, which only automatic mode allows. */
  | { kind: "rule"; userId: string; accountId: string; enabled: boolean };

export type PublishRequest = {
  workspaceId: string;
  /** Users who may authorize publishing for this workspace. */
  ownerIds: readonly string[];
  mode: PublishingMode;
  trigger: "publish_now" | "scheduled";
  account: ConnectedAccount;
  requiredScopes: readonly string[];
  fingerprint: string;
  authorization: PublishAuthorization | null;
};

export type PublishRefusal =
  | "wrong_workspace"
  | "account_not_active"
  | "missing_permission"
  | "no_authorization"
  | "not_authorized_by_owner"
  | "wrong_account"
  | "content_changed"
  | "automation_off"
  | "approval_required";

/**
 * The single gate before anything becomes public. It must be asked again at the
 * moment of publishing, with current data, not only when something is scheduled.
 */
export function decidePublish(request: PublishRequest): { allowed: true } | { allowed: false; reason: PublishRefusal } {
  const { account, authorization, mode, trigger } = request;
  const refuse = (reason: PublishRefusal) => ({ allowed: false as const, reason });

  if (account.workspaceId !== request.workspaceId) return refuse("wrong_workspace");
  if (account.status !== "active") return refuse("account_not_active");
  if (!request.requiredScopes.every((scope) => account.grantedScopes.includes(scope))) return refuse("missing_permission");
  if (!authorization) return refuse("no_authorization");
  if (!request.ownerIds.includes(authorization.userId)) return refuse("not_authorized_by_owner");
  if (authorization.accountId !== account.id) return refuse("wrong_account");

  // Publish Now works in every mode; a click cannot stand in for a schedule, or the reverse.
  if (trigger === "publish_now") {
    if (authorization.kind !== "publish_now") return refuse("no_authorization");
    return authorization.fingerprint === request.fingerprint ? { allowed: true } : refuse("content_changed");
  }
  if (mode === "manual") return refuse("automation_off");
  if (authorization.kind === "approval") {
    if (authorization.revoked) return refuse("no_authorization");
    return authorization.fingerprint === request.fingerprint ? { allowed: true } : refuse("content_changed");
  }
  if (authorization.kind === "rule") {
    if (mode !== "automatic") return refuse("approval_required");
    return authorization.enabled ? { allowed: true } : refuse("no_authorization");
  }
  return refuse("no_authorization");
}
