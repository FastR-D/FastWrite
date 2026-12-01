import { connectLocalHarness } from "../lib/local-harness";
import { getHarnessPreference } from "../lib/harness-preference";
import type { HarnessProfile, CollaborationVersionPage, CollaborationReviewSessionView, ShareComment, ProjectAccess, CollaboratorPresence, CommentThreadView, ReferencePaper, ParsedReference, ReferenceSettings, ReferenceSelection, ReferenceProfileStatus } from "@fastwrite/shared";
import { isNetworkFailure, notifyNetworkFailure } from "../lib/notifications";
import type {
  CollaborationPersistRequest, CollaborationPersistResponse,
  HistoryWorkingComparison, HistoryChanges, HistoryCommit, HistorySummary, HistoryPage, HistoryTreeEntry, HistoryFileSide, HistoryComparison,
  FileContentResponse,
  ChangeSet,
  ChangeSetEditRequest,
  ChangeSetDecisionRequest,
  DraftOutlineSection,
  DraftPlan,
  DraftPlanResponse,
  DraftRequest,
  GithubImportRequest,
  GithubSyncResolution,
  GithubSyncRun,
  OutlineItem,
  PaperFile,
  PaperProject,
  TeamSummary,
  SaveFileRequest,
  SaveFileResponse,
  ReviseRequest,
  ReviseResponse,
  ReviewReport,
  ReviewResponse,
  ReviewIssue,
  ReviewIssueStatus,
  MemoryItemStatus,
  PaperMemory,
  AgentTaskPlan,
  AgentRun,
  AgentTaskPlanResponse,
  AgentTaskRequest,
  AgentTaskSkillDescriptor,
  IssueResolution,
  CompileRecord,
  CompletionRequest,
  CompletionResponse,
  HunkFinding,
  ClaimRelation,
  UploadManifestEntry,
  UploadSession,
  PublicationTarget,
  PublicationVenueOption,
  ComplianceReport,
  TargetVenue,
  WorkingStatus,
  WorkspaceTreeNode
  ,AgentWireApi
  ,ResearchWork, ResearchRun, ProjectResearchWork, ProjectResearchWorkDetails, PaperClaim, SourceEvidence, FastReadBundleReceipt, ClaimEvidenceLink, EvidenceCockpit, CitationReviewer, PublishedSkillDescriptor
  ,AlignmentFinding, SupportAccessRequest
} from "@fastwrite/shared";

export class ApiClientError extends Error {
  readonly serverMessage: string;
  constructor(public readonly status: number, public readonly code: string, message: string, public readonly details?: unknown) {
    super(apiErrorMessage(status, code, message));
    this.serverMessage = message;
  }
}

function apiErrorMessage(status: number, code: string, message: string): string {
  if (/[\u4e00-\u9fff]/.test(message)) return message;
  switch (code) {
    case "login_invalid": return "邮箱或密码不正确。";
    case "account_disabled": return "此账号已停用。";
    case "email_taken": case "account_exists": return "此邮箱已注册，请直接登录。";
    case "password_invalid": case "password_too_short": return "密码不符合要求，请使用至少 12 个字符。";
    case "local_proof_required": return "请确认 FastWrite 密码后再管理认证方式。";
    case "harness_profile_missing": return "尚未配置可用的模型，请在设置中添加模型配置。";
    case "agent_not_configured": return "请先在项目设置中配置 API 密钥。";
    case "agent_api_key_required": return "请填写 API 密钥以启用智能助手。";
    case "file_version_conflict": case "version_conflict": return "文件版本已更改，请比较最新内容后再保存。";
    case "changeset_conflict": case "change_set_conflict": return "审核期间文件发生了更改，请处理冲突后再应用。";
    case "invitation_expired": return "邀请已过期，请联系邀请人重新发送。";
    case "invitation_email_mismatch": return "请使用受邀邮箱登录以接受此邀请。";
    case "research_work_not_approved": return "请先批准此文献，再生成参考文献建议。";
    case "pdf_authorization_required": return "请先确认你有权处理此 PDF。";
    case "reference_revision_conflict": return "参考设置已被更新，请重新加载后再保存。";
  }
  if (code.endsWith("_cancelled")) return "操作已取消。";
  if (status === 401) return "登录已失效，请重新登录。";
  if (status === 403) return "没有执行此操作的权限。";
  if (status === 404) return "所需的项目、文件或记录不存在。";
  if (status === 409) return "当前状态与此操作冲突，请刷新后重试。";
  if (status === 413) return "文件或请求内容超过大小限制。";
  if (status === 429) return "请求过于频繁，请稍后重试。";
  if (status === 400 || status === 422) return "输入内容不符合要求，请检查后重试。";
  if (status === 503) return "所需服务暂不可用，请检查配置或稍后重试。";
  return "请求失败，请稍后重试。";
}

const refreshes = new Map<string, Promise<string | null>>();
const sessionKey = "fastwrite.session-token";

function refreshSession(expiredToken: string): Promise<string | null> {
  const existing = refreshes.get(expiredToken);
  if (existing) return existing;
  const refresh = async () => {
    if (localStorage.getItem(sessionKey) !== expiredToken) return localStorage.getItem(sessionKey);
    const response = await fetchWithNotification("/api/auth/refresh", { method: "POST" });
    if (localStorage.getItem(sessionKey) !== expiredToken) return localStorage.getItem(sessionKey);
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) localStorage.removeItem(sessionKey);
      return null;
    }
    const session = await response.json() as { token?: unknown };
    if (typeof session.token !== "string" || !session.token) throw new ApiClientError(502, "invalid_session_response", "登录状态刷新响应无效");
    if (localStorage.getItem(sessionKey) !== expiredToken) return localStorage.getItem(sessionKey);
    localStorage.setItem(sessionKey, session.token);
    return session.token;
  };
  // Cookies are shared across tabs; serialize their rotation as well as same-tab requests.
  const promise = (async () => typeof navigator !== "undefined" && navigator.locks
    ? await navigator.locks.request("fastwrite.session-refresh", refresh) : await refresh())()
    .finally(() => { refreshes.delete(expiredToken); });
  refreshes.set(expiredToken, promise);
  return promise;
}

function waitForRefresh(promise: Promise<string | null>, signal?: AbortSignal | null): Promise<string | null> {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    promise.then(value => { signal.removeEventListener("abort", abort); if (!signal.aborted) resolve(value); }, error => { signal.removeEventListener("abort", abort); reject(error); });
  });
}

async function fetchWithNotification(path: string, init?: RequestInit): Promise<Response> {
  try { return await fetch(path, init); }
  catch (error) { if (!init?.signal?.aborted && isNetworkFailure(error)) notifyNetworkFailure(); throw error; }
}

export async function requestResponse(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (/^\/api\/(?:harness(?:es|-runs|-approvals)(?:[/?]|$)|projects\/[^/]+\/(?:agent-tasks|revisions|reviews|completions|compile-assistant|structured)(?:[/?-]|$))/.test(path)) {
    const choice = getHarnessPreference();
    if (choice.source === "local") await connectLocalHarness(false, requestResponse);
    headers.set("X-FastRD-Harness-Source", choice.source);
    if (choice.provider) headers.set("X-FastRD-Harness-Provider", choice.provider);
    if (choice.profileId) headers.set("X-FastRD-Harness-Profile", choice.profileId);
    if (choice.effort) headers.set("X-FastRD-Harness-Effort", choice.effort);
  }
  const token = localStorage.getItem("fastwrite.session-token");
  const usesSession = !headers.has("authorization");
  if (token && usesSession) headers.set("authorization", `Bearer ${token}`);
  let response = await fetchWithNotification(path, { ...init, headers });
  if (response.status === 401 && token && usesSession && !/^\/api\/auth\/(?:login|register|refresh|logout)(?:[/?]|$)/.test(path)) {
    init?.signal?.throwIfAborted();
    const refreshed = await waitForRefresh(refreshSession(token), init?.signal);
    init?.signal?.throwIfAborted();
    if (refreshed) {
      headers.set("authorization", `Bearer ${refreshed}`);
      response = await fetchWithNotification(path, { ...init, headers });
    }
  }
  if (!response.ok) {
    let body: { error?: { code?: string; message?: string; details?: unknown } } = {};
    try {
      body = (await response.json()) as typeof body;
    } catch {
      // Preserve the status fallback when a proxy or server returns non-JSON.
    }
    throw new ApiClientError(response.status, body.error?.code ?? "request_failed", body.error?.message ?? `请求失败（${response.status}）`, body.error?.details);
  }
  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await requestResponse(path, init);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const response = await requestResponse(path);
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function jsonInit(method: string, body: unknown, signal?: AbortSignal): RequestInit {
  return {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {})
  };
}

