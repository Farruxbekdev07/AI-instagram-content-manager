import { sql } from "drizzle-orm";
import {
  bigint, boolean, doublePrecision, numeric,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const workspaceRole = pgEnum("workspace_role", ["owner", "admin", "member"]);
export const ideaStatus = pgEnum("idea_status", ["proposed", "saved", "dismissed", "converted"]);
export const draftType = pgEnum("draft_type", ["caption", "carousel", "reel_script", "story"]);
export const draftStatus = pgEnum("draft_status", ["draft", "ready", "archived"]);
export const generationStatus = pgEnum("generation_status", ["queued", "running", "succeeded", "failed"]);
export const videoAssetStatus = pgEnum("video_asset_status", ["pending", "uploaded", "processing", "ready", "failed"]);

export type CreatorGoals = string[];
export type ContentLanguage = "uz" | "ru" | "en";
export type CreatorAudience = { description: string; painPoints: string[] };
export type DraftBody = { text: string };
/** `appearance` is in English: it is pasted into image and video prompts. */
export type StoryCharacter = { id: string; name: string; role: string; appearance: string };
export type StoryScene = { /** Set once a clip is requested, so the clip finds its scene after edits. */ id?: string; narration: string; onScreenText: string; visual: string; durationSeconds: number; characterIds: string[]; /** `story_media` rows of the same episode. */ visualId?: string; audioId?: string };

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authSubject: text("auth_subject").notNull(),
    email: text("email"),
    name: text("name"),
    avatarUrl: text("avatar_url"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [uniqueIndex("users_auth_subject_uq").on(table.authSubject)],
);

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("workspaces_slug_uq").on(table.slug),
    uniqueIndex("workspaces_id_id_uq").on(table.id),
  ],
);

export const workspaceMembers = pgTable(
  "workspace_members",
  {
    workspaceId: uuid("workspace_id").notNull(),
    userId: uuid("user_id").notNull(),
    role: workspaceRole("role").notNull().default("member"),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId], name: "workspace_members_pk" }),
    foreignKey({
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
      name: "workspace_members_workspace_fk",
    }).onDelete("cascade"),
    foreignKey({ columns: [table.userId], foreignColumns: [users.id], name: "workspace_members_user_fk" }).onDelete("cascade"),
    index("workspace_members_user_idx").on(table.userId),
  ],
);

export const creatorProfiles = pgTable(
  "creator_profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    niche: text("niche").notNull().default(""),
    subNiches: jsonb("sub_niches").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    targetAudience: jsonb("target_audience").$type<CreatorAudience>().notNull().default(sql`'{"description":"","painPoints":[]}'::jsonb`),
    goals: jsonb("goals").$type<CreatorGoals>().notNull().default(sql`'[]'::jsonb`),
    language: text("language").notNull().default("English"),
    tone: text("tone").notNull().default("Friendly"),
    preferredFormats: jsonb("preferred_formats").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    constraints: jsonb("constraints").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("creator_profiles_workspace_uq").on(table.workspaceId),
    uniqueIndex("creator_profiles_workspace_id_uq").on(table.workspaceId, table.id),
    foreignKey({
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
      name: "creator_profiles_workspace_fk",
    }).onDelete("cascade"),
  ],
);

export const generationRuns = pgTable(
  "generation_runs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    taskType: text("task_type").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    outputSchemaVersion: text("output_schema_version").notNull(),
    status: generationStatus("status").notNull().default("queued"),
    latencyMs: integer("latency_ms"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    estimatedCost: text("estimated_cost"),
    errorCategory: text("error_category"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("generation_runs_workspace_id_uq").on(table.workspaceId, table.id),
    index("generation_runs_workspace_created_idx").on(table.workspaceId, table.createdAt),
    foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: "generation_runs_workspace_fk" }).onDelete("cascade"),
    check("generation_runs_latency_nonnegative", sql`${table.latencyMs} is null or ${table.latencyMs} >= 0`),
    check("generation_runs_tokens_nonnegative", sql`(${table.inputTokens} is null or ${table.inputTokens} >= 0) and (${table.outputTokens} is null or ${table.outputTokens} >= 0)`),
  ],
);

export const contentIdeas = pgTable(
  "content_ideas",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    creatorProfileId: uuid("creator_profile_id"),
    generationRunId: uuid("generation_run_id"),
    angle: text("angle").notNull().default(""),
    outline: jsonb("outline").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    callToAction: text("call_to_action").notNull().default(""),
    rationale: text("rationale").notNull().default(""),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    targetAudience: text("target_audience").notNull().default(""),
    contentFormat: text("content_format").notNull().default("post"),
    hook: text("hook").notNull().default(""),
    status: ideaStatus("status").notNull().default("proposed"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("content_ideas_workspace_id_uq").on(table.workspaceId, table.id),
    index("content_ideas_workspace_created_idx").on(table.workspaceId, table.createdAt),
    index("content_ideas_workspace_status_idx").on(table.workspaceId, table.status),
    foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: "content_ideas_workspace_fk" }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.creatorProfileId],
      foreignColumns: [creatorProfiles.workspaceId, creatorProfiles.id],
      name: "content_ideas_profile_tenant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.workspaceId, table.generationRunId],
      foreignColumns: [generationRuns.workspaceId, generationRuns.id],
      name: "content_ideas_generation_tenant_fk",
    }).onDelete("restrict"),
  ],
);

