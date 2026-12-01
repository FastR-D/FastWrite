import { AsyncLocalStorage } from "node:async_hooks";
import { config } from "../config";
import type { Principal } from "../auth/auth-service";
import type { JsonDatabase } from "../storage/database";

export type ActivityMetric = "documents_created" | "edits_count" | "ai_runs" | "comments_count" | "shares_created" | "active_seconds" | "exports_count" | "latex_compiles" | "checkpoints_created" | "citations_synced";
export interface ActivityInput { module: string; metric_type: ActivityMetric; value?: number; resource_id?: string; }
export interface ActivityEvent extends ActivityInput { subject: string; value: number; idempotency_key: string; occurred_at: string; unit: "count" | "seconds"; }
type Connection = { issuer?: string; clientId?: string; clientSecret?: string };
type Transport = (url: string, init: RequestInit) => Promise<Response>;

/** Best-effort telemetry: no persistence, retries, logging, or request-path I/O. */
export class FastCASTelemetry {
  private readonly context = new AsyncLocalStorage<{ actor: () => Principal | undefined; resourceId?: string | undefined }>();
  private readonly pending: ActivityEvent[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private flushing = false;
  private scheduled = false;
  private closed = false;

  constructor(private readonly database: Pick<JsonDatabase, "snapshot">,
    private readonly connection: Connection | undefined = config.fastcas,
    private readonly transport: Transport = (url, init) => fetch(url, init)) {}

  runAs<T>(actor: () => Principal | undefined, resourceId: string | undefined, operation: () => T): T {
    return this.context.run({ actor, resourceId }, operation);
  }

  record(principal: Principal | undefined, input: ActivityInput): void {
    try {
      if (this.closed || !this.connection?.issuer || !this.connection.clientId || !this.connection.clientSecret) return;
      const actor = principal ?? this.context.getStore()?.actor();
      if (!actor || this.pending.length >= 1000) return;
      const state = this.database.snapshot();
      const casLink = state.fastcasLinks.find(item => item.userId === actor.user.id && item.issuer === this.connection!.issuer && item.link.state === "active")?.link;
      const session = state.sessions.find(item => item.id === actor.sessionId && item.userId === actor.user.id && item.casIssuer === this.connection!.issuer);
      const resourceId = input.resource_id ?? this.context.getStore()?.resourceId;
      this.pending.push({ ...input, ...(resourceId ? { resource_id: resourceId } : {}),
        subject: casLink?.subject || session?.casSub || actor.user.id,
        value: input.value ?? 1, unit: input.metric_type === "active_seconds" ? "seconds" : "count",
        idempotency_key: crypto.randomUUID(), occurred_at: new Date().toISOString() });
      if (!this.timer) {
        this.timer = setInterval(() => { void this.flush(); }, 10_000);
        this.timer.unref?.();
      }
      if (this.pending.length >= 20) this.scheduleFlush();
    } catch { /* Telemetry must never fail an application operation. */ }
  }

  private scheduleFlush(): void {
    if (this.scheduled || this.flushing) return;
    this.scheduled = true;
    queueMicrotask(() => { this.scheduled = false; void this.flush(); });
  }

  async flush(): Promise<void> {
    if (this.flushing || this.closed || !this.pending.length) return;
    this.flushing = true;
    try {
      const events = this.pending.splice(0, 200);
      const connection = this.connection!;
      await this.transport(`${connection.issuer!.replace(/\/+$/, "")}/api/v1/telemetry/events`, {
        method: "POST",
        headers: { Authorization: `Basic ${Buffer.from(`${encodeURIComponent(connection.clientId!)}:${encodeURIComponent(connection.clientSecret!)}`).toString("base64")}`, "Content-Type": "application/json", "X-FastCAS-Activity-Aggregation": "daily" },
        body: JSON.stringify({ events }), signal: AbortSignal.timeout(4000)
      });
      // Non-2xx responses are deliberately dropped as well; telemetry is best effort.
    } catch { /* Network errors, timeouts and synchronous transport failures are silent. */ }
    finally {
      this.flushing = false;
      if (!this.pending.length && this.timer) { clearInterval(this.timer); this.timer = undefined; }
      if (this.pending.length >= 20) this.scheduleFlush();
    }
  }

  close(): void {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    this.pending.length = 0;
  }
}
