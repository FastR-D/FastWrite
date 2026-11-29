import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type { Principal } from "../auth/auth-service";
import { JsonDatabase } from "../storage/database";
import { FastCASTelemetry, type ActivityEvent } from "./fastcas-telemetry";

const connection = { issuer: "https://cas.test/", clientId: "write", clientSecret: "secret+%: space" };
const actor: Principal = { sessionId: "session-1", user: { id: "user-1", emailNormalized: "alice@example.test", displayName: "Alice", platformRole: "user", status: "active", authzVersion: 1, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" } };
const input = { module: "editor", metric_type: "edits_count" as const, resource_id: "project-1" };
const reporters: FastCASTelemetry[] = [];
afterEach(() => { for (const reporter of reporters.splice(0)) reporter.close(); });
function fixture(transport = mock(async (_url: string, _init: RequestInit) => new Response(null, { status: 204 })), credentials: typeof connection | undefined = connection) {
  const state = new JsonDatabase("/unused-telemetry-test").snapshot();
  const reporter = new FastCASTelemetry({ snapshot: () => state }, credentials, transport);
  reporters.push(reporter);
  return { reporter, transport, state };
}
function events(init: RequestInit): ActivityEvent[] { return JSON.parse(init.body as string).events; }

describe("FastCAS telemetry", () => {
  test("defers the twentieth event, batches it with prior events, and sends the FastCAS schema and Basic auth", async () => {
    const { reporter, transport } = fixture();
    for (let index = 0; index < 19; index++) reporter.record(actor, input);
    expect(transport).not.toHaveBeenCalled();
    reporter.record(actor, input);
    expect(transport).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, init] = transport.mock.calls[0]!;
    expect(url).toBe("https://cas.test/api/v1/telemetry/events");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("Authorization")).toBe(`Basic ${Buffer.from("write:secret%2B%25%3A%20space").toString("base64")}`);
    expect(new Headers(init.headers).get("Content-Type")).toBe("application/json");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(Object.keys(JSON.parse(init.body as string))).toEqual(["events"]);
    const batch = events(init);
    expect(batch).toHaveLength(20);
    expect(new Set(batch.map(event => event.idempotency_key)).size).toBe(20);
    expect(batch[0]).toEqual({ ...input, value: 1, subject: actor.user.id, unit: "count", idempotency_key: expect.any(String), occurred_at: expect.any(String) });
    expect(new Date(batch[0]!.occurred_at).toISOString()).toBe(batch[0]!.occurred_at);
  });

  test("flushes small batches on the 10-second timer with a 4-second timeout", async () => {
    const { reporter, transport } = fixture();
    const interval = spyOn(globalThis, "setInterval");
    const timeout = spyOn(AbortSignal, "timeout");
    try {
      reporter.record(actor, { module: "editor", metric_type: "active_seconds", value: 60 });
      expect(interval.mock.calls[0]![1]).toBe(10_000);
      const tick = interval.mock.calls[0]![0] as () => void;
      tick();
      await Promise.resolve();
      expect(timeout).toHaveBeenCalledWith(4000);
      expect(events(transport.mock.calls[0]![1])[0]).toMatchObject({ metric_type: "active_seconds", value: 60, unit: "seconds" });
      tick();
      expect(transport).toHaveBeenCalledTimes(1);
    } finally { interval.mockRestore(); timeout.mockRestore(); }
  });

  test("resolves an active issuer-matched link, then session subject, then local ID", async () => {
    const { reporter, transport, state } = fixture();
    state.sessions.push({ id: actor.sessionId, userId: actor.user.id, casIssuer: connection.issuer, casSub: "session-subject", tokenHash: "hash", createdAt: "", expiresAt: "" });
    const link = { id: "link-1", client_id: "write", local_account_ref: actor.user.id, subject: "linked-subject", state: "active" as const, version: 1, verified_at: "2026-01-01T00:00:00Z" };
    state.fastcasLinks.push({ userId: actor.user.id, issuer: "https://other.test", link: { ...link, subject: "wrong-issuer" } });
    state.fastcasLinks.push({ userId: actor.user.id, issuer: connection.issuer, link });
    reporter.record(actor, input);
    state.fastcasLinks[1]!.link.state = "revoked";
    reporter.record(actor, input);
    state.sessions.length = 0;
    reporter.record(actor, input);
    await reporter.flush();
    expect(events(transport.mock.calls[0]![1]).map(event => event.subject)).toEqual(["linked-subject", "session-subject", actor.user.id]);
  });

  test("disabled or incomplete configuration and anonymous actors are silent no-ops", async () => {
    const { state } = fixture();
    const transport = mock(async () => new Response());
    for (const credentials of [{}, { issuer: connection.issuer }, { ...connection, clientId: "" }, { ...connection, clientSecret: "" }]) {
      const reporter = new FastCASTelemetry({ snapshot: () => { throw new Error("must not read identity"); } }, credentials, transport);
      reporters.push(reporter);
      expect(() => reporter.record(actor, input)).not.toThrow();
      await reporter.flush();
    }
    const anonymous = new FastCASTelemetry({ snapshot: () => state }, connection, transport);
    reporters.push(anonymous);
    anonymous.record(undefined, input);
    await anonymous.flush();
    expect(transport).not.toHaveBeenCalled();
  });

  test("network errors, timeouts, non-2xx responses and synchronous failures are dropped silently", async () => {
    for (const failure of [new Error("offline"), new DOMException("timeout", "TimeoutError"), new Response(null, { status: 503 })]) {
      const transport = mock(async (_url: string, _init: RequestInit) => { if (failure instanceof Error) throw failure; return failure; });
      const { reporter } = fixture(transport);
      reporter.record(actor, input);
      await expect(reporter.flush()).resolves.toBeUndefined();
      await reporter.flush();
      expect(transport).toHaveBeenCalledTimes(1);
      reporter.record(actor, input);
      await reporter.flush();
      expect(transport).toHaveBeenCalledTimes(2);
    }
    const { reporter } = fixture(mock(() => { throw new Error("synchronous failure"); }));
    expect(() => reporter.record(actor, input)).not.toThrow();
    await expect(reporter.flush()).resolves.toBeUndefined();
    const broken = new FastCASTelemetry({ snapshot: () => { throw new Error("identity lookup failed"); } }, connection);
    reporters.push(broken);
    expect(() => broken.record(actor, input)).not.toThrow();
  });

  test("keeps request enqueueing non-blocking, bounds the queue and serializes batches of at most 200", async () => {
    let finish!: (response: Response) => void;
    const transport = mock((_url: string, _init: RequestInit) => new Promise<Response>(resolve => { finish = resolve; }));
    const { reporter } = fixture(transport);
    reporter.record(actor, input);
    const first = reporter.flush();
    for (let index = 0; index < 1100; index++) reporter.record(actor, input);
    await reporter.flush();
    expect(transport).toHaveBeenCalledTimes(1);
    finish(new Response());
    await first;
    for (let index = 0; index < 5; index++) {
      await Promise.resolve();
      expect(events(transport.mock.calls[index + 1]![1])).toHaveLength(200);
      finish(new Response());
      await Promise.resolve();
    }
    expect(transport).toHaveBeenCalledTimes(6);
  });

  test("request context preserves attribution for internal Harness work", async () => {
    const { reporter, transport } = fixture();
    await reporter.runAs(() => actor, "project-1", async () => {
      await Promise.resolve();
      reporter.record(undefined, { module: "ai_assistant", metric_type: "ai_runs" });
    });
    reporter.record(undefined, input);
    await reporter.flush();
    expect(events(transport.mock.calls[0]![1])).toHaveLength(1);
    expect(events(transport.mock.calls[0]![1])[0]).toMatchObject({ subject: actor.user.id, resource_id: "project-1", metric_type: "ai_runs" });
  });
});