export const contentDrafts = pgTable(
  "content_drafts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    creatorProfileId: uuid("creator_profile_id").notNull(),
    generationRunId: uuid("generation_run_id"),
    sourceIdeaId: uuid("source_idea_id"),
    title: text("title").notNull(),
    draftType: draftType("draft_type").notNull().default("caption"),
    body: jsonb("body").$type<DraftBody>().notNull().default(sql`'{"text":""}'::jsonb`),
    status: draftStatus("status").notNull().default("draft"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("content_drafts_workspace_id_uq").on(table.workspaceId, table.id),
    index("content_drafts_workspace_created_idx").on(table.workspaceId, table.createdAt),
    index("content_drafts_workspace_status_idx").on(table.workspaceId, table.status),
    foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: "content_drafts_workspace_fk" }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.creatorProfileId],
      foreignColumns: [creatorProfiles.workspaceId, creatorProfiles.id],
      name: "content_drafts_profile_tenant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.workspaceId, table.generationRunId],
      foreignColumns: [generationRuns.workspaceId, generationRuns.id],
      name: "content_drafts_generation_tenant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.workspaceId, table.sourceIdeaId],
      foreignColumns: [contentIdeas.workspaceId, contentIdeas.id],
      name: "content_drafts_source_idea_tenant_fk",
    }).onDelete("restrict"),
  ],
);

export const videoAssets = pgTable(
  "video_assets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    storageKey: text("storage_key").notNull(),
    originalFileName: text("original_file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    durationSeconds: integer("duration_seconds"),
    width: integer("width"),
    height: integer("height"),
    status: videoAssetStatus("status").notNull().default("pending"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    processingError: text("processing_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("video_assets_workspace_id_uq").on(table.workspaceId, table.id),
    uniqueIndex("video_assets_storage_key_uq").on(table.storageKey),
    index("video_assets_workspace_created_idx").on(table.workspaceId, table.createdAt),
    foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: "video_assets_workspace_fk" }).onDelete("cascade"),
    check("video_assets_size_positive", sql`${table.sizeBytes} > 0`),
    check("video_assets_metadata_nonnegative", sql`(${table.durationSeconds} is null or ${table.durationSeconds} >= 0) and (${table.width} is null or ${table.width} > 0) and (${table.height} is null or ${table.height} > 0)`),
  ],
);

export const draftRevisions = pgTable(
  "draft_revisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    draftId: uuid("draft_id").notNull(),
    revisionNumber: integer("revision_number").notNull(),
    title: text("title").notNull(),
    draftType: draftType("draft_type").notNull(),
    body: jsonb("body").$type<DraftBody>().notNull(),
    changeDescription: text("change_description").notNull().default(""),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex("draft_revisions_workspace_id_uq").on(table.workspaceId, table.id),
    uniqueIndex("draft_revisions_draft_number_uq").on(table.workspaceId, table.draftId, table.revisionNumber),
    index("draft_revisions_draft_created_idx").on(table.workspaceId, table.draftId, table.createdAt),
    foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: "draft_revisions_workspace_fk" }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.draftId],
      foreignColumns: [contentDrafts.workspaceId, contentDrafts.id],
      name: "draft_revisions_draft_tenant_fk",
    }).onDelete("cascade"),
    check("draft_revisions_number_positive", sql`${table.revisionNumber} > 0`),
  ],
);

/** A story told as a series of Reels: the premise, the cast and the look they share. */
export const storySeries = pgTable(
  "story_series",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    title: text("title").notNull(),
    logline: text("logline").notNull().default(""),
    sourceType: text("source_type").notNull(),
    /** What the user supplied: an idea, or the tale to retell. */
    sourceText: text("source_text").notNull(),
    language: text("language").notNull(),
    visualStyle: text("visual_style").notNull(),
    characters: jsonb("characters").$type<StoryCharacter[]>().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("story_series_workspace_id_uq").on(table.workspaceId, table.id),
    index("story_series_workspace_created_idx").on(table.workspaceId, table.createdAt),
    foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: "story_series_workspace_fk" }).onDelete("cascade"),
  ],
);

