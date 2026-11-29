import type { ReferencePaper, ReferenceSettings } from "@fastwrite/shared";
import { mkdir, readFile, rename, writeFile, open, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import { normalizePublicationTarget, paperSkillForProfile, type AccountUser, type AgentRun, type AgentTaskPlan, type AuditEvent, type ChangeSet, type ClaimEvidenceLink, type ClaimRelation, type CommentMessage, type CommentThread, type CollaborationReviewSession, type CollaborationCheckpoint, type CompileRecord, type DraftPlan, type ExternalIdentity, type FastReadBundleReceipt, type GithubSyncRun, type HarnessProfile, type Invitation, type IssueResolution, type MetadataObservation, type PaperClaim, type PaperMemory, type PaperProject, type ProjectAclRule, type ProjectMember, type ProjectResearchWork, type ProjectShare, type ResearchIdentifier, type ResearchRun, type ResearchWork, type ReviewReport, type ReviewSnapshot, type ShareComment, type SourceEvidence, type Team, type TeamGroupBinding, type TeamMember, type UploadSession } from "@fastwrite/shared";
import type { HarnessRun, HarnessSession, McpAuditRecord } from "@fastwrite/harness-protocol";
import type { AccessRequest, NotificationDelivery, NotificationPreference, UserNotification, SupportAccessRequest } from "@fastwrite/shared";
import type { JobRecord } from "../jobs/job-queue";
import type { Link, Transaction } from "@fastrd/fastcas/server";

export interface FileVersionRecord {
  version: number;
  updatedAt: string;
}

export interface DatabaseState {
  fastReadConnections?: import("../research/fastread-integration").FastReadConnection[];
  fastReadFeedback?: import("../research/fastread-integration").FastReadFeedback[];
  mcpAccessTokens?: import("../mcp/access-tokens").McpAccessToken[];
  referencePapers: ReferencePaper[];
  referenceSettings: ReferenceSettings[];
  schemaVersion: number;
  projects: PaperProject[];
  uploadSessions: UploadSession[];
  fileVersions: Record<string, Record<string, FileVersionRecord>>;
  agentRuns: AgentRun[];
  harnessRuns: HarnessRun[];
  harnessSessions: HarnessSession[];
  mcpAudits: McpAuditRecord[];
  changeSets: ChangeSet[];
  draftPlans: DraftPlan[];
  reviewSnapshots: ReviewSnapshot[];
  reviewReports: ReviewReport[];
  paperMemories: PaperMemory[];
  agentTaskPlans: AgentTaskPlan[];
  issueResolutions: IssueResolution[];
  compileRecords: CompileRecord[];
  githubSyncRuns: GithubSyncRun[];
  researchWorks: ResearchWork[];
  projectResearchWorks: ProjectResearchWork[];
  researchIdentifiers: ResearchIdentifier[];
  metadataObservations: MetadataObservation[];
  sourceEvidence: SourceEvidence[];
  paperClaims: PaperClaim[];
  claimEvidenceLinks: ClaimEvidenceLink[];
  researchRuns: ResearchRun[];
  researchScreening: import("@fastwrite/shared").ResearchScreeningRecord[];
  claimRelations: ClaimRelation[];
  fastReadBundles: FastReadBundleReceipt[];
  projectShares: ProjectShare[];
  shareComments: ShareComment[];
  users: AccountUser[];
  externalIdentities: ExternalIdentity[];
  localCredentials: Array<{ userId: string; passwordHash: string }>;
  fastcasSignups: Array<{ bindingHash: string; subject: string; issuer: string; email: string; displayName: string; returnTo: string; expiresAt: number; prepared?: { user: AccountUser; loginEmail: string; passwordHash: string } }>;
  fastcasTransactions: Transaction[];
  fastcasLinks: Array<{ issuer: string; userId: string; link: Link }>;
  fastcasEvents: Array<{ id: string; issuer: string; processedAt: string }>;
  sessions: Array<{ id: string; userId: string; tokenHash: string; expiresAt: string; refreshTokenHash?: string; refreshExpiresAt?: string; familyId?: string; idpGroups?: string[]; revokedAt?: string; createdAt: string; authenticatedAt?: string; authSource?: "local" | "external" | "fastcas"; casIssuer?: string; casSub?: string; casSid?: string; casLinkId?: string; casLinkVersion?: number; casVerifiedEmail?: string; casHarness?: import("../auth/harness-credentials").HarnessCredential }>;
  teams: Team[];
  teamMembers: TeamMember[];
  teamGroupBindings: TeamGroupBinding[];
  projectMembers: ProjectMember[];
  projectAclRules: ProjectAclRule[];
  invitations: Invitation[];
  accessRequests: AccessRequest[];
  notifications: UserNotification[];
  notificationPreferences: NotificationPreference[];
  notificationDeliveries: NotificationDelivery[];
  auditEvents: AuditEvent[];
  harnessProfiles: HarnessProfile[];
  encryptedSecrets: Array<{ id: string; cipherText: string; iv: string; authTag: string; fingerprint: string; createdAt: string; replacedAt?: string }>;
  collaborationDocuments: Array<{ id: string; projectId: string; path: string; status: "active" | "archived"; fileVersion: number; createdAt: string; updatedAt: string }>;
  yDocumentSnapshots: Array<{ documentId: string; sequence: number; update: string; createdAt: string }>;
  yDocumentUpdates: Array<{ documentId: string; sequence: number; update: string; bytes: number; createdAt: string }>;
  commentThreads: CommentThread[];
  commentMessages: CommentMessage[];
  collaborationReviewSessions: CollaborationReviewSession[];
  collaborationCheckpoints: CollaborationCheckpoint[];
  skillReleaseOverrides: Array<{ skillId: string; revoked: boolean; reason: string; actorUserId?: string; createdAt: string; eval?: { status: "not-run" | "passed" | "failed"; score?: number; message?: string; checkedAt: string } }>;
  jobs: JobRecord[];
  supportAccessRequests: SupportAccessRequest[];
  experimentRuns: Array<{ id: string; projectId: string; projectVersion: number; scriptPath: string; status: "queued" | "running" | "completed" | "failed" | "cancelled"; authorization: "user-approved"; inputSnapshotHash?: string; result?: { success: boolean; exitCode: number; log: string; artifactPaths: string[]; runId: string }; jobId?: string; createdAt: string; updatedAt: string }>;
}

export const CURRENT_SCHEMA_VERSION = 18;
const EMPTY_DATABASE: DatabaseState = { mcpAccessTokens: [], referencePapers: [], referenceSettings: [], schemaVersion: CURRENT_SCHEMA_VERSION, projects: [], uploadSessions: [], fileVersions: {}, agentRuns: [], harnessRuns: [], harnessSessions: [], mcpAudits: [], changeSets: [], draftPlans: [], reviewSnapshots: [], reviewReports: [], paperMemories: [], agentTaskPlans: [], issueResolutions: [], compileRecords: [], githubSyncRuns: [], researchWorks: [], projectResearchWorks: [], researchIdentifiers: [], metadataObservations: [], sourceEvidence: [], paperClaims: [], claimEvidenceLinks: [], researchRuns: [], researchScreening: [], fastReadBundles: [], claimRelations: [], projectShares: [], shareComments: [], users: [], externalIdentities: [], fastcasSignups: [], fastcasTransactions: [], fastcasLinks: [], fastcasEvents: [], sessions: [], teams: [], teamMembers: [], teamGroupBindings: [], projectMembers: [], projectAclRules: [], invitations: [], accessRequests: [], notifications: [], notificationPreferences: [], notificationDeliveries: [], auditEvents: [], harnessProfiles: [], encryptedSecrets: [], localCredentials: [], collaborationDocuments: [], yDocumentSnapshots: [], yDocumentUpdates: [], commentThreads: [], commentMessages: [], collaborationReviewSessions: [], collaborationCheckpoints: [], skillReleaseOverrides: [], jobs: [], supportAccessRequests: [], experimentRuns: [] };

export class JsonDatabase {
  private state: DatabaseState = structuredClone(EMPTY_DATABASE);
  private writeQueue: Promise<void> = Promise.resolve();
  private mutationQueue: Promise<void> = Promise.resolve();
  private primaryPersistence?: (state: DatabaseState) => Promise<void>;
  private readonly path: string;
  private persistedContents: string | null = null;

  constructor(readonly dataDirectory: string) {
    this.path = join(dataDirectory, "database.json");
  }

  async initialize({ readOnly = false } = {}): Promise<void> {
    if (!readOnly) await mkdir(dirname(this.path), { recursive: true });
    try {
      this.persistedContents = await readFile(this.path, "utf8");
      const parsed = JSON.parse(this.persistedContents) as Partial<DatabaseState>;
      const originalSchemaVersion = Number.isInteger(parsed.schemaVersion) ? parsed.schemaVersion! : 1;
      const migratedState: DatabaseState = {
        fastReadConnections: parsed.fastReadConnections ?? [],
        fastReadFeedback: parsed.fastReadFeedback ?? [],
        mcpAccessTokens: parsed.mcpAccessTokens ?? [],
        referencePapers: parsed.referencePapers ?? [],
        referenceSettings: parsed.referenceSettings ?? [],
        schemaVersion: originalSchemaVersion,
        projects: parsed.projects ?? [],
        uploadSessions: parsed.uploadSessions ?? [],
        fileVersions: parsed.fileVersions ?? {},
        agentRuns: parsed.agentRuns ?? [],
        harnessRuns: parsed.harnessRuns ?? [],
        harnessSessions: parsed.harnessSessions ?? [],
        mcpAudits: parsed.mcpAudits ?? [],
        changeSets: parsed.changeSets ?? [],
        draftPlans: parsed.draftPlans ?? [],
        reviewSnapshots: parsed.reviewSnapshots ?? [],
        reviewReports: parsed.reviewReports ?? [],
        paperMemories: parsed.paperMemories ?? [],
        agentTaskPlans: parsed.agentTaskPlans ?? [],
        issueResolutions: parsed.issueResolutions ?? [],
        compileRecords: parsed.compileRecords ?? [],
        githubSyncRuns: parsed.githubSyncRuns ?? [],
        researchWorks: parsed.researchWorks ?? [],
        projectResearchWorks: parsed.projectResearchWorks ?? [],
        researchIdentifiers: parsed.researchIdentifiers ?? [],
        metadataObservations: parsed.metadataObservations ?? [],
        sourceEvidence: parsed.sourceEvidence ?? [],
        paperClaims: parsed.paperClaims ?? [],
        claimEvidenceLinks: parsed.claimEvidenceLinks ?? [],
        researchRuns: parsed.researchRuns ?? [],
        researchScreening: parsed.researchScreening ?? [],
        fastReadBundles: parsed.fastReadBundles ?? [],
        claimRelations: parsed.claimRelations ?? []
        ,projectShares: parsed.projectShares ?? [], shareComments: parsed.shareComments ?? [], skillReleaseOverrides: parsed.skillReleaseOverrides ?? [],
        fastcasSignups: parsed.fastcasSignups ?? [], fastcasTransactions: parsed.fastcasTransactions ?? [], fastcasLinks: parsed.fastcasLinks ?? [], fastcasEvents: parsed.fastcasEvents ?? [], users: parsed.users ?? [], externalIdentities: parsed.externalIdentities ?? [], localCredentials: parsed.localCredentials ?? [], sessions: parsed.sessions ?? [], teams: parsed.teams ?? [], teamMembers: parsed.teamMembers ?? [], teamGroupBindings: parsed.teamGroupBindings ?? [], projectMembers: parsed.projectMembers ?? [], projectAclRules: parsed.projectAclRules ?? [], invitations: parsed.invitations ?? [], accessRequests: parsed.accessRequests ?? [], notifications: parsed.notifications ?? [], notificationPreferences: parsed.notificationPreferences ?? [], notificationDeliveries: parsed.notificationDeliveries ?? [], auditEvents: parsed.auditEvents ?? [], harnessProfiles: parsed.harnessProfiles ?? [], encryptedSecrets: parsed.encryptedSecrets ?? [], collaborationDocuments: parsed.collaborationDocuments ?? [], yDocumentSnapshots: parsed.yDocumentSnapshots ?? [], yDocumentUpdates: parsed.yDocumentUpdates ?? [], commentThreads: parsed.commentThreads ?? [], commentMessages: parsed.commentMessages ?? [], collaborationReviewSessions: parsed.collaborationReviewSessions ?? [], collaborationCheckpoints: parsed.collaborationCheckpoints ?? [], jobs: parsed.jobs ?? [], supportAccessRequests: parsed.supportAccessRequests ?? [], experimentRuns: parsed.experimentRuns ?? []
      };
      this.state = migrate(migratedState);
      let migrated = false;
      const normalizeSkill = (record: { skill: PaperProject["skill"]; publicationTarget?: PaperProject["publicationTarget"] }) => {
        const normalized = paperSkillForProfile(record.skill?.venue ?? record.skill?.id);
        if (record.skill?.id !== normalized.id || record.skill?.name !== normalized.name || record.skill?.venue !== normalized.venue) {
          record.skill = normalized;
          migrated = true;
        }
        if (record.publicationTarget) {
          const target = normalizePublicationTarget(record.publicationTarget, normalized.id);
          if (target && JSON.stringify(target) !== JSON.stringify(record.publicationTarget)) { record.publicationTarget = target; migrated = true; }
          else if (!target) { delete record.publicationTarget; migrated = true; }
        }
      };
      for (const project of this.state.projects) normalizeSkill(project);
      for (const run of this.state.agentRuns) normalizeSkill(run);
      for (const run of this.state.harnessRuns) {
        if (!Array.isArray(run.events)) { run.events = []; migrated = true; }
        if (!Array.isArray(run.approvals)) { run.approvals = []; migrated = true; }
      }
      for (const snapshot of this.state.reviewSnapshots) normalizeSkill(snapshot);
      for (const resolution of this.state.issueResolutions) normalizeSkill(resolution);
      if (!readOnly && (migrated || originalSchemaVersion !== CURRENT_SCHEMA_VERSION)) await this.flush();
    } catch (error) {
      if (readOnly || (error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await this.flush();
    }
  }

  snapshot(): DatabaseState {
    return structuredClone(this.state);
  }

  // In cutover mode PostgreSQL is authoritative. Keep the imported JSON source
  // available as an offline snapshot and acknowledge only committed changes.
  setPrimaryPersistence(commit: (state: DatabaseState) => Promise<void>): void { this.primaryPersistence = commit; }

  version(): number {
    return this.state.schemaVersion;
  }

  async replaceState(state: DatabaseState, { persistLocal = true } = {}): Promise<void> {
    const previous = structuredClone(this.state);
    try {
      const next = migrate(structuredClone(state));
      enforceCapacity(next);
      if (this.primaryPersistence) await this.primaryPersistence(next);
      this.state = next;
      if (!this.primaryPersistence && persistLocal) await this.flush();
    }
    catch (error) { this.state = previous; throw error; }
  }

  // A guard runs at queue entry, before a snapshot is changed. It must not await
  // another mutation on this database, which would wait behind itself.
  async mutate<T>(mutation: (state: DatabaseState) => T, guard?: () => void | Promise<void>): Promise<T> {
    const operation = this.mutationQueue.then(async () => {
      await guard?.();
      return this.applyMutation(mutation);
    });
    this.mutationQueue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async applyMutation<T>(mutation: (state: DatabaseState) => T): Promise<T> {
    const before = structuredClone(this.state);
    let primaryCommitted = false;
    try {
      const next = structuredClone(before);
      const result = mutation(next);
      for (const session of next.sessions) if (session.revokedAt || (session.refreshExpiresAt ?? session.expiresAt) <= new Date().toISOString()) delete session.casHarness;
      enforceCapacity(next);
      if (this.primaryPersistence) { await this.primaryPersistence(structuredClone(next)); primaryCommitted = true; }
      this.state = next;
      if (!this.primaryPersistence) await this.flush();
      return structuredClone(result);
    } catch (error) {
      if (!primaryCommitted) this.state = before;
      throw error;
    }
  }

  async deleteProject(projectId: string): Promise<void> {
    await this.mutate((state) => {
      state.projects = state.projects.filter((item) => item.id !== projectId);
      state.referencePapers = state.referencePapers.filter(item => item.projectId !== projectId);
      state.referenceSettings = state.referenceSettings.filter(item => item.projectId !== projectId);
      state.jobs = state.jobs.filter(item => item.policy?.projectId !== projectId);
      state.uploadSessions = state.uploadSessions.filter((item) => item.projectId !== projectId);
      state.agentRuns = state.agentRuns.filter((item) => item.projectId !== projectId);
      state.changeSets = state.changeSets.filter((item) => item.projectId !== projectId);
      state.draftPlans = state.draftPlans.filter((item) => item.projectId !== projectId);
      state.reviewSnapshots = state.reviewSnapshots.filter((item) => item.projectId !== projectId);
      state.reviewReports = state.reviewReports.filter((item) => item.projectId !== projectId);
      state.paperMemories = state.paperMemories.filter((item) => item.projectId !== projectId);
      state.agentTaskPlans = state.agentTaskPlans.filter((item) => item.projectId !== projectId);
      state.issueResolutions = state.issueResolutions.filter((item) => item.projectId !== projectId);
      state.compileRecords = state.compileRecords.filter((item) => item.projectId !== projectId);
      state.githubSyncRuns = state.githubSyncRuns.filter((item) => item.projectId !== projectId);
      const claimIds = new Set(state.paperClaims.filter((item) => item.projectId === projectId).map((item) => item.id));
      const candidateWorkIds = new Set(state.projectResearchWorks.filter((item) => item.projectId === projectId).map((item) => item.workId));
      state.projectResearchWorks = state.projectResearchWorks.filter((item) => item.projectId !== projectId);
      state.sourceEvidence = state.sourceEvidence.filter((item) => item.projectId !== projectId);
      state.paperClaims = state.paperClaims.filter((item) => item.projectId !== projectId);
      state.claimEvidenceLinks = state.claimEvidenceLinks.filter((item) => !claimIds.has(item.claimId));
      state.claimRelations = state.claimRelations.filter((item) => item.projectId !== projectId);
      state.researchRuns = state.researchRuns.filter((item) => item.projectId !== projectId);
      state.fastReadBundles = state.fastReadBundles.filter((item) => item.projectId !== projectId);
      const orphanedWorkIds = new Set([...candidateWorkIds].filter((workId) => !state.projectResearchWorks.some((item) => item.workId === workId)));
      state.researchWorks = state.researchWorks.filter((item) => !orphanedWorkIds.has(item.id));
      state.researchIdentifiers = state.researchIdentifiers.filter((item) => !orphanedWorkIds.has(item.workId));
      state.metadataObservations = state.metadataObservations.filter((item) => !orphanedWorkIds.has(item.workId));
      const shareIds = new Set(state.projectShares.filter((item) => item.projectId === projectId).map((item) => item.id));
      state.projectShares = state.projectShares.filter((item) => item.projectId !== projectId);
      state.shareComments = state.shareComments.filter((item) => item.projectId !== projectId && !shareIds.has(item.shareId));
      state.projectMembers = state.projectMembers.filter((item) => item.projectId !== projectId);
      state.projectAclRules = state.projectAclRules.filter((item) => item.projectId !== projectId);
      state.invitations = state.invitations.filter((item) => item.resourceType !== "project" || item.resourceId !== projectId);
      state.accessRequests = state.accessRequests.filter((item) => item.projectId !== projectId);
      state.notifications = state.notifications.filter((item) => item.projectId !== projectId);
      const documentIds = new Set(state.collaborationDocuments.filter((item) => item.projectId === projectId).map((item) => item.id));
      state.collaborationDocuments = state.collaborationDocuments.filter((item) => item.projectId !== projectId);
      state.yDocumentSnapshots = state.yDocumentSnapshots.filter((item) => !documentIds.has(item.documentId));
      state.yDocumentUpdates = state.yDocumentUpdates.filter((item) => !documentIds.has(item.documentId));
      const threadIds = new Set(state.commentThreads.filter((item) => item.projectId === projectId).map((item) => item.id));
      state.commentThreads = state.commentThreads.filter((item) => item.projectId !== projectId);
      state.collaborationReviewSessions = state.collaborationReviewSessions.filter(item => item.projectId !== projectId);
      state.collaborationCheckpoints = state.collaborationCheckpoints.filter(item => item.projectId !== projectId);
      state.commentMessages = state.commentMessages.filter((item) => !threadIds.has(item.threadId));
      state.mcpAccessTokens = (state.mcpAccessTokens ?? []).filter(item => item.projectId !== projectId);
      delete state.fileVersions[projectId];
    });
  }

  private async flush(): Promise<void> {
    const serialized = JSON.stringify(this.state, null, 2);
    const write = this.writeQueue.then(async () => {
      const temporaryPath = `${this.path}.${process.pid}.${crypto.randomUUID()}.tmp`;
      await mkdir(dirname(this.path), { recursive: true });
      const lockPath = `${this.path}.write.lock`;
      const lock = await open(lockPath, "wx", 0o600).catch((error) => {
        if (error.code === "EEXIST") throw new Error("Database writer already active; run only one FastWrite server per data directory. Remove a stale database.json.write.lock only after stopping all processes.");
        throw error;
      });
      try {
        const current = await readFile(this.path, "utf8").catch((error) => { if (error.code === "ENOENT") return null; throw error; });
        if (current !== this.persistedContents) throw new Error("Database changed by another writer; restart FastWrite before writing. Stale state was not saved.");
        await writeFile(temporaryPath, serialized, { encoding: "utf8", mode: 0o600 });
        await rename(temporaryPath, this.path);
        this.persistedContents = serialized;
      } finally {
        await lock.close();
        await unlink(lockPath);
        await unlink(temporaryPath).catch(() => undefined);
      }
    });
    // Keep the queue usable after a transient filesystem failure (for example,
    // a test data directory being removed during shutdown). The caller still
    // observes the original failure, while later writes are not poisoned.
    this.writeQueue = write.catch(() => undefined);
    return write;
  }
}

function migrate(state: DatabaseState): DatabaseState {
  state.projectShares ??= [];
  state.shareComments ??= [];
  state.users ??= [];
  state.externalIdentities ??= [];
  state.localCredentials ??= [];
  state.sessions ??= [];
  state.fastcasSignups ??= [];
  state.fastcasTransactions ??= [];
  state.fastcasLinks ??= [];
  state.fastcasEvents ??= [];
  state.teams ??= [];
  state.teamMembers ??= [];
  state.projectMembers ??= [];
  state.projectAclRules ??= [];
  state.invitations ??= [];
  state.accessRequests ??= [];
  state.notifications ??= [];
  state.notificationPreferences ??= [];
  state.notificationDeliveries ??= [];
  for (const notification of state.notifications) notification.inApp ??= true;
  state.auditEvents ??= [];
  state.harnessProfiles ??= [];
  state.encryptedSecrets ??= [];
  state.collaborationDocuments ??= [];
  state.yDocumentSnapshots ??= [];
  state.yDocumentUpdates ??= [];
  state.commentThreads ??= [];
  state.collaborationReviewSessions ??= [];
  state.collaborationCheckpoints ??= [];
  state.commentMessages ??= [];
  state.skillReleaseOverrides ??= [];
  state.jobs ??= [];
  state.supportAccessRequests ??= [];
  if (state.schemaVersion < 2) {
    state.researchWorks ??= [];
    state.projectResearchWorks ??= [];
    state.researchIdentifiers ??= [];
    state.metadataObservations ??= [];
    state.sourceEvidence ??= [];
    state.paperClaims ??= [];
    state.claimEvidenceLinks ??= [];
    state.researchRuns ??= [];
    state.schemaVersion = 2;
  }
  if (state.schemaVersion < 3) {
    state.fastReadBundles ??= [];
    state.schemaVersion = 3;
  }
  if (state.schemaVersion < 4) {
    state.claimRelations ??= [];
    state.schemaVersion = 4;
  }
  if (state.schemaVersion < 5) state.schemaVersion = 5;
  if (state.schemaVersion < 6) state.schemaVersion = 6;
  if (state.schemaVersion < 7) state.schemaVersion = 7;
  if (state.schemaVersion < 8) state.schemaVersion = 8;
  if (state.schemaVersion < 9) state.schemaVersion = 9;
  if (state.schemaVersion < 10) state.schemaVersion = 10;
  if (state.schemaVersion < 11) state.schemaVersion = 11;
  if (state.schemaVersion < 12) state.schemaVersion = 12;
  if (state.schemaVersion < 13) { state.teamGroupBindings ??= []; state.schemaVersion = 13; }
  if (state.schemaVersion < 14) { state.skillReleaseOverrides ??= []; state.schemaVersion = 14; }
  if (state.schemaVersion < 15) state.schemaVersion = 15;
  state.referencePapers ??= [];
  state.referenceSettings ??= [];
  if (state.schemaVersion < 16) state.schemaVersion = 16;
  state.researchScreening ??= [];
  if (state.schemaVersion < 17) state.schemaVersion = 17;
  state.mcpAccessTokens ??= [];
  if (state.schemaVersion < 18) state.schemaVersion = 18;
  if (state.schemaVersion > CURRENT_SCHEMA_VERSION) throw new Error(`Unsupported database schema version ${state.schemaVersion}`);
  return state;
}

function enforceCapacity(state: DatabaseState): void {
  const maxWorks = Number.parseInt(process.env.FASTWRITE_MAX_RESEARCH_WORKS_PER_PROJECT ?? "5000", 10);
  const maxEvidence = Number.parseInt(process.env.FASTWRITE_MAX_EVIDENCE_PER_PROJECT ?? "10000", 10);
  const maxExcerpt = Number.parseInt(process.env.FASTWRITE_MAX_EVIDENCE_CHARS ?? "4000", 10);
  const maxRuns = Number.parseInt(process.env.FASTWRITE_MAX_RESEARCH_RUNS_PER_PROJECT ?? "1000", 10);
  for (const project of state.projects) {
    if (state.projectResearchWorks.filter((item) => item.projectId === project.id).length > maxWorks) throw new Error("Research work capacity exceeded");
    if (state.sourceEvidence.filter((item) => item.projectId === project.id).length > maxEvidence) throw new Error("Evidence capacity exceeded");
    const runs = state.researchRuns.filter((item) => item.projectId === project.id);
    if (runs.length > maxRuns) {
      const keep = new Set(runs.slice(-maxRuns).map((item) => item.id));
      state.researchRuns = state.researchRuns.filter((item) => item.projectId !== project.id || keep.has(item.id));
    }
  }
  for (const evidence of state.sourceEvidence) if (evidence.content.length > maxExcerpt) evidence.content = evidence.content.slice(0, maxExcerpt);
}
