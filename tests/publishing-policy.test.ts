import { describe, expect, it } from "vitest";
import { AGENTS } from "@/server/agents/registry";
import { decidePublish, type PublishAuthorization, type PublishRequest } from "@/server/publishing/policy";

const account = { id: "a", workspaceId: "w", platform: "instagram" as const, status: "active" as const, grantedScopes: ["publish"] };
const click: PublishAuthorization = { kind: "publish_now", userId: "owner", accountId: "a", fingerprint: "v1" };
const approval: PublishAuthorization = { kind: "approval", userId: "owner", accountId: "a", fingerprint: "v1", revoked: false };
const rule: PublishAuthorization = { kind: "rule", userId: "owner", accountId: "a", enabled: true };
const request: PublishRequest = { workspaceId: "w", ownerIds: ["owner"], mode: "manual", trigger: "publish_now", account, requiredScopes: ["publish"], fingerprint: "v1", authorization: click };
const decide = (change: Partial<PublishRequest>) => decidePublish({ ...request, ...change });
const scheduled = { trigger: "scheduled" as const };

describe("publishing authorization", () => {
  it("allows Publish Now in every mode", () => {
    for (const mode of ["manual", "approval", "automatic"] as const) expect(decide({ mode })).toEqual({ allowed: true });
  });

  it("publishes on a schedule only what the mode and the user allow", () => {
    expect(decide({ ...scheduled, mode: "approval", authorization: approval })).toEqual({ allowed: true });
    expect(decide({ ...scheduled, mode: "automatic", authorization: approval })).toEqual({ allowed: true });
    expect(decide({ ...scheduled, mode: "automatic", authorization: rule })).toEqual({ allowed: true });
    expect(decide({ ...scheduled, mode: "approval", authorization: rule })).toMatchObject({ reason: "approval_required" });
    for (const authorization of [approval, rule]) expect(decide({ ...scheduled, mode: "manual", authorization })).toMatchObject({ reason: "automation_off" });
    expect(decide({ ...scheduled, mode: "automatic", authorization: click })).toMatchObject({ allowed: false });
    expect(decide({ authorization: rule })).toMatchObject({ allowed: false });
  });

  it.each<[string, Partial<PublishRequest>]>([
    ["wrong_workspace", { workspaceId: "other" }],
    ["account_not_active", { account: { ...account, status: "revoked" } }],
    ["account_not_active", { account: { ...account, status: "expired" } }],
    ["missing_permission", { account: { ...account, grantedScopes: [] } }],
    ["no_authorization", { authorization: null }],
    ["not_authorized_by_owner", { authorization: { ...click, userId: "agent" } }],
    ["wrong_account", { authorization: { ...click, accountId: "b" } }],
    ["content_changed", { fingerprint: "v2" }],
    ["content_changed", { ...scheduled, mode: "approval", authorization: approval, fingerprint: "v2" }],
    ["no_authorization", { ...scheduled, mode: "approval", authorization: { ...approval, revoked: true } }],
    ["no_authorization", { ...scheduled, mode: "automatic", authorization: { ...rule, enabled: false } }],
  ])("refuses: %s", (reason, change) => {
    expect(decide(change)).toEqual({ allowed: false, reason });
  });
});

describe("agent registry", () => {
  it("lets only the publishing agent act on a third-party account", () => {
    expect(AGENTS.map((agent) => agent.id)).toEqual(["scheduling", "publishing", "automation", "monitoring"]);
    expect(AGENTS.filter((agent) => (agent.effects as readonly string[]).includes("external_publish")).map((agent) => agent.id)).toEqual(["publishing"]);
  });
});