export const storyEpisodes = pgTable(
  "story_episodes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    seriesId: uuid("series_id").notNull(),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    /** Empty until the storyboard is generated. */
    scenes: jsonb("scenes").$type<StoryScene[]>().notNull().default(sql`'[]'::jsonb`),
    caption: text("caption").notNull().default(""),
    hashtags: jsonb("hashtags").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("story_episodes_series_number_uq").on(table.workspaceId, table.seriesId, table.number),
    foreignKey({ columns: [table.workspaceId], foreignColumns: [workspaces.id], name: "story_episodes_workspace_fk" }).onDelete("cascade"),
    foreignKey({
      columns: [table.workspaceId, table.seriesId],
      foreignColumns: [storySeries.workspaceId, storySeries.id],
      name: "story_episodes_series_tenant_fk",
    }).onDelete("cascade"),
    check("story_episodes_number_positive", sql`${table.number} > 0`),
  ],
);

/** A client or brand whose content is made in this workspace. Archived, never deleted: its content stays. */
export const brands = pgTable(
  "brands",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** Without the @. */
    instagramUsername: text("instagram_username"),
    niche: text("niche").notNull().default(""),
    targetAudience: text("target_audience").notNull().default(""),
    languages: jsonb("languages").$type<ContentLanguage[]>().notNull(),
    tone: text("tone").notNull().default(""),
    personality: text("personality").notNull().default(""),
    guidelines: text("guidelines").notNull().default(""),
    goals: jsonb("goals").$type<CreatorGoals>().notNull().default(sql`'[]'::jsonb`),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  // A constraint, not an index: the migration has to create it before the keys that point to it.
  (table) => [unique("brands_workspace_id_uq").on(table.workspaceId, table.id)],
);

/**
 * Which brand an idea, draft, series or generation belongs to; no row means none.
 * A table of its own, so that older content and a database without this migration
 * work as before. The keys include the workspace, so a link cannot cross workspaces.
 */
export const brandContent = pgTable(
  "brand_content",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    brandId: uuid("brand_id").notNull(),
    ideaId: uuid("idea_id"),
    draftId: uuid("draft_id"),
    seriesId: uuid("series_id"),
    runId: uuid("run_id"),
  },
  (table) => [
    index("brand_content_brand_idx").on(table.workspaceId, table.brandId),
    uniqueIndex("brand_content_idea_uq").on(table.workspaceId, table.ideaId),
    uniqueIndex("brand_content_draft_uq").on(table.workspaceId, table.draftId),
    uniqueIndex("brand_content_series_uq").on(table.workspaceId, table.seriesId),
    uniqueIndex("brand_content_run_uq").on(table.workspaceId, table.runId),
    foreignKey({ columns: [table.workspaceId, table.brandId], foreignColumns: [brands.workspaceId, brands.id], name: "brand_content_brand_tenant_fk" }).onDelete("cascade"),
    foreignKey({ columns: [table.workspaceId, table.ideaId], foreignColumns: [contentIdeas.workspaceId, contentIdeas.id], name: "brand_content_idea_tenant_fk" }).onDelete("cascade"),
    foreignKey({ columns: [table.workspaceId, table.draftId], foreignColumns: [contentDrafts.workspaceId, contentDrafts.id], name: "brand_content_draft_tenant_fk" }).onDelete("cascade"),
    foreignKey({ columns: [table.workspaceId, table.seriesId], foreignColumns: [storySeries.workspaceId, storySeries.id], name: "brand_content_series_tenant_fk" }).onDelete("cascade"),
    foreignKey({ columns: [table.workspaceId, table.runId], foreignColumns: [generationRuns.workspaceId, generationRuns.id], name: "brand_content_run_tenant_fk" }).onDelete("cascade"),
    check("brand_content_one_item", sql`num_nonnulls(${table.ideaId}, ${table.draftId}, ${table.seriesId}, ${table.runId}) = 1`),
  ],
);

/** What the workspace chose about the app itself. No row means a new customer, who sees the onboarding. */
export const workspaceSettings = pgTable(
  "workspace_settings",
  {
    workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
    userType: text("user_type"),
    uiLanguage: text("ui_language").$type<ContentLanguage>().notNull().default("en"),
    /** The onboarding step to show next. */
    onboardingStep: integer("onboarding_step").notNull().default(0),
    onboardingCompletedAt: timestamp("onboarding_completed_at", { withTimezone: true }),
    selectedBrandId: uuid("selected_brand_id"),
    updatedAt: updatedAt(),
  },
  (table) => [
    foreignKey({ columns: [table.workspaceId, table.selectedBrandId], foreignColumns: [brands.workspaceId, brands.id], name: "workspace_settings_brand_tenant_fk" }),
    check("workspace_settings_valid", sql`${table.onboardingStep} >= 0 and ${table.uiLanguage} in ('uz', 'ru', 'en') and (${table.userType} is null or ${table.userType} in ('creator', 'smm', 'agency', 'business'))`),
  ],
);

