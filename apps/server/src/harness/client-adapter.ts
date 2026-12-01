import {requestHarnessClient} from './client-context'
import { createHash } from 'node:crypto'
import { profileFor, snapshotWorkspace, applyWorkspaceResult } from '@fastrd/harness-client/node'
import type { HarnessClient, Profile, WorkspaceSnapshot } from '@fastrd/harness-client'
import type { HarnessAdapter, HarnessCapabilities, HarnessEvent, HarnessKind, HarnessStatus, SendMessageInput, SessionReference } from '@fastwrite/harness-core'

export class ClientHarnessAdapter implements HarnessAdapter {
  private active = new Map<string, { id: string; client: HarnessClient }>()
  constructor(
    readonly kind: HarnessKind, private suppliedClient?: HarnessClient, private profileId = profileFor(kind),
    private readonly productIdForWorkspace?: (cwd: string) => string | undefined,
  ) {}
  private get client(){return this.suppliedClient ?? requestHarnessClient()}
  private async profile(): Promise<Profile> {
    const profile = (await this.client.profiles()).find(p => p.id === this.profileId && p.provider === this.kind && p.apps.includes('fastwrite'))
    if (!profile) throw new Error(`FastHarness profile '${this.profileId}' is unavailable for FastWrite`)
    return profile
  }
  async getStatus(): Promise<HarnessStatus> {
    try { const p = await this.profile(); return { kind: this.kind, state: 'ready', message: `${p.name} · ${p.model}`, version: `v1/profile-${p.version}` } }
    catch (error) { return { kind: this.kind, state: 'unavailable', message: error instanceof Error ? error.message : 'FastHarness unavailable' } }
  }
  async getCapabilities(): Promise<HarnessCapabilities> { let c;try{c = (await this.profile()).capabilities}catch{return {streaming:false,sessions:false,resume:false,approvals:false,skills:false,mcp:false,images:false}}; return { streaming: true, sessions: true, resume: c.resume, approvals: c.approvals, skills: c.skills, mcp: "mcp" in c && c.mcp === true, images: c.images } }
  async createSession(input: { cwd: string; title?: string }): Promise<SessionReference> {
    const p = await this.profile(), info = await this.client.info()
    if (info.mode === 'local' && p.policy === 'workspace') this.requireProductWorkspace(input.cwd)
    const session = await this.client.createSession({ app: 'fastwrite', projectId: this.productIdForWorkspace?.(input.cwd) ?? createHash('sha256').update(input.cwd).digest('hex'), profileId: p.id, title: input.title ?? 'FastWrite' })
    return { harness: this.kind, sessionId: session.id, cwd: input.cwd }
  }
  async resumeSession(session: SessionReference): Promise<SessionReference> {
    const remote = await this.client.session(session.sessionId)
    const previousId = createHash('sha256').update(session.cwd).digest('hex')
    const projectId = this.productIdForWorkspace?.(session.cwd)
    if (remote.session.app !== 'fastwrite' || remote.session.profileId !== this.profileId || (remote.session.projectId !== projectId && remote.session.projectId !== previousId)) throw new Error('FastHarness session binding mismatch')
    return session
  }
  async *sendMessage(input: SendMessageInput): AsyncIterable<HarnessEvent> {
    input.signal?.throwIfAborted(); const p = await this.profile()
    if (input.model && input.model !== p.model) throw new Error(`Model is managed by FastHarness profile '${p.name}': ${p.model}`)
    await this.resumeSession(input.session)
    let baseline: WorkspaceSnapshot | undefined
    if (p.policy === 'workspace') {
      if ((await this.client.info()).mode === 'local') this.requireProductWorkspace(input.session.cwd)
      baseline = await snapshotWorkspace(input.session.cwd)
      const remote = await this.client.files(input.session.sessionId)
      await this.client.uploadFiles(input.session.sessionId, { revision: remote.revision, files: baseline.files })
    }
    const run = await this.client.start(input.session.sessionId, { content: input.content, skills: input.skills?.map(skill => skill.id) ?? [] })
    const client = this.client
    this.active.set(input.session.sessionId, { id: run.id, client })
    let cancel: Promise<unknown> | undefined
    const abort = () => { cancel ??= this.client.cancel(run.id); void cancel.catch(() => {}) }
    input.signal?.addEventListener('abort', abort, { once: true }); if (input.signal?.aborted) abort()
    try {
      for await (const event of this.client.events(run.id)) {
        switch (event.type) {
          case 'run.started': yield { type: 'run.started', runId: run.id }; break
          case 'assistant.delta': yield { type: 'assistant.delta', runId: run.id, text: String(event.data.text ?? '') }; break
          case 'approval.requested': yield { type: 'approval.requested', runId: run.id, approvalId: `${run.id}:${event.data.approvalId}`, reason: String(event.data.reason ?? '') }; break
          case 'run.completed':
            if (baseline) {
              try { await applyWorkspaceResult(input.session.cwd, baseline, await this.client.files(input.session.sessionId)) }
              catch (error) { yield { type: 'run.failed', runId: run.id, error: error instanceof Error ? error.message : 'Cloud workspace synchronization failed' }; break }
            }
            yield { type: 'run.completed', runId: run.id, result: event.data.output }; break
          case 'run.failed': case 'run.interrupted': yield { type: 'run.failed', runId: run.id, error: String(event.data.error ?? 'Harness interrupted') }; break
          case 'run.cancelled': yield { type: 'run.cancelled', runId: run.id }; break
        }
      }
      await cancel
    } finally { input.signal?.removeEventListener('abort', abort); this.active.delete(input.session.sessionId) }
  }
  private requireProductWorkspace(cwd: string) {
    if (!this.productIdForWorkspace?.(cwd)) throw new Error('FastWrite FastHarness sessions require a FastWrite project workspace')
  }
  async cancelRun(input: { session: SessionReference; runId?: string }) { const id = input.runId ?? this.active.get(input.session.sessionId)?.id; if (id) { const run = await this.client.run(id); if (run.sessionId !== input.session.sessionId) throw new Error('Run/session mismatch'); await this.client.cancel(id) } }
  async resolveApproval(input: { approvalId: string; decision: 'approved' | 'denied' }) { const [run, approval, extra] = input.approvalId.split(':'); if (!run || !approval || extra) throw new Error('Invalid FastHarness approval'); await this.client.approve(run, approval, input.decision === 'approved' ? 'accept' : 'decline') }
  async dispose() { await Promise.all([...this.active.values()].map(run => run.client.cancel(run.id))) }
}