export const api = {
  fastRead: {
    status: () => request<{ connected: boolean; mode?: string; connect_url?: string }>("/api/integrations/fastread/token"),
    connect: () => request<{ token: string }>("/api/integrations/fastread/token", { method: "POST" }),
    disconnect: () => request<{ connected: boolean }>("/api/integrations/fastread/token", { method: "DELETE" }),
    feedback: (projectId: string) => request<{ items: Array<{ id: string; paper_id: string; title: string; content: string }>; papers: Array<{ id: string; title: string; read_url?: string }> }>(`/api/projects/${projectId}/research/fastread-feedback`),
    saveFeedback: (projectId: string, input: { paper_id: string; title: string; content: string }) => request<{ id: string; paper_id: string; title: string; content: string }>(`/api/projects/${projectId}/research/fastread-feedback`, { method: "PUT", body: JSON.stringify(input) }),
  },
  latex: {
    proposals: (projectId: string) => request<ChangeSet[]>(`/api/projects/${projectId}/pending-proposals`),
    index: (projectId: string) => request<import("@fastwrite/shared").LatexIndex>(`/api/projects/${projectId}/latex-index`),
    preflight: (projectId: string) => request<{ dependencies: Array<{ file: string; status: string }>; warnings: string[]; missing: string[] }>(`/api/projects/${projectId}/compile-environment`),
    environments: () => request<import("@fastwrite/shared").TexEnvironmentStatus[]>("/api/tex-environments"),
    assistant: (projectId: string, body: { expectedVersion: number; objective?: string; diagnosticId?: string; lightweight: boolean }, signal?: AbortSignal) => request<{ run: AgentRun; changeSet?: ChangeSet; explanation: string; validated: boolean; diagnostics: import("@fastwrite/shared").LatexDiagnostic[]; steps: Array<{ action: string; result: unknown }> }>(`/api/projects/${projectId}/compile-assistant`, jsonInit("POST", body, signal)),
    tokens: (projectId: string) => request<Array<{ id: string; name: string; scopes: string[]; expiresAt: string; revokedAt?: string }>>(`/api/projects/${projectId}/mcp-tokens`),
    createToken: (projectId: string, body: { name: string; scopes: string[]; days: number }) => request<{ token: string }>(`/api/projects/${projectId}/mcp-tokens`, jsonInit("POST", body)),
    revokeToken: (projectId: string, id: string) => request<void>(`/api/projects/${projectId}/mcp-tokens/${id}`, { method: "DELETE" })
  },
  referencePapers: {
    import: (projectId: string, source: string, signal?: AbortSignal) => request<ReferencePaper>(`/api/projects/${projectId}/reference-papers/import`, { ...jsonInit("POST", { source }), ...(signal ? { signal } : {}) }),
    list: (projectId: string, signal?: AbortSignal) => request<ReferencePaper[]>(`/api/projects/${projectId}/reference-papers`, signal ? { signal } : undefined),
    upload: (projectId: string, file: File, signal?: AbortSignal) => request<ReferencePaper>(`/api/projects/${projectId}/reference-papers?name=${encodeURIComponent(file.name)}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file, ...(signal ? { signal } : {}) }),
    parse: (projectId: string, id: string, mainDocument?: string) => request<ReferencePaper>(`/api/projects/${projectId}/reference-papers/${id}/parse`, jsonInit("POST", { mainDocument })),
    text: (projectId: string, id: string, signal?: AbortSignal) => request<ParsedReference>(`/api/projects/${projectId}/reference-papers/${id}/text`, signal ? { signal } : undefined),
    source: (projectId: string, id: string, signal?: AbortSignal) => requestResponse(`/api/projects/${projectId}/reference-papers/${id}/source`, signal ? { signal } : undefined),
    rename: (projectId: string, id: string, title: string) => request<ReferencePaper>(`/api/projects/${projectId}/reference-papers/${id}`, jsonInit("PATCH", { title })),
    remove: (projectId: string, id: string) => request<void>(`/api/projects/${projectId}/reference-papers/${id}`, { method: "DELETE" }),
    settings: (projectId: string, signal?: AbortSignal) => request<ReferenceSettings>(`/api/projects/${projectId}/reference-selections`, signal ? { signal } : undefined),
    saveSettings: (projectId: string, selections: ReferenceSelection[], revision: number) => request<ReferenceSettings>(`/api/projects/${projectId}/reference-selections`, jsonInit("PUT", { selections, revision })),
    profiles: (projectId: string, signal?: AbortSignal) => request<ReferenceProfileStatus[]>(`/api/projects/${projectId}/reference-profiles`, signal ? { signal } : undefined),
    prepare: (projectId: string) => request<ReferenceProfileStatus[]>(`/api/projects/${projectId}/reference-profiles`, { method: "POST" })
  },
  jobs: {
    get: (jobId: string, signal?: AbortSignal) => request<{ id: string; kind: string; status: "queued" | "running" | "completed" | "failed" | "cancelled"; attempts: number; error?: string; output?: unknown }>(`/api/jobs/${encodeURIComponent(jobId)}`, signal ? { signal } : undefined),
    cancel: (jobId: string) => request<{ id: string; status: string }>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" })
  },
  auth: {
    register: (body: { email: string; password: string; displayName?: string }) => request<{ user: { id: string; emailNormalized: string; displayName: string; platformRole: string }; token: string }>("/api/auth/register", jsonInit("POST", body)),
    login: (body: { email: string; password: string }) => request<{ user: { id: string; emailNormalized: string; displayName: string; platformRole: string }; token: string }>("/api/auth/login", jsonInit("POST", body)),
    providers: () => request<{ local: boolean; registration: boolean; oidc: boolean; cas: boolean; fastcas: boolean; fastcasSignup: boolean }>("/api/auth/providers"),
    fastcasRegistration: () => request<{ email: string; displayName: string }>("/api/auth/fastcas/signup"),
    fastcasRegister: (body: { email: string; displayName: string; password: string }) => request<{ url: string }>("/api/auth/fastcas/signup", jsonInit("POST", body)),
    fastcasStatus: () => request<{ enabled: boolean; loginEnabled?: boolean; linkEnabled?: boolean; issuer?: string; proof?: { method: "password" | "external" | "none"; recent: boolean; localLoginId?: string }; links: Array<{ id: string; state: "prepared" | "active" | "revoked"; version: number }> }>("/api/auth/fastcas/status"),
    fastcasSetLocalPassword: (password: string) => request<{ loginId: string }>("/api/auth/fastcas/local-password", jsonInit("POST", { password })),
    fastcasLink: (password: string) => request<{ url: string }>("/api/auth/fastcas/link", jsonInit("POST", { password, returnTo: "/panel" })),
    fastcasReconcile: (id: string) => request(`/api/auth/fastcas/links/${encodeURIComponent(id)}/reconcile`, { method: "POST" }),
    fastcasRevoke: (id: string, password: string) => request(`/api/auth/fastcas/links/${encodeURIComponent(id)}/revoke`, jsonInit("POST", { password })),
    refresh: () => request<{ user: { id: string; emailNormalized: string; displayName: string; platformRole: string }; token: string }>("/api/auth/refresh", { method: "POST" }),
    me: (signal?: AbortSignal) => request<{ id: string; emailNormalized: string; displayName: string; platformRole: string }>("/api/auth/me", signal ? { signal } : undefined),
    logout: () => request<void>("/api/auth/logout", { method: "POST" })
  },
  admin: {
    projects: (signal?: AbortSignal) => request<PaperProject[]>("/api/admin/projects", signal ? { signal } : undefined),
    health: () => request<{ users: number; activeSessions: number; teams: number; projects: number; collaborationDocuments: number; pendingInvitations: number; mail?: { configured: boolean; pending: number; sent: number; failed: number }; postgres?: { configured: boolean; healthy: boolean; failures: number; lastError?: string }; jobs?: { queued: number; running: number; failed: number } }>("/api/admin/health"),
    identityProviders: () => request<{ oidc: { configured: boolean; issuer?: string; redirectUri?: string; clientId?: string }; cas: { configured: boolean; serverUrl?: string; serviceUrl?: string }; local: { configured: boolean } }>("/api/admin/identity-providers"),
    users: () => request<Array<{ id: string; emailNormalized: string; localLoginId?: string; displayName: string; platformRole: string; status: string; createdAt: string; updatedAt: string; activeSessionCount: number }>>("/api/admin/users"),
    createUser: (body: { email: string; displayName: string; password?: string; platformRole: "user" | "platform_admin" | "support_auditor"; status: "active" | "disabled"; reason: string }) => request("/api/admin/users", jsonInit("POST", body)),
    updateUser: (id: string, body: { email: string; displayName: string; password?: string; platformRole: "user" | "platform_admin" | "support_auditor"; status: "active" | "disabled"; reason: string }) => request(`/api/admin/users/${encodeURIComponent(id)}`, jsonInit("PATCH", body)),
    deleteUser: (id: string, reason: string) => request<void>(`/api/admin/users/${encodeURIComponent(id)}`, jsonInit("DELETE", { reason })),
    userTeams: (id: string) => request<Array<{ id: string; name: string; role: string }>>(`/api/admin/users/${encodeURIComponent(id)}/teams`),
    setUserTeam: (id: string, teamId: string, role: "owner" | "admin" | "member" | "", reason: string) => request<void>(`/api/admin/users/${encodeURIComponent(id)}/teams/${encodeURIComponent(teamId)}`, jsonInit("PUT", { role, reason })),
    audits: (limit = 100) => request<Array<{ id: string; actorUserId?: string; action: string; resourceType: string; resourceId: string; metadata?: Record<string, string>; createdAt: string }>>(`/api/admin/audit-events?limit=${limit}`),
    disableUser: (userId: string, reason: string) => request<void>(`/api/admin/users/${encodeURIComponent(userId)}/disable`, jsonInit("POST", { reason })),
    revokeSessions: (userId: string, reason: string) => request<void>(`/api/admin/users/${encodeURIComponent(userId)}/sessions/revoke`, jsonInit("POST", { reason })),
    updatePlatformRole: (userId: string, role: "platform_admin" | "support_auditor" | "user", reason: string) => request<{ id: string; platformRole: string }>(`/api/admin/users/${encodeURIComponent(userId)}/platform-role`, jsonInit("PATCH", { role, reason })),
    createBackup: () => request<{ path: string; bytes: number; createdAt: string }>("/api/admin/backups", jsonInit("POST", {}))
    ,verifyBackup: (path: string) => request<{ valid: boolean; schemaVersion?: number; bytes: number; stateCounts?: { projects: number; jobs: number; users: number } }>("/api/admin/backups/verify", jsonInit("POST", { path }))
    ,restoreBackup: (path: string) => request<{ schemaVersion: number; projects: number }>("/api/admin/backups/restore", jsonInit("POST", { path, confirm: "replace-database" }))
    ,deadLetters: (kind?: string) => request<Array<{ id: string; kind: string; status: string; attempts: number; error?: string; createdAt: string; updatedAt: string }>>(`/api/admin/jobs/dead-letters${kind ? `?kind=${encodeURIComponent(kind)}` : ""}`)
    ,retryJob: (jobId: string) => request<{ id: string; status: string; attempts: number }>(`/api/admin/jobs/${encodeURIComponent(jobId)}/retry`, { method: "POST" })
    ,supportAccess: () => request<SupportAccessRequest[]>("/api/admin/support-access")
    ,decideSupportAccess: (requestId: string, approved: boolean) => request<SupportAccessRequest & { token?: string }>(`/api/admin/support-access/${encodeURIComponent(requestId)}/decision`, jsonInit("POST", { approved }))
    ,revokeSupportAccess: (requestId: string) => request<SupportAccessRequest>(`/api/admin/support-access/${encodeURIComponent(requestId)}/revoke`, { method: "POST" })
  },
  teams: {
    list: (signal?: AbortSignal) => request<TeamSummary[]>("/api/teams", signal ? { signal } : undefined),
    create: (name: string) => request<{ id: string; name: string; slug: string }>("/api/teams", jsonInit("POST", { name })),
    policy: (teamId: string) => request<{ personalHarness: boolean; allowedProviders?: Array<"codex" | "claude" | "openai-compatible">; maxConcurrentRuns?: number; dailyBudgetUsd?: number }>(`/api/teams/${encodeURIComponent(teamId)}/harness-policy`),
    updatePolicy: (teamId: string, body: { personalHarness: boolean; allowedProviders?: Array<"codex" | "claude" | "openai-compatible">; maxConcurrentRuns?: number; dailyBudgetUsd?: number }) => request<unknown>(`/api/teams/${encodeURIComponent(teamId)}/harness-policy`, jsonInit("PATCH", body)),
    groupBindings: (teamId: string) => request<Array<{ id: string; idpGroup: string; role: "admin" | "member" }>>(`/api/teams/${encodeURIComponent(teamId)}/group-bindings`),
    saveGroupBinding: (teamId: string, bindingId: string, body: { idpGroup: string; role: "admin" | "member" }) => request<unknown>(`/api/teams/${encodeURIComponent(teamId)}/group-bindings/${encodeURIComponent(bindingId)}`, jsonInit("PUT", body)),
    deleteGroupBinding: (teamId: string, bindingId: string) => request<void>(`/api/teams/${encodeURIComponent(teamId)}/group-bindings/${encodeURIComponent(bindingId)}`, { method: "DELETE" }),
    previewGroupBindings: (teamId: string, groups: string[]) => request<Array<{ id: string; idpGroup: string; role: "admin" | "member" }>>(`/api/teams/${encodeURIComponent(teamId)}/group-bindings/preview`, jsonInit("POST", { groups })),
    invite: (teamId: string, body: { email: string; role: "admin" | "member"; expiresAt?: string; message?: string }) => request<{ invitation: { id: string; expiresAt: string; message?: string }; token: string }>(`/api/teams/${encodeURIComponent(teamId)}/invitations`, jsonInit("POST", body)),
    members: (teamId: string) => request<{ members: Array<{ userId: string; role: "owner" | "admin" | "member"; user: { id: string; displayName: string; emailNormalized: string } }>; canManage: boolean; canManageInvitations: boolean }>(`/api/teams/${encodeURIComponent(teamId)}/members`),
    updateMember: (teamId: string, userId: string, role: "admin" | "member") => request<unknown>(`/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, jsonInit("PATCH", { role })),
    removeMember: (teamId: string, userId: string) => request<void>(`/api/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`, { method: "DELETE" }),
    invitations: (teamId: string) => request<Array<{ id: string; emailNormalized: string; role: string; expiresAt: string; message?: string; createdAt: string; acceptedAt?: string; revokedAt?: string }>>(`/api/teams/${encodeURIComponent(teamId)}/invitations`),
    resendInvitation: (invitationId: string) => request<{ token: string }>(`/api/invitations/${encodeURIComponent(invitationId)}/resend`, { method: "POST" }),
    revokeInvitation: (invitationId: string) => request<void>(`/api/invitations/${encodeURIComponent(invitationId)}`, { method: "DELETE" })
  },
  invitations: {
    accept: (token: string) => request<unknown>(`/api/invitations/${encodeURIComponent(token)}/accept`, { method: "POST" })
  },
  notifications: {
    list: () => request<Array<{ id: string; type: string; title: string; body?: string; projectId?: string; accessRequestId?: string; threadId?: string; readAt?: string; createdAt: string }>>("/api/notifications"),
    markRead: (id: string) => request<unknown>(`/api/notifications/${encodeURIComponent(id)}/read`, { method: "POST" }),
    preferences: () => request<Array<{ type: "access_request" | "access_request_decision" | "mention" | "discussion"; inApp: boolean; email: boolean }>>("/api/notification-preferences"),
    updatePreference: (type: "access_request" | "access_request_decision" | "mention" | "discussion", input: { inApp?: boolean; email?: boolean }) => request<unknown>(`/api/notification-preferences/${encodeURIComponent(type)}`, { method: "PUT", body: JSON.stringify(input) })
  },
  harness: {
    profiles: (signal?: AbortSignal) => request<HarnessProfile[]>("/api/harness/profiles", signal ? { signal } : undefined),
    saveProfile: (body: Pick<HarnessProfile, "scope" | "teamId" | "name" | "provider" | "model" | "baseUrl" | "wireApi" | "allowedTools" | "maxConcurrentRuns" | "dailyBudgetUsd"> & { profileId?: string; apiKey?: string }) => request<HarnessProfile>("/api/harness/profiles", jsonInit("POST", body)),
    effective: (projectId?: string, signal?: AbortSignal) => request<{ profileId: string; provider: string; model?: string; baseUrl?: string; wireApi: string; hasSecret: boolean }>(`/api/harness/effective${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`, signal ? { signal } : undefined),
    sessions: (signal?: AbortSignal) => request<Array<{ harness: string; sessionId: string; cwd: string; title?: string; createdAt: string; updatedAt: string }>>("/api/harness-sessions", signal ? { signal } : undefined),
    createSession: (kind: string, body: { cwd: string; title?: string }) => request<{ harness: string; sessionId: string; cwd: string }>(`/api/harnesses/${encodeURIComponent(kind)}/sessions`, jsonInit("POST", body)),
    resumeSession: (kind: string, sessionId: string, cwd: string) => request<{ harness: string; sessionId: string; cwd: string }>(`/api/harnesses/${encodeURIComponent(kind)}/sessions/${encodeURIComponent(sessionId)}/resume`, jsonInit("POST", { cwd })),
    sendMessage: (kind: string, sessionId: string, body: { cwd: string; content: string; skills?: Array<{ id: string; name: string; path: string; version: string }> }, signal?: AbortSignal) => request<{ sessionId: string; events: unknown[] }>(`/api/harnesses/${encodeURIComponent(kind)}/sessions/${encodeURIComponent(sessionId)}/messages`, jsonInit("POST", body, signal)),
    list: (signal?: AbortSignal) => request<Array<{ status: { kind: string; state: string; message?: string }; capabilities: Record<string, boolean> }>>("/api/harnesses", signal ? { signal } : undefined),
    runs: (signal?: AbortSignal) => request<Array<{ id: string; status: string; session: { harness: string; sessionId: string; cwd: string }; events: unknown[]; createdAt: string; updatedAt: string }>>("/api/harness-runs", signal ? { signal } : undefined),
    createRun: (body: { kind: "claude" | "codex"; sessionId: string; cwd: string; content: string; skills?: Array<{ id: string; name: string; path: string; version: string }> }, signal?: AbortSignal) => request<{ events: unknown[] }>("/api/harness-runs", jsonInit("POST", body, signal)),
    getRun: (runId: string, signal?: AbortSignal) => request<{ id: string; status: string; events: unknown[] }>(`/api/harness-runs/${encodeURIComponent(runId)}`, signal ? { signal } : undefined),
    events: (runId: string, since = 0, limit = 2000, signal?: AbortSignal) => request<unknown[]>(`/api/harness-runs/${encodeURIComponent(runId)}/events?since=${since}&limit=${limit}`, signal ? { signal } : undefined),
    mcp: (signal?: AbortSignal) => request<Array<{ id: string; name: string; version: string; enabled: boolean; tools: Array<{ name: string; description: string }> }>>("/api/mcp", signal ? { signal } : undefined),
    mcpAudit: (projectId?: string, signal?: AbortSignal) => request<Array<{ id: string; projectId: string; tool: string; status: string; durationMs: number; createdAt: string }>>(`/api/mcp/audit${projectId ? `?projectId=${encodeURIComponent(projectId)}` : ""}`, signal ? { signal } : undefined),
    workflowSkills: (signal?: AbortSignal) => request<Array<{ id: string; version: string }>>("/api/skills/workflows", signal ? { signal } : undefined)
    ,approvals: (runId: string, signal?: AbortSignal) => request<Array<{ id: string; status: string; reason: string }>>(`/api/harness-runs/${encodeURIComponent(runId)}/approvals`, signal ? { signal } : undefined),
    decideApproval: (approvalId: string, decision: "approved" | "denied") => request<{ id: string; status: string }>(`/api/harness-approvals/${encodeURIComponent(approvalId)}`, jsonInit("POST", { decision }))
  },
  shared: {
    get: (token: string) => request<{ project: { id: string; name: string; mainDocument: string; version: number }; permission: "read" | "comment"; tree: WorkspaceTreeNode[]; comments: Array<{ id: string; path: string; line?: number; author: string; body: string; status: "open" | "resolved"; createdAt: string }> }>(`/api/shared/${encodeURIComponent(token)}`),
    file: (token: string, path: string) => request<{ path: string; content: string; version: number }>(`/api/shared/${encodeURIComponent(token)}/file?path=${encodeURIComponent(path)}`),
    comment: (token: string, body: { path: string; line?: number; author: string; body: string }) => request<{ id: string }>(`/api/shared/${encodeURIComponent(token)}/comments`, jsonInit("POST", body))
  },
  agentSettings: {
    get: (signal?: AbortSignal) => request<{ configured: boolean; harness?: "claude" | "codex"; source: "runtime" | "environment" | "harness" | "none"; transport: "harness" | "direct"; baseURL?: string; model?: string; wireAPI: AgentWireApi }>("/api/harness-settings", signal ? { signal } : undefined),
    save: (body: { apiKey: string; baseURL?: string; model?: string; wireAPI: AgentWireApi }) => request<{ configured: boolean; source: "runtime" | "environment" | "harness" | "none"; transport: "harness" | "direct"; baseURL?: string; model?: string; wireAPI: AgentWireApi }>("/api/harness-settings", jsonInit("PUT", body))
  },
  venues: {
    list: (signal?: AbortSignal) => request<PublicationVenueOption[]>("/api/venues", signal ? { signal } : undefined)
  },
  agentSkills: { detail: (id: string, signal?: AbortSignal) => request<{ descriptor: AgentTaskSkillDescriptor; instructions: string }>(`/api/agent-skills/${encodeURIComponent(id)}`, signal ? { signal } : undefined), list: (signal?: AbortSignal) => request<AgentTaskSkillDescriptor[]>("/api/agent-skills", signal ? { signal } : undefined), releases: (signal?: AbortSignal) => request<PublishedSkillDescriptor[]>("/api/skills/releases", signal ? { signal } : undefined), release: (id: string) => request<PublishedSkillDescriptor>(`/api/skills/releases/${encodeURIComponent(id)}`), evaluate: (id: string) => request<PublishedSkillDescriptor>(`/api/skills/releases/${encodeURIComponent(id)}/evaluate`, { method: "POST" }), rollback: (id: string, reason: string) => request<PublishedSkillDescriptor>(`/api/skills/releases/${encodeURIComponent(id)}/rollback`, jsonInit("POST", { reason })) },
  projects: {
    readAsset: async (id: string, path: string, signal?: AbortSignal): Promise<Blob> => {
      const response = await requestResponse(`/api/projects/${encodeURIComponent(id)}/asset?path=${encodeURIComponent(path)}`, signal ? { signal } : undefined);
      return response.blob();
    },
    accessRequestInfo: (id: string) => request<{ id: string; name: string }>(`/api/access-requests/${encodeURIComponent(id)}`),
    requestAccess: (id: string, body: { role: "maintainer" | "editor" | "commenter" | "viewer"; message?: string }) => request<{ id: string; status: "pending" }>(`/api/projects/${encodeURIComponent(id)}/access-requests`, jsonInit("POST", body)),
    list: (signal?: AbortSignal) => request<PaperProject[]>("/api/projects", signal ? { signal } : undefined),
    get: (id: string, signal?: AbortSignal) => request<PaperProject>(`/api/projects/${id}`, signal ? { signal } : undefined),
    create: (body: { name: string; mainDocument?: string; venue?: TargetVenue; publicationTarget?: PublicationTarget; initializeFromTemplate?: boolean; teamId?: string }) => request<PaperProject>("/api/projects", jsonInit("POST", body)),
    update: (id: string, body: Partial<Pick<PaperProject, "name" | "mainDocument" | "compilation">> & { venue?: TargetVenue; publicationTarget?: PublicationTarget | null }) => request<PaperProject>(`/api/projects/${id}`, jsonInit("PATCH", body)),
    exportUrl: (id: string) => `/api/projects/${encodeURIComponent(id)}/export`,
    versions: (id: string, cursor?: string) => request<CollaborationVersionPage>(`/api/projects/${id}/checkpoints${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`),
    saveVersion: (id: string, label: string) => request<{ oid: string; label: string; createdAt: string }>(`/api/projects/${id}/checkpoints`, jsonInit("POST", { label })),
    versionPreview: (id: string, oid: string) => request<{ projectVersion: number; discussionVersion: string; files: Array<{ path: string; oldPath?: string; status: string; binary: boolean }>; canRestoreAll: boolean; annotationsAvailable: boolean }>(`/api/projects/${id}/checkpoints/${encodeURIComponent(oid)}/preview`),
    restoreVersion: (id: string, oid: string, expectedVersion: number, expectedDiscussionVersion: string, paths?: string[]) => request<{ restored: string[]; removed?: string[]; safetyOid: string; annotationsRestored: boolean }>(`/api/projects/${id}/checkpoints/${encodeURIComponent(oid)}/restore`, jsonInit("POST", { expectedVersion, expectedDiscussionVersion, ...(paths ? { paths } : {}) })),
    checkpoint: (id: string) => request<{ createdAt: string }>(`/api/projects/${id}/history/checkpoint`, { method: "POST" }),
    history: (id: string, limit = 50, signal?: AbortSignal) => request<HistoryCommit[]>(`/api/projects/${id}/history?limit=${limit}`, signal ? { signal } : undefined),
    historySummary: (id: string, oid: string, signal?: AbortSignal) => request<HistorySummary>(`/api/projects/${id}/history/${encodeURIComponent(oid)}`, signal ? { signal } : undefined),
    historyPage: (id: string, options: { cursor?: string; path?: string; limit?: number } = {}, signal?: AbortSignal) => {
      const query = new URLSearchParams();
      if (options.cursor) query.set("cursor", options.cursor);
      if (options.path) query.set("path", options.path);
      if (options.limit !== undefined) query.set("limit", String(options.limit));
      return request<HistoryPage>(`/api/projects/${id}/history-page?${query}`, signal ? { signal } : undefined);
    },
    historyTree: (id: string, oid: string, signal?: AbortSignal) => request<HistoryTreeEntry[]>(`/api/projects/${id}/history/${encodeURIComponent(oid)}/tree`, signal ? { signal } : undefined),
    historySide: (id: string, oid: string, path: string, signal?: AbortSignal) => request<HistoryFileSide>(`/api/projects/${id}/history/${encodeURIComponent(oid)}/side?path=${encodeURIComponent(path)}`, signal ? { signal } : undefined),
    workingStatus: (id: string, signal?: AbortSignal) =>
      request<WorkingStatus>(`/api/projects/${id}/history/working-status`, signal ? { signal } : undefined),
    stagePaths: (id: string, paths: string[]) =>
      request<void>(`/api/projects/${id}/history/stage`, jsonInit("POST", { paths })),
    unstagePaths: (id: string, paths: string[]) =>
      request<void>(`/api/projects/${id}/history/unstage`, jsonInit("POST", { paths })),
    discardPaths: (id: string, paths: string[]) =>
      request<void>(`/api/projects/${id}/history/discard`, jsonInit("POST", { paths })),
    commitWorking: (id: string, message: string) =>
      request<{ oid: string }>(`/api/projects/${id}/history/commit`, jsonInit("POST", { message })),
    historyWorkingCompare: (id: string, baseRef: string, path: string, projectVersion: number, oldPath?: string, signal?: AbortSignal) => request<HistoryWorkingComparison>(`/api/projects/${id}/history-working-compare?${new URLSearchParams({ baseRef, path, projectVersion: String(projectVersion), ...(oldPath ? { oldPath } : {}) })}`, signal ? { signal } : undefined),
    historyChanges: (id: string, baseRef: string, targetRef: string, signal?: AbortSignal) => request<HistoryChanges>(`/api/projects/${id}/history-changes?${new URLSearchParams({ baseRef, targetRef })}`, signal ? { signal } : undefined),
    historyCompare: (id: string, baseRef: string, targetRef: string, path: string, oldPath?: string, signal?: AbortSignal) => {
      const query = new URLSearchParams({ baseRef, targetRef, path, ...(oldPath ? { oldPath } : {}) });
      return request<HistoryComparison>(`/api/projects/${id}/history-compare?${query}`, signal ? { signal } : undefined);
    },
    historyFile: (id: string, oid: string, path: string, signal?: AbortSignal) => request<{ path: string; content: string }>(`/api/projects/${id}/history/${encodeURIComponent(oid)}/file?path=${encodeURIComponent(path)}`, signal ? { signal } : undefined),
    restoreHistory: (id: string, oid: string, paths: string[], expectedVersion?: number) => request<{ oid?: string; restored: string[] }>(`/api/projects/${id}/history/${encodeURIComponent(oid)}/restore`, jsonInit("POST", { paths, ...(expectedVersion !== undefined ? { expectedVersion } : {}) })),
    provenance: (id: string, signal?: AbortSignal) => request<unknown>(`/api/projects/${id}/provenance`, signal ? { signal } : undefined),
    provenanceExport: (id: string) => request<unknown>(`/api/projects/${id}/provenance/export`),
    sharedComments: (id: string, signal?: AbortSignal) => request<Array<Omit<ShareComment, "shareId"> & { canComment: boolean }>>(`/api/projects/${id}/shared-comments`, signal ? { signal } : undefined),
    updateSharedComment: (id: string, commentId: string, status: "open" | "resolved") => request<void>(`/api/projects/${id}/shared-comments/${encodeURIComponent(commentId)}`, jsonInit("PATCH", { status })),
    createShare: (id: string, permission: "read" | "comment", options: { label?: string; expiresAt?: string } = {}) => request<{ id: string; token: string; permission: "read" | "comment"; createdAt: string }>(`/api/projects/${id}/shares`, jsonInit("POST", { permission, ...options })),
    shares: (id: string) => request<Array<{ id: string; permission: "read" | "comment"; label?: string; expiresAt?: string; revokedAt?: string; createdAt: string }>>(`/api/projects/${id}/shares`),
    revokeShare: (id: string, shareId: string) => request<void>(`/api/projects/${id}/shares/${shareId}`, { method: "DELETE" }),
    collaboration: (id: string, path: string) => request<{ documentId: string; path: string; fileVersion: number; update: string; presence: Array<{ clientId: string; name: string; color?: string; path: string; line?: number; updatedAt: string }> }>(`/api/projects/${id}/collaboration?path=${encodeURIComponent(path)}`),
    collaborationPersist: (id: string, body: CollaborationPersistRequest) => request<CollaborationPersistResponse>(`/api/projects/${id}/collaboration/persist`, jsonInit("POST", body)),
    collaborationFlush: (id: string, path: string) => request<FileContentResponse>(`/api/projects/${id}/collaboration/flush`, jsonInit("POST", { path })),
    collaborationUpdate: (id: string, body: { path: string; update: string; baseVersion: number; clientId: string; name: string; color?: string; line?: number }) => request<{ documentId: string; path: string; fileVersion: number; update: string; presence: Array<{ clientId: string; name: string; color?: string; path: string; line?: number; updatedAt: string }> }>(`/api/projects/${id}/collaboration`, jsonInit("POST", body)),
    collaborationPresence: (id: string, body: { clientId: string; name: string; path: string; line?: number; color?: string }) => request<CollaboratorPresence[]>(`/api/projects/${id}/collaboration/presence`, jsonInit("POST", body)),
    collaborationToken: (projectId: string, path: string) => request<{ token: string; expiresAt: string; projectId: string; path: string; scope: "read" | "write" }>("/api/collaboration/tokens", jsonInit("POST", { projectId, path })),
    acl: (id: string) => request<Array<{ id: string; pathPrefix: string; subjectType: "user" | "project_role" | "team_role" | "idp_group"; subjectId: string; action: "read" | "comment" | "edit" | "manage" | "run_ai" | "manage_harness" | "export" | "sync_github"; effect: "allow" | "deny" }>>(`/api/projects/${encodeURIComponent(id)}/acl`),
    saveAcl: (projectId: string, ruleId: string, body: { pathPrefix: string; subjectType: "user" | "project_role" | "team_role" | "idp_group"; subjectId: string; action: "read" | "comment" | "edit" | "manage" | "run_ai" | "manage_harness" | "export" | "sync_github"; effect: "allow" | "deny" }) => request<unknown>(`/api/projects/${encodeURIComponent(projectId)}/acl/${encodeURIComponent(ruleId)}`, jsonInit("PUT", body)),
    deleteAcl: (projectId: string, ruleId: string) => request<void>(`/api/projects/${encodeURIComponent(projectId)}/acl/${encodeURIComponent(ruleId)}`, { method: "DELETE" }),
    access: (id: string, path?: string, signal?: AbortSignal) => request<ProjectAccess>(`/api/projects/${id}/access${path ? `?path=${encodeURIComponent(path)}` : ""}`, signal ? { signal } : undefined),
    presence: (id: string, signal?: AbortSignal) => request<CollaboratorPresence[]>(`/api/projects/${id}/collaboration/presence`, signal ? { signal } : undefined),
    leavePresence: (id: string, clientId: string) => request<void>(`/api/projects/${id}/collaboration/presence/${encodeURIComponent(clientId)}`, { method: "DELETE" }),
    startReviewSession: (id: string, path: string, previousId?: string) => request<CollaborationReviewSessionView>(`/api/projects/${id}/review-sessions`, jsonInit("POST", { path, ...(previousId ? { previousId } : {}) })),
    reviewSession: (id: string, reviewId: string) => request<CollaborationReviewSessionView>(`/api/projects/${id}/review-sessions/${encodeURIComponent(reviewId)}`),
    saveReviewSession: (id: string, reviewId: string, body: { draftContent: string; expectedRevision: number; operationId: string }) => request<CollaborationReviewSessionView>(`/api/projects/${id}/review-sessions/${encodeURIComponent(reviewId)}`, jsonInit("PUT", body)),
    decideSuggestion: (id: string, threadId: string, decision: "accepted" | "rejected") => request<{ thread: CommentThreadView }>(`/api/projects/${id}/comments/${encodeURIComponent(threadId)}/decision`, jsonInit("POST", { decision })),
    comments: (id: string, signal?: AbortSignal) => request<CommentThreadView[]>(`/api/projects/${id}/comments`, signal ? { signal } : undefined),
    createComment: (id: string, body: { path?: string; from?: number; to?: number; body: string; quote?: string; replacement?: string; scope?: "project" }) => request<CommentThreadView>(`/api/projects/${id}/comments`, jsonInit("POST", body)),
    replyComment: (id: string, threadId: string, body: string) => request<unknown>(`/api/projects/${id}/comments/${encodeURIComponent(threadId)}/messages`, jsonInit("POST", { body })),
    updateComment: (id: string, threadId: string, status: "open" | "resolved") => request<unknown>(`/api/projects/${id}/comments/${encodeURIComponent(threadId)}`, jsonInit("PATCH", { status })),
    reanchorComment: (id: string, threadId: string, body: { path: string; from: number; to: number; quote?: string }) => request<CommentThreadView>(`/api/projects/${id}/comments/${encodeURIComponent(threadId)}/reanchor`, jsonInit("POST", body)),
    invite: (id: string, body: { email: string; role: "maintainer" | "editor" | "commenter" | "viewer"; expiresAt?: string; message?: string }) => request<{ invitation: { id: string; expiresAt: string; message?: string }; token: string }>(`/api/projects/${id}/invitations`, jsonInit("POST", body)),
    invitations: (id: string) => request<Array<{ id: string; emailNormalized: string; role: string; expiresAt: string; message?: string; createdAt: string; acceptedAt?: string; revokedAt?: string }>>(`/api/projects/${id}/invitations`),
    resendInvitation: (invitationId: string) => request<{ invitation: { id: string; expiresAt: string }; token: string }>(`/api/invitations/${encodeURIComponent(invitationId)}/resend`, { method: "POST" }),
    revokeInvitation: (invitationId: string) => request<void>(`/api/invitations/${encodeURIComponent(invitationId)}`, { method: "DELETE" }),
    members: (id: string) => request<{ members: Array<{ userId: string; role: "owner" | "maintainer" | "editor" | "commenter" | "viewer"; createdAt: string; user: { displayName: string; emailNormalized: string } }>; canManage: boolean }>(`/api/projects/${id}/members`),
    transferToTeam: (id: string, teamId: string) => request<PaperProject>(`/api/projects/${encodeURIComponent(id)}/transfer`, jsonInit("POST", { teamId })),
    transferOwnership: (id: string, personalOwnerUserId: string) => request<PaperProject>(`/api/projects/${id}/transfer`, jsonInit("POST", { personalOwnerUserId })),
    updateMember: (id: string, userId: string, role: "maintainer" | "editor" | "commenter" | "viewer") => request<unknown>(`/api/projects/${id}/members/${encodeURIComponent(userId)}`, jsonInit("PATCH", { role })),
    removeMember: (id: string, userId: string) => request<void>(`/api/projects/${id}/members/${encodeURIComponent(userId)}`, { method: "DELETE" }),
    accessRequests: (id: string) => request<Array<{ id: string; requesterUserId: string; requester: { id: string; displayName: string; emailNormalized: string }; requestedRole: "maintainer" | "editor" | "commenter" | "viewer"; message?: string; status: "pending" | "approved" | "rejected"; createdAt: string }>>(`/api/projects/${id}/access-requests`),
    audit: (id: string) => request<Array<{ id: string; action: string; resourceType: string; resourceId: string; actorUserId?: string; createdAt: string }>>(`/api/projects/${id}/audit`),
    decideAccessRequest: (id: string, requestId: string, approved: boolean) => request<unknown>(`/api/projects/${id}/access-requests/${encodeURIComponent(requestId)}/decision`, jsonInit("POST", { approved })),
    tree: (id: string, signal?: AbortSignal) => request<WorkspaceTreeNode[]>(`/api/projects/${id}/files`, signal ? { signal } : undefined),
    treeLevel: (id: string, directory = "", signal?: AbortSignal) => request<WorkspaceTreeNode[]>(`/api/projects/${id}/files?directory=${encodeURIComponent(directory)}`, signal ? { signal } : undefined),
    outline: (id: string, signal?: AbortSignal) => request<OutlineItem[]>(`/api/projects/${id}/outline`, signal ? { signal } : undefined),
    search: (id: string, query: string, signal?: AbortSignal) => request<{ query: string; matches: Array<{ path: string; line: number; excerpt: string }>; truncated: boolean }>(`/api/projects/${id}/search?query=${encodeURIComponent(query)}`, signal ? { signal } : undefined),
    readFile: (id: string, path: string, signal?: AbortSignal) => request<FileContentResponse>(`/api/projects/${id}/file?path=${encodeURIComponent(path)}`, signal ? { signal } : undefined),
    saveFile: (id: string, path: string, body: SaveFileRequest, signal?: AbortSignal) => request<SaveFileResponse>(`/api/projects/${id}/file?path=${encodeURIComponent(path)}`, jsonInit("PUT", body, signal)),
    createFile: (id: string, path: string, content = "") => request<PaperFile>(`/api/projects/${id}/files`, jsonInit("POST", { path, content })),
    addFile: (id: string, path: string, file: File, signal?: AbortSignal) => request<PaperFile>(`/api/projects/${id}/assets?path=${encodeURIComponent(path)}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body: file, ...(signal ? { signal } : {}) }),
    renameFile: (id: string, from: string, to: string) => request<void>(`/api/projects/${id}/files`, jsonInit("PATCH", { from, to })),
    deleteFile: (id: string, path: string) => request<void>(`/api/projects/${id}/files?path=${encodeURIComponent(path)}`, { method: "DELETE" })
    ,delete: (id: string) => request<void>(`/api/projects/${id}`, { method: "DELETE" })
  },
  uploads: {
    create: (body: { projectName: string; mainDocument: string; venue: string; publicationTarget?: PublicationTarget; sourceName: string; entries: UploadManifestEntry[] }, signal?: AbortSignal) => request<UploadSession>("/api/upload-sessions", jsonInit("POST", body, signal)),
    file: (id: string, path: string, file: File, signal?: AbortSignal) => request<UploadSession>(`/api/upload-sessions/${id}/files?path=${encodeURIComponent(path)}`, {
      method: "PUT",
      headers: { "content-type": "application/octet-stream" },
      body: file,
      ...(signal ? { signal } : {})
    }),
    complete: (id: string, signal?: AbortSignal) => request<PaperProject>(`/api/upload-sessions/${id}/complete`, { method: "POST", ...(signal ? { signal } : {}) }),
    cancel: (id: string) => request<void>(`/api/upload-sessions/${id}`, { method: "DELETE" })
  },
  github: {
    import: (body: GithubImportRequest, signal?: AbortSignal) => request<PaperProject>("/api/project-imports/github", jsonInit("POST", body, signal)),
    startSync: (projectId: string, signal?: AbortSignal) => request<GithubSyncRun>(`/api/projects/${projectId}/github-sync`, { method: "POST", ...(signal ? { signal } : {}) }),
    resolveSync: (projectId: string, syncId: string, resolutions: GithubSyncResolution[]) => request<GithubSyncRun>(`/api/projects/${projectId}/github-sync/${syncId}/resolve`, jsonInit("POST", { resolutions })),
    finalizeSync: (projectId: string, syncId: string) => request<GithubSyncRun>(`/api/projects/${projectId}/github-sync/${syncId}/finalize`, { method: "POST" })
  },
  revisions: {
    propose: (projectId: string, body: ReviseRequest, signal?: AbortSignal) => request<ReviseResponse>(`/api/projects/${projectId}/revisions`, jsonInit("POST", body, signal)),
    accept: (projectId: string, changeSetId: string) => request<ChangeSet>(`/api/projects/${projectId}/change-sets/${changeSetId}/accept`, { method: "POST" }),
    reject: (projectId: string, changeSetId: string) => request<ChangeSet>(`/api/projects/${projectId}/change-sets/${changeSetId}/reject`, { method: "POST" }),
    rollback: (projectId: string, changeSetId: string, resolutions?: Array<{ path: string; currentVersion: number; content: string }>) => request<ChangeSet>(`/api/projects/${projectId}/change-sets/${changeSetId}/rollback`, resolutions?.length ? jsonInit("POST", { resolutions }) : { method: "POST" }),
    get: (projectId: string, changeSetId: string, signal?: AbortSignal) => request<ChangeSet>(`/api/projects/${projectId}/change-sets/${changeSetId}`, signal ? { signal } : undefined),
    edit: (projectId: string, changeSetId: string, body: ChangeSetEditRequest) => request<ChangeSet>(`/api/projects/${projectId}/change-sets/${changeSetId}`, jsonInit("PATCH", body)),
    decide: (projectId: string, changeSetId: string, body: ChangeSetDecisionRequest) => request<ChangeSet>(`/api/projects/${projectId}/change-sets/${changeSetId}/decide`, jsonInit("POST", body)),
    finish: (projectId: string, changeSetId: string) => request<ChangeSet>(`/api/projects/${projectId}/change-sets/${changeSetId}/finish`, { method: "POST" })
  },
  structuredCandidates: {
    propose: (projectId: string, body: { kind: "table" | "equation"; targetPath: string; sourceFormat: "csv" | "natural-language" | "latex"; source: string; caption?: string; label?: string }) => request<import("@fastwrite/shared").TableEquationCandidate>(`/api/projects/${projectId}/table-equation-candidates`, jsonInit("POST", body)),
    compileCheck: (projectId: string, changeSetId: string) => request<{ status: "passed" | "failed"; message: string; changeSetId: string }>(`/api/projects/${projectId}/table-equation-candidates/${changeSetId}/compile-check`, { method: "POST" })
  },
  drafts: {
    list: (projectId: string, signal?: AbortSignal) => request<DraftPlan[]>(`/api/projects/${projectId}/drafts`, signal ? { signal } : undefined),
    plan: (projectId: string, body: DraftRequest, signal?: AbortSignal) => request<DraftPlanResponse>(`/api/projects/${projectId}/drafts`, jsonInit("POST", body, signal)),
    confirm: (projectId: string, planId: string, outline: DraftOutlineSection[], signal?: AbortSignal) => request<DraftPlanResponse & { changeSet: ChangeSet }>(`/api/projects/${projectId}/drafts/${planId}/confirm`, jsonInit("POST", { outline }, signal)),
    cancel: (projectId: string, planId: string) => request<DraftPlan>(`/api/projects/${projectId}/drafts/${planId}/cancel`, { method: "POST" })
  },
  reviews: {
    list: (projectId: string, signal?: AbortSignal) => request<ReviewReport[]>(`/api/projects/${projectId}/reviews`, signal ? { signal } : undefined),
    run: (projectId: string, sourceOnly: boolean, signal?: AbortSignal) => request<ReviewResponse>(`/api/projects/${projectId}/reviews`, jsonInit("POST", { sourceOnly }, signal)),
    updateIssue: (projectId: string, issueId: string, body: { status?: ReviewIssueStatus; priority?: number; reason?: string }) => request<ReviewIssue>(`/api/projects/${projectId}/review-issues/${issueId}`, jsonInit("PATCH", body)),
    createIssue: (projectId: string, body: Pick<ReviewIssue, "category" | "severity" | "title" | "rationale" | "impact" | "suggestion"> & { reportId?: string }) => request<ReviewIssue>(`/api/projects/${projectId}/review-issues`, jsonInit("POST", body)),
    mergeIssues: (projectId: string, masterId: string, duplicateIds: string[], reason?: string) => request<ReviewIssue>(`/api/projects/${projectId}/review-issues/${masterId}/merge`, jsonInit("POST", { duplicateIds, ...(reason ? { reason } : {}) }))
  },
  memory: {
    get: (projectId: string, signal?: AbortSignal) => request<PaperMemory | null>(`/api/projects/${projectId}/memory`, signal ? { signal } : undefined),
    extract: (projectId: string, signal?: AbortSignal) => request<PaperMemory>(`/api/projects/${projectId}/memory/extract`, { method: "POST", ...(signal ? { signal } : {}) }),
    apply: (projectId: string) => request<PaperMemory>(`/api/projects/${projectId}/memory/apply`, { method: "POST" }),
    updateOverview: (projectId: string, body: { content: string; locked?: boolean }) => request<PaperMemory>(`/api/projects/${projectId}/memory/overview`, jsonInit("PATCH", body)),
    acceptOverviewCandidate: (projectId: string) => request<PaperMemory>(`/api/projects/${projectId}/memory/overview/accept`, { method: "POST" }),
    updateSection: (projectId: string, sectionId: string, body: { content: string; locked?: boolean }) => request<PaperMemory>(`/api/projects/${projectId}/memory/sections/${encodeURIComponent(sectionId)}`, jsonInit("PATCH", body)),
    acceptSectionCandidate: (projectId: string, sectionId: string) => request<PaperMemory>(`/api/projects/${projectId}/memory/sections/${encodeURIComponent(sectionId)}/accept`, { method: "POST" }),
    updateItem: (projectId: string, itemId: string, body: { status?: MemoryItemStatus; content?: string; label?: string }) => request<PaperMemory>(`/api/projects/${projectId}/memory/items/${itemId}`, jsonInit("PATCH", body)),
    acceptItemCandidate: (projectId: string, itemId: string) => request<PaperMemory>(`/api/projects/${projectId}/memory/items/${itemId}/accept`, { method: "POST" }),
    rollback: (projectId: string) => request<PaperMemory>(`/api/projects/${projectId}/memory/rollback`, { method: "POST" })
  },
  agentTasks: {
    runs: (projectId: string, signal?: AbortSignal) => request<AgentRun[]>(`/api/projects/${projectId}/agent-runs`, signal ? { signal } : undefined),
    list: (projectId: string, signal?: AbortSignal) => request<AgentTaskPlan[]>(`/api/projects/${projectId}/agent-tasks`, signal ? { signal } : undefined),
    plan: (projectId: string, body: AgentTaskRequest, signal?: AbortSignal) => request<AgentTaskPlanResponse & { resolution?: IssueResolution }>(`/api/projects/${projectId}/agent-tasks`, jsonInit("POST", body, signal)),
    confirm: (projectId: string, planId: string, signal?: AbortSignal) => request<AgentTaskPlanResponse & { changeSet: ChangeSet; resolution?: IssueResolution }>(`/api/projects/${projectId}/agent-tasks/${planId}/confirm`, { method: "POST", ...(signal ? { signal } : {}) }),
    cancel: (projectId: string, planId: string) => request<AgentTaskPlan>(`/api/projects/${projectId}/agent-tasks/${planId}/cancel`, { method: "POST" }),
    resolutions: (projectId: string, signal?: AbortSignal) => request<IssueResolution[]>(`/api/projects/${projectId}/issue-resolutions`, signal ? { signal } : undefined),
    rereview: (projectId: string, resolutionId: string, signal?: AbortSignal) => request<IssueResolution>(`/api/projects/${projectId}/issue-resolutions/${resolutionId}/rereview`, { method: "POST", ...(signal ? { signal } : {}) }),
    reopen: (projectId: string, resolutionId: string) => request<IssueResolution>(`/api/projects/${projectId}/issue-resolutions/${resolutionId}/reopen`, { method: "POST" })
  },
  compiledPreview: (projectId: string, after?: string, signal?: AbortSignal) => request<{ success: boolean; projectVersion: number; snapshotId: string; pdfBase64?: string; syncTexData?: string; workspacePaths: string[]; log: string } | null>(`/api/projects/${projectId}/compiled-preview${after ? `?after=${encodeURIComponent(after)}` : ""}`, signal ? { signal } : undefined),
  compileResults: {
    latest: (projectId: string, signal?: AbortSignal) => request<CompileRecord | null>(`/api/projects/${projectId}/compile-results/latest`, signal ? { signal } : undefined),
    record: (projectId: string, body: { projectVersion: number; status: "success" | "error"; summary: string }) => request<CompileRecord>(`/api/projects/${projectId}/compile-results`, jsonInit("POST", body))
  },
  compiler: {
    compileOnServer: (projectId: string, signal?: AbortSignal) => request<{ id: string; kind: "latex.compile"; status: "queued" | "running" | "completed" | "failed" | "cancelled" }>(`/api/projects/${projectId}/compile`, { method: "POST", ...(signal ? { signal } : {}) }),
    compileJob: (jobId: string, signal?: AbortSignal) => api.jobs.get(jobId, signal)
  },
  completions: {
    suggest: (projectId: string, body: CompletionRequest, signal?: AbortSignal) => request<CompletionResponse>(`/api/projects/${projectId}/completions`, jsonInit("POST", body, signal))
  },
  compliance: {
    check: (projectId: string, body: { renderedPages?: number; mainBodyPages?: number; verifyCitationsOnline?: boolean }, signal?: AbortSignal) => request<ComplianceReport>(`/api/projects/${projectId}/compliance-checks`, jsonInit("POST", body, signal))
  },
  research: {
    search: (projectId: string, query: string, signal?: AbortSignal) => request<{ run: ResearchRun; works: ResearchWork[] }>(`/api/projects/${projectId}/research-runs`, jsonInit("POST", { query }, signal)),
    confirm: (projectId: string, runId: string) => request<ResearchRun>(`/api/projects/${projectId}/research-runs/${runId}/confirm`, { method: "POST" }),
    updatePlan: (projectId: string, runId: string, queryPlan: { steps: string[]; rationale?: string; inclusionCriteria?: string[]; exclusionCriteria?: string[]; extractionFields?: string[] }) => request<ResearchRun>(`/api/projects/${projectId}/research-runs/${runId}`, jsonInit("PATCH", queryPlan)),
    cancel: (projectId: string, runId: string) => request<ResearchRun>(`/api/projects/${projectId}/research-runs/${runId}/cancel`, { method: "POST" }),
    screening: (projectId: string, runId: string) => request<Array<{ id: string; projectId: string; runId: string; workId: string; decision: "included" | "excluded" | "uncertain"; reason?: string; extracted?: Record<string, string>; decidedAt: string; updatedAt: string }>>(`/api/projects/${projectId}/research-runs/${runId}/screening`),
    updateScreening: (projectId: string, runId: string, workId: string, body: { decision: "included" | "excluded" | "uncertain"; reason?: string; extracted?: Record<string, string> }) => request(`/api/projects/${projectId}/research-runs/${runId}/screening/${workId}`, jsonInit("PUT", body)),
    works: (projectId: string, signal?: AbortSignal) => request<ProjectResearchWorkDetails[]>(`/api/projects/${projectId}/research-works`, signal ? { signal } : undefined),
    fastReadBundles: (projectId: string, signal?: AbortSignal) => request<FastReadBundleReceipt[]>(`/api/projects/${projectId}/fastread-bundles`, signal ? { signal } : undefined),
    importFastReadBundles: (projectId: string, manifestPath?: string) => request<FastReadBundleReceipt[]>(`/api/projects/${projectId}/fastread-bundles/import`, jsonInit("POST", manifestPath ? { manifestPath } : {})),
    import: (projectId: string, body: { title: string; authors?: string[]; year?: number; venue?: string; doi?: string; arxiv?: string; citationKey?: string }) => request<ResearchWork>(`/api/projects/${projectId}/research-works/import`, jsonInit("POST", body)),
    approve: (projectId: string, workId: string, body: { status?: "candidate" | "saved" | "rejected"; citationKey?: string }) => request<ProjectResearchWork>(`/api/projects/${projectId}/research-works/${workId}`, jsonInit("PATCH", body)),
    verifyMetadata: (projectId: string, workId: string) => request<ResearchWork>(`/api/projects/${projectId}/research-works/${workId}/verify-metadata`, { method: "POST" }),
    citationContext: (projectId: string, key: string) => request<{ key: string; contexts: Array<{ path: string; line: number; excerpt: string }>; bibliography?: { path: string; line: number; entry: string } }>(`/api/projects/${projectId}/research-citations/${encodeURIComponent(key)}`),
    bibtexChange: (projectId: string, workId: string, targetBibPath: string) => request<ChangeSet>(`/api/projects/${projectId}/research-works/${workId}/bibtex-changes`, jsonInit("POST", { targetBibPath }))
    ,pdfEvidence: (projectId: string, workId: string, pdfBase64: string) => request<SourceEvidence[]>(`/api/projects/${projectId}/research-works/${workId}/pdf-evidence`, jsonInit("POST", { pdfBase64, authorized: true }))
  },
  claims: {
    cockpit: (projectId: string, signal?: AbortSignal) => request<EvidenceCockpit>(`/api/projects/${projectId}/evidence-cockpit`, signal ? { signal } : undefined),
    citationReviewer: (projectId: string, signal?: AbortSignal) => request<CitationReviewer>(`/api/projects/${projectId}/citation-reviewer`, signal ? { signal } : undefined),
    scan: (projectId: string) => request<PaperClaim[]>(`/api/projects/${projectId}/claim-scans`, { method: "POST" }),
    list: (projectId: string, signal?: AbortSignal) => request<PaperClaim[]>(`/api/projects/${projectId}/claims`, signal ? { signal } : undefined),
    links: (projectId: string, claimId?: string) => request<ClaimEvidenceLink[]>(claimId ? `/api/projects/${projectId}/claims/${claimId}/links` : `/api/projects/${projectId}/claim-links`),
    linkEvidence: (projectId: string, claimId: string, evidenceId: string, citationKey?: string) => request<ClaimEvidenceLink>(`/api/projects/${projectId}/claims/${claimId}/links`, jsonInit("POST", { kind: "literature", evidenceId, ...(citationKey ? { citationKey } : {}) })),
    linkWaiver: (projectId: string, claimId: string, reason: string) => request<ClaimEvidenceLink>(`/api/projects/${projectId}/claims/${claimId}/links`, jsonInit("POST", { kind: "review-waiver", reason, approvedByUser: true })),
    unlinkEvidence: (projectId: string, claimId: string, linkId: string) => request<void>(`/api/projects/${projectId}/claims/${claimId}/links/${linkId}`, { method: "DELETE" }),
    reanchor: (projectId: string, claimId: string) => request<PaperClaim>(`/api/projects/${projectId}/claims/${claimId}/reanchor`, { method: "POST" }),
    update: (projectId: string, claimId: string, body: { reviewStatus?: PaperClaim["reviewStatus"] }) => request<PaperClaim>(`/api/projects/${projectId}/claims/${claimId}`, jsonInit("PATCH", body)),
    evidence: (projectId: string) => request<SourceEvidence[]>(`/api/projects/${projectId}/evidence`),
    updateEvidence: (projectId: string, evidenceId: string, updates: { status?: SourceEvidence["status"]; stance?: SourceEvidence["stance"]; representation?: SourceEvidence["representation"] }) => request<SourceEvidence>(`/api/projects/${projectId}/evidence/${evidenceId}`, jsonInit("PATCH", updates)),
    addEvidence: (projectId: string, body: { workId: string; content: string; kind?: string; locator: string; locatorType?: string; origin?: string; representation?: string; stance?: "supports" | "contradicts" | "mentions" | "unknown" }) => request<SourceEvidence>(`/api/projects/${projectId}/evidence`, jsonInit("POST", body)),
    writingChecks: (projectId: string, signal?: AbortSignal) => request<{ projectId: string; projectVersion: number; findings: HunkFinding[] }>(`/api/projects/${projectId}/writing-checks`, { method: "POST", ...(signal ? { signal } : {}) }),
    argumentGraph: (projectId: string, signal?: AbortSignal) => request<{ projectId: string; relations: ClaimRelation[] }>(`/api/projects/${projectId}/argument-graph`, signal ? { signal } : undefined),
    confirmRelation: (projectId: string, body: { fromClaimId: string; toClaimId: string; type: ClaimRelation["type"] }) => request<ClaimRelation>(`/api/projects/${projectId}/argument-graph/confirm`, jsonInit("POST", body)),
    adversarialMemo: (projectId: string, signal?: AbortSignal) => request<{ id: string; projectId: string; advisory: true; strongestRejection: string; objections: Array<{ id: string; kind: string; message: string; claimIds: string[]; anchorPaths: string[]; selectable: true }>; createdAt: string }>(`/api/projects/${projectId}/adversarial-memo`, { method: "POST", ...(signal ? { signal } : {}) })
  },
  alignment: {
    check: (projectId: string) => request<{ projectId: string; findings: AlignmentFinding[] }>(`/api/projects/${projectId}/alignment-checks`, { method: "POST" })
  }
};