/**
 * The three tables below deliberately have no foreign keys: they must survive the
 * deletion of a workspace (cost and audit records) and hold no names or content.
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    runId: uuid("run_id"),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    /** Millionths of a US dollar; a reservation until `outcome` changes. Null when no price is configured. */
    costMicros: bigint("cost_micros", { mode: "number" }),
    outcome: text("outcome").notNull().default("reserved"),
    createdAt: createdAt(),
  },
  (table) => [
    index("ai_usage_created_idx").on(table.createdAt),
    index("ai_usage_run_idx").on(table.runId),
    check("ai_usage_nonnegative", sql`coalesce(${table.costMicros}, 0) >= 0 and coalesce(${table.inputTokens}, 0) >= 0 and coalesce(${table.outputTokens}, 0) >= 0`),
  ],
);

/** Billable units other than tokens (images, seconds, characters) of one `ai_usage` row. */
export const aiUsageUnits = pgTable(
  "ai_usage_units",
  {
    usageId: uuid("usage_id").notNull(),
    unit: text("unit").notNull(),
    quantity: doublePrecision("quantity").notNull(),
    /** Micro-USD per unit. Decimal, since a unit can cost under a micro-dollar. */
    unitPriceMicros: numeric("unit_price_micros", { precision: 24, scale: 6 }),
  },
  (table) => [
    primaryKey({ columns: [table.usageId, table.unit], name: "ai_usage_units_pk" }),
    check("ai_usage_units_nonnegative", sql`${table.quantity} >= 0 and coalesce(${table.unitPriceMicros}, 0) >= 0`),
  ],
);

/**
 * One long-running generation. This row, not the job runner, is the record of
 * what happened and of how its cost must be settled.
 */
export const generationJobs = pgTable(
  "generation_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    status: text("status").$type<"queued" | "running" | "succeeded" | "failed" | "canceled">().notNull().default("queued"),
    idempotencyKey: text("idempotency_key").notNull(),
    correlationId: text("correlation_id").notNull(),
    input: jsonb("input").notNull(),
    output: jsonb("output"),
    errorCategory: text("error_category"),
    attempts: integer("attempts").notNull().default(0),
    dispatches: integer("dispatches").notNull().default(0),
    triggerRunId: text("trigger_run_id"),
    operationId: text("operation_id"),
    leaseOwner: text("lease_owner"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    /** Set before the provider is called: from here on it may bill. */
    startRequestedAt: timestamp("start_requested_at", { withTimezone: true }),
    cancelRequestedAt: timestamp("cancel_requested_at", { withTimezone: true }),
    /** Decided together with the final status, applied to the ledger afterwards. */
    finalUsage: jsonb("final_usage"),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    deadlineAt: timestamp("deadline_at", { withTimezone: true }).notNull(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("generation_jobs_workspace_key_unique").on(table.workspaceId, table.idempotencyKey),
    index("generation_jobs_status_updated_idx").on(table.status, table.updatedAt),
    check("generation_jobs_status_valid", sql`${table.status} in ('queued', 'running', 'succeeded', 'failed', 'canceled')`),
  ],
);

export const accountDeletions = pgTable(
  "account_deletions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull(),
    status: text("status").$type<"scheduled" | "purging" | "cancelled" | "purged">().notNull().default("scheduled"),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    purgeAfter: timestamp("purge_after", { withTimezone: true }).notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    purgedAt: timestamp("purged_at", { withTimezone: true }),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("account_deletions_open_user_uq").on(table.userId).where(sql`${table.status} in ('scheduled', 'purging')`),
    index("account_deletions_due_idx").on(table.status, table.purgeAfter),
    check("account_deletions_status", sql`${table.status} in ('scheduled', 'purging', 'cancelled', 'purged')`),
  ],
);

export const rateLimitCounters = pgTable(
  "rate_limit_counters",
  {
    key: text("key").notNull(),
    windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
    count: integer("count").notNull().default(1),
  },
  (table) => [primaryKey({ columns: [table.key, table.windowStart], name: "rate_limit_counters_pk" })],
);

/** Pictures, clips and voice-overs attached to scenes. The row is the only record of its stored object. */
export const storyMedia = pgTable(
  "story_media",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    /** Null once the episode is deleted; cleanup then removes the object and the row. */
    episodeId: uuid("episode_id").references(() => storyEpisodes.id, { onDelete: "set null" }),
    kind: text("kind").$type<"visual" | "audio">().notNull(),
    storageKey: text("storage_key").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    status: text("status").$type<"pending" | "uploaded" | "removing">().notNull().default("pending"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("story_media_storage_key_uq").on(table.storageKey),
    index("story_media_workspace_idx").on(table.workspaceId),
    index("story_media_episode_idx").on(table.episodeId),
    check("story_media_size_positive", sql`${table.sizeBytes} > 0`),
    check("story_media_status_valid", sql`${table.status} in ('pending', 'uploaded', 'removing')`),
  ],
);

export type ReelInput = { subtitles: boolean; music?: { mediaId: string; level: "soft" | "medium" | "loud" }; scenes: { narration: string; onScreenText: string; durationSeconds: number; visualId: string; audioId?: string }[] };

