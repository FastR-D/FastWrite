import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";
import { HarnessClient } from "@fastrd/harness-client";
import { applicationClient } from "@fastrd/harness-client/node";
import { ApiError } from "../http";
import type { ProductBridge } from "./product-bridge";

export type HarnessSource = "cloud" | "local";
export type HarnessEffort = "low" | "medium" | "high" | "xhigh";
export type HarnessExecution = { source?: HarnessSource; profileId?: string; reasoningEffort?: HarnessEffort; provider?: "codex" | "claude" };
export const harnessRequestContext = new AsyncLocalStorage<HarnessExecution & {
  projectId?: string;
  token?: () => Promise<string>;
  bridge?: () => { broker: ProductBridge; user: string };
  preferBridge?: boolean;
}>();

const localURL = "http://127.0.0.1:4780/api/harness/v1";
const cloudURL = "https://agenthost.fastrd.io/api/harness/v1";

export function harnessURL(source: HarnessSource | "configured" | undefined = harnessRequestContext.getStore()?.source): URL {
  const configured = new URL(process.env.FASTHARNESS_URL ?? localURL);
  if (configured.username || configured.password || configured.search || configured.hash ||
      configured.protocol !== "https:" && !(configured.protocol === "http:" && configured.hostname === "127.0.0.1")) {
    throw new ApiError(503, "harness_endpoint_invalid", "Use HTTPS or the local FastHarness endpoint at 127.0.0.1");
  }
  if (source === "cloud" && configured.protocol !== "https:") return new URL(cloudURL);
  return configured;
}

export function requestHarnessClient(execution: HarnessExecution = harnessRequestContext.getStore() ?? {}): HarnessClient {
  const context = harnessRequestContext.getStore();
  const url = harnessURL(execution.source ?? "configured");
  if (execution.source === "local" && (url.protocol === "https:" || context?.preferBridge)) {
    const bridge = context?.bridge?.();
    if (!bridge) throw new ApiError(503, "harness_bridge_required", "本机 FastHarness 未连接，请启动本机服务后重试");
    return new HarnessClient({
      url: cloudURL,
      fetch: ((target: string, init?: RequestInit) => {
        const request = new URL(target);
        return bridge.broker.request(bridge.user, request.pathname.slice("/api/harness/v1/".length) + request.search, init);
      }) as typeof fetch,
    });
  }
  if (url.protocol === "https:") {
    if (!context?.token) throw new ApiError(503, "harness_identity_required", "云端 AgentHosts 需要 FastCAS 登录");
    return new HarnessClient({ url: url.href, token: context.token });
  }
  const data = process.env.FASTHARNESS_DATA;
  return applicationClient({
    ...process.env,
    FASTHARNESS_URL: url.href,
    FASTHARNESS_TOKEN_FILE: process.env.FASTHARNESS_TOKEN_FILE ?? (data ? join(data, "client-token") : undefined),
  });
}

export function readHarnessExecution(headers: Headers): HarnessExecution {
  const source = headers.get("X-FastRD-Harness-Source");
  const profileId = headers.get("X-FastRD-Harness-Profile");
  const effort = headers.get("X-FastRD-Harness-Effort");
  const provider = headers.get("X-FastRD-Harness-Provider");
  return {
    ...(source === "cloud" || source === "local" ? { source } : {}),
    ...(profileId && /^[a-zA-Z0-9_-]{1,128}$/.test(profileId) ? { profileId } : {}),
    ...(effort === "low" || effort === "medium" || effort === "high" || effort === "xhigh" ? { reasoningEffort: effort } : {}),
    ...(provider === "codex" || provider === "claude" ? { provider } : {}),
  };
}
