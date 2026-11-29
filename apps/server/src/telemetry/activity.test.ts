import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApplication } from "../app";
import { FastCASTelemetry } from "./fastcas-telemetry";

const directories: string[] = [];
afterEach(async () => { await Promise.all(directories.splice(0).map(directory => rm(directory, { recursive: true, force: true }))); });
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "fastwrite-activity-"));
  directories.push(directory);
  const app = await createApplication(directory, { features: { serverAuth: false }, developmentAdmin: false,
    latexCompiler: { compile: async () => ({ success: true, projectVersion: 1, snapshotId: "snapshot", engine: "server", log: "", workspacePaths: [] }) } });
  const send = (path: string, body?: unknown, token?: string, method = "POST") => app(new Request(`http://fastwrite.test${path}`, {
    method, headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  }));
  const response = await send("/api/auth/register", { email: "telemetry@example.test", password: "correct-horse-battery-staple" });
  expect(response.status).toBe(201);
  const account = await response.json() as { token: string; user: { id: string } };
  return { send, account };
}

test("activity requires authentication even without serverAuth, allowlists metrics and bounds, and derives actor server-side", async () => {
  const { send, account } = await fixture();
  const record = spyOn(FastCASTelemetry.prototype, "record").mockImplementation(() => {});
  try {
    const valid = { module: "editor", metric_type: "active_seconds", value: 60 };
    expect((await send("/api/telemetry/activity", valid)).status).toBe(401);
    expect((await send("/api/telemetry/activity", valid, "invalid-token")).status).toBe(401);
    for (const body of [null, [], {}, { ...valid, metric_type: "documents_created" }, { ...valid, value: 0 }, { ...valid, value: 301 }, { ...valid, value: 1.5 }, { ...valid, value: "60" }, { ...valid, module: "bad module" }, { ...valid, module: "a".repeat(65) }, { ...valid, resource_id: {} }, { ...valid, metric_type: "exports_count", value: 11 }]) {
      expect((await send("/api/telemetry/activity", body, account.token)).status).toBe(400);
    }
    expect(record).not.toHaveBeenCalled();
    for (const [metric_type, values] of [["active_seconds", [1, 300]], ["exports_count", [1, 10]]] as const) {
      for (const value of values) expect((await send("/api/telemetry/activity", { ...valid, metric_type, value, subject: "forged", idempotency_key: "forged" }, account.token)).status).toBe(204);
    }
    expect(record).toHaveBeenCalledTimes(4);
    expect(record.mock.calls[0]![0]?.user.id).toBe(account.user.id);
    expect(record.mock.calls[0]![1]).toEqual({ module: "editor", metric_type: "active_seconds", value: 1 });
    expect((await send("/api/telemetry/activity", { ...valid, resource_id: "unrelated-project" }, account.token)).status).toBe(404);
    expect(record).toHaveBeenCalledTimes(4);
  } finally { record.mockRestore(); }
});

test("successful project, save, collaboration, comment, share, checkpoint and compile actions emit the expected metrics", async () => {
  const { send, account } = await fixture();
  const record = spyOn(FastCASTelemetry.prototype, "record").mockImplementation(() => {});
  try {
    const created = await send("/api/projects", { name: "Telemetry paper" }, account.token);
    expect(created.status).toBe(201);
    const project = await created.json() as { id: string; mainDocument: string };
    const path = `/api/projects/${project.id}`;
    const file = await (await send(`${path}/file?path=${encodeURIComponent(project.mainDocument)}`, undefined, account.token, "GET")).json() as { file: { version: number }; content: string };
    expect((await send(`${path}/file?path=${encodeURIComponent(project.mainDocument)}`, { content: `${file.content}\n% telemetry`, baseVersion: file.file.version }, account.token, "PUT")).status).toBe(200);
    const opened = await (await send(`${path}/collaboration?path=${encodeURIComponent(project.mainDocument)}`, undefined, account.token, "GET")).json() as { documentId: string; update: string };
    expect((await send(`${path}/collaboration/persist`, { path: project.mainDocument, documentId: opened.documentId, update: opened.update }, account.token)).status).toBe(200);
    const threadResponse = await send(`${path}/comments`, { scope: "project", body: "Discussion" }, account.token);
    expect(threadResponse.status).toBe(201);
    const thread = await threadResponse.json() as { id: string };
    expect((await send(`${path}/comments/${thread.id}/messages`, { body: "Reply" }, account.token)).status).toBe(201);
    expect((await send(`${path}/shares`, { permission: "read" }, account.token)).status).toBe(201);
    expect((await send(`${path}/checkpoints`, { label: "Milestone" }, account.token)).status).toBe(201);
    expect((await send(`${path}/compile`, {}, account.token)).status).toBe(202);
    expect(record.mock.calls.map(([, event]) => [event.metric_type, event.module])).toEqual([
      ["documents_created", "portal"], ["edits_count", "editor"], ["edits_count", "editor"],
      ["comments_count", "collaboration"], ["comments_count", "collaboration"], ["shares_created", "collaboration"],
      ["checkpoints_created", "collaboration"], ["latex_compiles", "compiler"]
    ]);
    expect(record.mock.calls.every(([actor, event]) => actor?.user.id === account.user.id && event.resource_id === project.id)).toBe(true);
    expect((await send(`${path}/comments`, { scope: "project", body: "" }, account.token)).status).toBe(400);
    expect(record).toHaveBeenCalledTimes(8);
  } finally { record.mockRestore(); }
});