/** One assembly of an episode into a video. The finished video is the `video_assets` row with the same ID. */
export const reelRenders = pgTable(
  "reel_renders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id").notNull().references(() => storyEpisodes.id, { onDelete: "cascade" }),
    status: text("status").$type<"queued" | "running" | "succeeded" | "failed" | "canceled">().notNull().default("queued"),
    /** The storyboard as it was when the user pressed the button. */
    input: jsonb("input").$type<ReelInput>().notNull(),
    errorCategory: text("error_category"),
    triggerRunId: text("trigger_run_id"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // One at a time per workspace, enforced by the database.
    uniqueIndex("reel_renders_active_workspace_uq").on(table.workspaceId).where(sql`${table.status} in ('queued', 'running')`),
    index("reel_renders_workspace_created_idx").on(table.workspaceId, table.createdAt),
    index("reel_renders_episode_created_idx").on(table.episodeId, table.createdAt),
    check("reel_renders_status_valid", sql`${table.status} in ('queued', 'running', 'succeeded', 'failed', 'canceled')`),
  ],
);

/** A connected profile. Kept after disconnecting, without its token, because publications refer to it. */
export const socialAccounts = pgTable(
  "social_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    platform: text("platform").$type<"instagram">().notNull(),
    platformAccountId: text("platform_account_id").notNull(),
    username: text("username").notNull(),
    status: text("status").$type<"active" | "expired" | "revoked">().notNull().default("active"),
    scopes: jsonb("scopes").$type<string[]>().notNull(),
    /** Encrypted with a key that is not in the database. */
    tokenCiphertext: text("token_ciphertext"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    tokenRefreshedAt: timestamp("token_refreshed_at", { withTimezone: true }),
    connectedBy: uuid("connected_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("social_accounts_platform_account_uq").on(table.workspaceId, table.platform, table.platformAccountId),
    // One connected account per platform for now.
    uniqueIndex("social_accounts_connected_uq").on(table.workspaceId, table.platform).where(sql`${table.status} <> 'revoked'`),
    check("social_accounts_status_valid", sql`${table.status} in ('active', 'expired', 'revoked')`),
    check("social_accounts_revoked_without_token", sql`${table.status} <> 'revoked' or ${table.tokenCiphertext} is null`),
  ],
);

/** One attempt to make a video public, with the permission it rests on. */
export const publications = pgTable(
  "publications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    accountId: uuid("account_id").notNull().references(() => socialAccounts.id, { onDelete: "cascade" }),
    videoAssetId: uuid("video_asset_id").references(() => videoAssets.id, { onDelete: "set null" }),
    caption: text("caption").notNull(),
    aiLabel: boolean("ai_label").notNull(),
    /** Identifies the exact video and caption the person saw. */
    fingerprint: text("fingerprint").notNull(),
    /** Who pressed Publish Now. */
    authorizedBy: uuid("authorized_by").references(() => users.id, { onDelete: "set null" }),
    status: text("status").$type<"publishing" | "published" | "failed" | "outcome_unknown" | "canceled">().notNull().default("publishing"),
    containerId: text("container_id"),
    /** Set before the one request that makes it public, so that request is never repeated. */
    publishRequestedAt: timestamp("publish_requested_at", { withTimezone: true }),
    postId: text("post_id"),
    permalink: text("permalink"),
    errorCategory: text("error_category"),
    triggerRunId: text("trigger_run_id"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // One at a time per account, enforced by the database.
    uniqueIndex("publications_active_account_uq").on(table.accountId).where(sql`${table.status} = 'publishing'`),
    index("publications_workspace_video_idx").on(table.workspaceId, table.videoAssetId, table.createdAt),
    check("publications_status_valid", sql`${table.status} in ('publishing', 'published', 'failed', 'outcome_unknown', 'canceled')`),
  ],
);

/** Append-only record of who or what did something to a publication. */
export const publicationEvents = pgTable(
  "publication_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    publicationId: uuid("publication_id").notNull().references(() => publications.id, { onDelete: "cascade" }),
    event: text("event").notNull(),
    /** Null: the worker. */
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    detail: text("detail"),
    createdAt: createdAt(),
  },
  (table) => [index("publication_events_publication_idx").on(table.publicationId, table.createdAt)],
);

/** How a workspace plans and posts. No row means the defaults: nothing is posted by itself. */
export const publishingSettings = pgTable(
  "publishing_settings",
  {
    workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
    /** IANA name; the calendar shows and reads times in it. */
    timeZone: text("time_zone").notNull().default("Asia/Tashkent"),
    mode: text("mode").$type<"manual" | "approval">().notNull().default("manual"),
    updatedAt: updatedAt(),
  },
  (table) => [check("publishing_settings_mode_valid", sql`${table.mode} in ('manual', 'approval')`)],
);

/**
 * One planned post. With an approval it is posted to Instagram at its time;
 * without one it is a plan the person carries out and marks as done.
 */
