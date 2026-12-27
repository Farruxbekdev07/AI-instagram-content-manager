import type {
  ContentDraft,
  ContentIdea,
  CreatorProfile,
  CreatorGoals,
  CreatorAudience,
  DraftBody,
  DraftRevision,
} from "./db/schema";

export type CreatorProfileInput = {
  niche: string;
  subNiches: string[];
  targetAudience: CreatorAudience;
  goals: CreatorGoals;
  language: string;
  tone: string;
  preferredFormats: string[];
  constraints: string[];
};

export type IdeaInput = {
  title: string;
  description: string;
  targetAudience: string;
  contentFormat: string;
  hook: string;
  angle?: string;
  outline?: string[];
  callToAction?: string;
  rationale?: string;
  generationRunId?: string | null;
  status?: "proposed" | "saved" | "dismissed" | "converted";
};

export type DraftInput = {
  title: string;
  draftType: "caption" | "carousel" | "reel_script" | "story";
  body: DraftBody;
  sourceIdeaId: string | null;
  generationRunId?: string | null;
  status?: "draft" | "ready" | "archived";
};

export interface WorkspaceContentRepository {
  getProfile(workspaceId: string): Promise<CreatorProfile | null>;
  saveProfile(workspaceId: string, input: CreatorProfileInput): Promise<CreatorProfile>;
  listIdeas(workspaceId: string, options?: { limit?: number; offset?: number }): Promise<ContentIdea[]>;
  getIdea(workspaceId: string, ideaId: string): Promise<ContentIdea | null>;
  createIdea(workspaceId: string, input: IdeaInput): Promise<ContentIdea>;
  updateIdea(workspaceId: string, ideaId: string, input: IdeaInput): Promise<ContentIdea | null>;
  deleteIdea(workspaceId: string, ideaId: string): Promise<boolean>;
  listDrafts(workspaceId: string, options?: { limit?: number; offset?: number }): Promise<ContentDraft[]>;
  getDraft(workspaceId: string, draftId: string): Promise<ContentDraft | null>;
  getDraftRevisions(workspaceId: string, draftId: string): Promise<DraftRevision[]>;
  createDraft(workspaceId: string, input: DraftInput, changeDescription?: string): Promise<ContentDraft | null>;
  updateDraft(workspaceId: string, draftId: string, input: DraftInput, changeDescription?: string): Promise<ContentDraft | null>;
  duplicateDraft(workspaceId: string, draftId: string): Promise<ContentDraft | null>;
  restoreDraftRevision(workspaceId: string, draftId: string, revisionId: string): Promise<ContentDraft | null>;
  deleteDraft(workspaceId: string, draftId: string): Promise<boolean>;
}

export class ContentService {
  constructor(private readonly repository: WorkspaceContentRepository) {}

  getProfile(workspaceId: string) { return this.repository.getProfile(workspaceId); }
  saveProfile(workspaceId: string, input: CreatorProfileInput) { return this.repository.saveProfile(workspaceId, input); }
  listIdeas(workspaceId: string) { return this.repository.listIdeas(workspaceId); }
  getIdea(workspaceId: string, ideaId: string) { return this.repository.getIdea(workspaceId, ideaId); }
  createIdea(workspaceId: string, input: IdeaInput) { return this.repository.createIdea(workspaceId, input); }
  updateIdea(workspaceId: string, ideaId: string, input: IdeaInput) { return this.repository.updateIdea(workspaceId, ideaId, input); }
  deleteIdea(workspaceId: string, ideaId: string) { return this.repository.deleteIdea(workspaceId, ideaId); }
  listDrafts(workspaceId: string) { return this.repository.listDrafts(workspaceId); }
  getDraft(workspaceId: string, draftId: string) { return this.repository.getDraft(workspaceId, draftId); }
  getDraftRevisions(workspaceId: string, draftId: string) { return this.repository.getDraftRevisions(workspaceId, draftId); }
  createDraft(workspaceId: string, input: DraftInput) { return this.repository.createDraft(workspaceId, input, "Created draft"); }
  updateDraft(workspaceId: string, draftId: string, input: DraftInput) { return this.repository.updateDraft(workspaceId, draftId, input, "Edited draft"); }
  duplicateDraft(workspaceId: string, draftId: string) { return this.repository.duplicateDraft(workspaceId, draftId); }
  restoreDraftRevision(workspaceId: string, draftId: string, revisionId: string) { return this.repository.restoreDraftRevision(workspaceId, draftId, revisionId); }
  deleteDraft(workspaceId: string, draftId: string) { return this.repository.deleteDraft(workspaceId, draftId); }
}

export type DraftType = DraftInput["draftType"];
export type IdeaStatus = NonNullable<IdeaInput["status"]>;
