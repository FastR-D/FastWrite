import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApplication } from "../app";

test.skipIf(!process.env.LIVE_FASTHARNESS_TOKEN_FILE)("FastWrite uses local structured writing and workspace MCP", async () => {
  const data = await mkdtemp(join(tmpdir(), "fastwrite-harness-live-"));
  const tokenFile = process.env.FASTHARNESS_TOKEN_FILE;
  process.env.FASTHARNESS_TOKEN_FILE = process.env.LIVE_FASTHARNESS_TOKEN_FILE;
  try {
    const app = await createApplication(data, { agentTransport: "harness", features: { serverAuth: false } });
    const request = async <T>(path: string, status: number, body?: object): Promise<T> => {
      const response = await app(new Request(`http://127.0.0.1${path}`, body ? {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      } : {}));
      const text = await response.text();
      if (response.status !== status) throw new Error(`${path} returned ${response.status}: ${text}`);
      return JSON.parse(text) as T;
    };
    expect(await request("/api/harness-settings", 200)).toMatchObject({ source: "harness", transport: "harness", configured: true });
    const { id } = await request<{ id: string }>("/api/projects", 201, { name: "Bridge writing", initializeFromTemplate: false });
    const proposed = await request<{ plan: { steps: string[] } }>(`/api/projects/${id}/agent-tasks`, 201, {
      objective: "Plan one paragraph explaining a synthetic comparison of two arithmetic methods. Include a validation step. Do not invent results.",
      scope: { type: "project" },
    });
    expect(proposed.plan.steps.length).toBeGreaterThan(0);

    const cwd = join(data, "projects", id, "workspace");
    const { sessionId } = await request<{ sessionId: string }>("/api/harnesses/codex/sessions", 201, { cwd });
    const { events } = await request<{ events: { type: string; text?: string }[] }>(`/api/harnesses/codex/sessions/${sessionId}/messages`, 200, {
      cwd,
      content: "Call the fastwrite_catalog search_publications MCP tool using DOI 10.1109/CVPR.2016.90. From the actual result respond with the DOI and title.",
    });
    expect(events.some(event => event.type === "run.completed")).toBe(true);
    expect(events.map(event => event.text).join("").toLowerCase()).toContain("10.1109/cvpr.2016.90");
    expect(events.map(event => event.text).join("")).toContain("Deep Residual Learning for Image Recognition");
  } finally {
    if (tokenFile === undefined) delete process.env.FASTHARNESS_TOKEN_FILE;
    else process.env.FASTHARNESS_TOKEN_FILE = tokenFile;
    await rm(data, { recursive: true, force: true });
  }
}, 180_000);