export const calendarEntries = pgTable(
  "calendar_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id"),
    title: text("title").notNull(),
    note: text("note").notNull().default(""),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    // The plan outlives a deleted draft or video.
    draftId: uuid("draft_id").references(() => contentDrafts.id, { onDelete: "set null" }),
    videoAssetId: uuid("video_asset_id").references(() => videoAssets.id, { onDelete: "set null" }),
    /** The owner who allowed posting exactly `approvedFingerprint` to `approvedAccountId`. */
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAccountId: uuid("approved_account_id").references(() => socialAccounts.id, { onDelete: "set null" }),
    approvedFingerprint: text("approved_fingerprint"),
    aiLabel: boolean("ai_label").notNull().default(false),
    /** The owner knows that this video was posted before. */
    repeat: boolean("repeat").notNull().default(false),
    /** Set once, when its time comes; an entry is never posted twice. */
    publicationId: uuid("publication_id").references(() => publications.id, { onDelete: "set null" }),
    /** Why it was not even tried. */
    problem: text("problem"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("calendar_entries_workspace_time_idx").on(table.workspaceId, table.scheduledAt),
    index("calendar_entries_due_idx").on(table.scheduledAt).where(sql`${table.approvedBy} is not null and ${table.publicationId} is null and ${table.problem} is null and ${table.doneAt} is null`),
    uniqueIndex("calendar_entries_publication_uq").on(table.publicationId),
    foreignKey({ columns: [table.workspaceId, table.brandId], foreignColumns: [brands.workspaceId, brands.id], name: "calendar_entries_brand_tenant_fk" }).onDelete("cascade"),
  ],
);

/**
 * AutoPilot: the owner's standing permission to plan, make and post videos without
 * a review. While `enabled` is false nothing new is made and nothing is posted by it.
 */
export const autopilotSettings = pgTable(
  "autopilot_settings",
  {
    workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
    enabled: boolean("enabled").notNull().default(false),
    /** The owner who switched it on, and the one account they allowed. */
    enabledBy: uuid("enabled_by").references(() => users.id, { onDelete: "set null" }),
    enabledAt: timestamp("enabled_at", { withTimezone: true }),
    accountId: uuid("account_id").references(() => socialAccounts.id, { onDelete: "set null" }),
    /** Whose voice the videos have. Null is the creator's own profile. */
    brandId: uuid("brand_id"),
    direction: text("direction").notNull().default(""),
    language: text("language").$type<ContentLanguage>().notNull().default("uz"),
    visualStyle: text("visual_style").notNull().default("animated_3d"),
    voice: text("voice").notNull().default("Sulafat"),
    /** 1 is Monday, 7 is Sunday. */
    weekdays: jsonb("weekdays").$type<number[]>().notNull().default(sql`'[1,3,5]'::jsonb`),
    /** "18:00", in the time zone of the calendar. */
    postTime: text("post_time").notNull().default("18:00"),
    nextPlanAt: timestamp("next_plan_at", { withTimezone: true }).notNull().defaultNow(),
    /** Why the last attempt to plan did not work, as a category. */
    planProblem: text("plan_problem"),
    statsAt: timestamp("stats_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("autopilot_settings_enabled_idx").on(table.workspaceId).where(sql`${table.enabled}`),
    foreignKey({ columns: [table.workspaceId, table.brandId], foreignColumns: [brands.workspaceId, brands.id], name: "autopilot_settings_brand_tenant_fk" }).onDelete("cascade"),
  ],
);

/** One video AutoPilot makes, from the topic to its place in the calendar. What became of the post is in the calendar entry. */
export const autopilotItems = pgTable(
  "autopilot_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    brandId: uuid("brand_id"),
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
    status: text("status").$type<"planned" | "making" | "scheduled" | "failed" | "canceled">().notNull().default("planned"),
    title: text("title").notNull(),
    angle: text("angle").notNull(),
    /** Why this topic was chosen, shown to the customer. */
    reason: text("reason").notNull().default(""),
    /** Failed attempts to write the script. */
    attempts: integer("attempts").notNull().default(0),
    /** What it waits for or why it failed, as a category. */
    problem: text("problem"),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    episodeId: uuid("episode_id").references(() => storyEpisodes.id, { onDelete: "set null" }),
    /** Null once the customer changed or deleted the entry: from then on it is theirs. */
    calendarEntryId: uuid("calendar_entry_id").references(() => calendarEntries.id, { onDelete: "set null" }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    index("autopilot_items_workspace_time_idx").on(table.workspaceId, table.scheduledAt),
    uniqueIndex("autopilot_items_entry_uq").on(table.calendarEntryId),
    foreignKey({ columns: [table.workspaceId, table.brandId], foreignColumns: [brands.workspaceId, brands.id], name: "autopilot_items_brand_tenant_fk" }).onDelete("cascade"),
    check("autopilot_items_status_valid", sql`${table.status} in ('planned', 'making', 'scheduled', 'failed', 'canceled')`),
  ],
);

/** Numbers of an account's own recent posts, as Instagram last reported them. Null means not reported, never zero. */
export const instagramPosts = pgTable(
  "instagram_posts",
  {
    accountId: uuid("account_id").notNull().references(() => socialAccounts.id, { onDelete: "cascade" }),
    mediaId: text("media_id").notNull(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    title: text("title").notNull().default(""),
    permalink: text("permalink"),
    mediaType: text("media_type").notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true }).notNull(),
    likes: integer("likes"),
    comments: integer("comments"),
    views: integer("views"),
    reach: integer("reach"),
    saved: integer("saved"),
    shares: integer("shares"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.accountId, table.mediaId], name: "instagram_posts_pk" }),
    index("instagram_posts_workspace_time_idx").on(table.workspaceId, table.postedAt),
  ],
);

