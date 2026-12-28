/**
 * What each agent is allowed to do. Declarative only: there is no agent runtime
 * yet, and every entry is `planned`. A runtime must grant an agent no more than
 * its entry here, and must not register one that is not listed.
 */
export type AgentEffect =
  /** Reads workspace data. */
  | "read"
  /** Writes suggestions or drafts a user can change or discard. */
  | "propose"
  /** Acts on a third-party account. Always gated by the publishing policy. */
  | "external_publish";

export type AgentDefinition = {
  id: string;
  module: "publishing";
  purpose: string;
  capabilities: readonly string[];
  effects: readonly AgentEffect[];
  status: "planned";
};

export const AGENTS = [
  { id: "scheduling", module: "publishing", status: "planned", effects: ["read", "propose"], capabilities: ["schedule.suggest_times", "schedule.plan_calendar", "schedule.detect_conflicts"], purpose: "Proposes when approved content should go out." },
  { id: "publishing", module: "publishing", status: "planned", effects: ["read", "external_publish"], capabilities: ["publication.check_media", "publication.execute", "publication.confirm_result"], purpose: "Publishes one authorized publication through a platform adapter." },
  { id: "automation", module: "publishing", status: "planned", effects: ["read", "propose"], capabilities: ["automation.evaluate_rules", "automation.queue_for_approval", "automation.queue_authorized"], purpose: "Turns the user's rules into publications awaiting approval or publishing." },
  { id: "monitoring", module: "publishing", status: "planned", effects: ["read"], capabilities: ["publication.track_status", "account.check_health", "publication.report_failures"], purpose: "Watches publication outcomes, account health and rate limits." },
] as const satisfies readonly AgentDefinition[];

export type AgentId = (typeof AGENTS)[number]["id"];