/**
 * A paid plan of a workspace. No open row means the Free plan. A row is open until
 * it is `expired`; `canceled` keeps the plan until the period ends.
 */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    planId: text("plan_id").notNull(),
    status: text("status").$type<"active" | "past_due" | "canceled" | "expired">().notNull().default("active"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    /** Length so far. The end is always counted from the start, so month ends do not drift. */
    months: integer("months").notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    /** "manual", or the payment provider that owns it. */
    provider: text("provider").notNull().default("manual"),
    providerReference: text("provider_reference"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    uniqueIndex("subscriptions_open_workspace_uq").on(table.workspaceId).where(sql`${table.status} <> 'expired'`),
    index("subscriptions_workspace_created_idx").on(table.workspaceId, table.createdAt),
    check("subscriptions_status_valid", sql`${table.status} in ('active', 'past_due', 'canceled', 'expired')`),
    check("subscriptions_period_valid", sql`${table.months} > 0 and ${table.endsAt} >= ${table.startedAt}`),
  ],
);

/** What a workspace can spend now. Locked for every change; `credit_ledger` explains each one. */
export const creditAccounts = pgTable(
  "credit_accounts",
  {
    workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id, { onDelete: "cascade" }),
    /** Monthly credits of the plan; what is left is lost when the month ends. */
    allowance: integer("allowance").notNull().default(0),
    allowanceTotal: integer("allowance_total").notNull().default(0),
    /** Credits given or bought separately; they do not expire. */
    extra: integer("extra").notNull().default(0),
    /** The month the allowance belongs to; empty before the first one. */
    periodKey: text("period_key").notNull().default(""),
    periodStart: timestamp("period_start", { withTimezone: true }),
    subscriptionId: uuid("subscription_id"),
    updatedAt: updatedAt(),
  },
  (table) => [check("credit_accounts_nonnegative", sql`${table.allowance} >= 0 and ${table.allowanceTotal} >= 0 and ${table.extra} >= 0`)],
);

/** Append-only. The sums of the two change columns are the balances of the account. */
export const creditLedger = pgTable(
  "credit_ledger",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    type: text("type").$type<"allowance" | "allowance_expired" | "plan_change" | "hold" | "refund" | "adjustment">().notNull(),
    /** Names the one thing that caused this entry, so it cannot be written twice. */
    entryKey: text("entry_key").notNull(),
    allowanceChange: integer("allowance_change").notNull(),
    extraChange: integer("extra_change").notNull(),
    balanceAfter: integer("balance_after").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (table) => [
    uniqueIndex("credit_ledger_workspace_key_uq").on(table.workspaceId, table.entryKey),
    index("credit_ledger_workspace_created_idx").on(table.workspaceId, table.createdAt),
    check("credit_ledger_changes", sql`(${table.allowanceChange} <> 0 or ${table.extraChange} <> 0) and ${table.balanceAfter} >= 0`),
  ],
);

/** What one generation costs the customer. What it costs us is in `ai_usage`. */
export const creditCharges = pgTable(
  "credit_charges",
  {
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    /** The `generation_runs` or `generation_jobs` row. */
    reference: uuid("reference").notNull(),
    kind: text("kind").$type<"text" | "voice" | "video">().notNull(),
    status: text("status").$type<"held" | "charged" | "refunded">().notNull().default("held"),
    fromAllowance: integer("from_allowance").notNull(),
    fromExtra: integer("from_extra").notNull(),
    periodKey: text("period_key").notNull(),
    createdAt: createdAt(),
    settledAt: timestamp("settled_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.reference], name: "credit_charges_pk" }),
    index("credit_charges_period_idx").on(table.workspaceId, table.periodKey, table.kind),
    check("credit_charges_valid", sql`${table.status} in ('held', 'charged', 'refunded') and ${table.kind} in ('text', 'voice', 'video') and ${table.fromAllowance} >= 0 and ${table.fromExtra} >= 0`),
  ],
);

/** Append-only audit of plan and balance decisions: who, what, why. */
export const billingEvents = pgTable(
  "billing_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    /** "user:<id>", "provider:<name>" or "system". */
    actor: text("actor").notNull(),
    reason: text("reason").notNull(),
    /** What was asked for; a repeated key must ask for the same. */
    request: jsonb("request").$type<Record<string, unknown>>().notNull(),
    before: jsonb("before").$type<Record<string, unknown>>().notNull(),
    after: jsonb("after").$type<Record<string, unknown>>().notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (table) => [
    uniqueIndex("billing_events_workspace_key_uq").on(table.workspaceId, table.idempotencyKey),
    index("billing_events_workspace_created_idx").on(table.workspaceId, table.createdAt),
  ],
);

/**
 * One purchase. The price and contents are fixed when it is made. No foreign key:
 * records of payments stay when the workspace is deleted.
 */
export const paymentOrders = pgTable(
  "payment_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    kind: text("kind").$type<"plan" | "credits">().notNull(),
    planId: text("plan_id"),
    months: integer("months"),
    credits: integer("credits"),
    /** Whole so'm. */
    amountUzs: integer("amount_uzs").notNull(),
    provider: text("provider").notNull(),
    /** The provider's ID of the payment, once paid. */
    providerReference: text("provider_reference"),
    status: text("status").$type<"pending" | "paid" | "refunded">().notNull().default("pending"),
    idempotencyKey: text("idempotency_key").notNull(),
    /** The provider's payment page, kept so that a repeated click opens the same one. */
    checkoutUrl: text("checkout_url"),
    createdAt: createdAt(),
    /** No new payment may begin after this. One already made is still accepted. */
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** When the plan or credits were given. Paid without it: an administrator has to look. */
    fulfilledAt: timestamp("fulfilled_at", { withTimezone: true }),
    refundedAt: timestamp("refunded_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("payment_orders_workspace_key_uq").on(table.workspaceId, table.idempotencyKey),
    uniqueIndex("payment_orders_provider_reference_uq").on(table.provider, table.providerReference),
    index("payment_orders_workspace_created_idx").on(table.workspaceId, table.createdAt),
    index("payment_orders_paid_idx").on(table.paidAt).where(sql`${table.status} <> 'pending'`),
    check("payment_orders_status_valid", sql`${table.status} in ('pending', 'paid', 'refunded') and ${table.amountUzs} > 0 and (${table.status} = 'pending' or (${table.paidAt} is not null and ${table.providerReference} is not null))`),
    check("payment_orders_item_valid", sql`(${table.kind} = 'plan' and ${table.planId} is not null and coalesce(${table.months}, 0) > 0) or (${table.kind} = 'credits' and coalesce(${table.credits}, 0) > 0)`),
  ],
);

/** Payments as Payme's Merchant API sees them. Times are its milliseconds, so a repeated question gets the same answer. */
export const paymeTransactions = pgTable(
  "payme_transactions",
  {
    /** Payme's ID. */
    id: text("id").primaryKey(),
    orderId: uuid("order_id").notNull().references(() => paymentOrders.id),
    amountTiyin: bigint("amount_tiyin", { mode: "number" }).notNull(),
    /** 1 created, 2 performed, -1 canceled before and -2 after it was performed. */
    state: integer("state").$type<1 | 2 | -1 | -2>().notNull().default(1),
    reason: integer("reason"),
    /** When Payme created it; the 12 hours count from here. */
    paymeTime: bigint("payme_time", { mode: "number" }).notNull(),
    createTime: bigint("create_time", { mode: "number" }).notNull(),
    performTime: bigint("perform_time", { mode: "number" }).notNull().default(0),
    cancelTime: bigint("cancel_time", { mode: "number" }).notNull().default(0),
  },
  (table) => [
    uniqueIndex("payme_transactions_open_order_uq").on(table.orderId).where(sql`${table.state} > 0`),
    index("payme_transactions_time_idx").on(table.paymeTime),
    check("payme_transactions_valid", sql`${table.state} in (1, 2, -1, -2) and ${table.amountTiyin} > 0`),
  ],
);

export type PaymeTransaction = typeof paymeTransactions.$inferSelect;
export type PaymentOrder = typeof paymentOrders.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type CreditAccount = typeof creditAccounts.$inferSelect;
export type SocialAccount = typeof socialAccounts.$inferSelect;
export type CalendarEntry = typeof calendarEntries.$inferSelect;
export type Publication = typeof publications.$inferSelect;
export type StoryMedia = typeof storyMedia.$inferSelect;
export type ReelRender = typeof reelRenders.$inferSelect;
export type User = typeof users.$inferSelect;
export type StorySeries = typeof storySeries.$inferSelect;
export type StoryEpisode = typeof storyEpisodes.$inferSelect;
export type Brand = typeof brands.$inferSelect;
export type WorkspaceSettings = typeof workspaceSettings.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type AutopilotSettings = typeof autopilotSettings.$inferSelect;
export type AutopilotItem = typeof autopilotItems.$inferSelect;
export type InstagramPost = typeof instagramPosts.$inferSelect;
export type CreatorProfile = typeof creatorProfiles.$inferSelect;
export type ContentIdea = typeof contentIdeas.$inferSelect;
export type ContentDraft = typeof contentDrafts.$inferSelect;
export type DraftRevision = typeof draftRevisions.$inferSelect;
