import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";
import { HarnessClient } from "@fastrd/harness-client";
import { applicationClient } from "@fastrd/harness-client/node";
import { ApiError } from "../http";

export const harnessRequestContext = new AsyncLocalStorage<{ projectId?: string; token?: () => Promise<string> }>();

export function harnessURL(): URL {
  const url = new URL(process.env.FASTHARNESS_URL ?? "http://127.0.0.1:4780/api/harness/v1");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1")) {
    throw new ApiError(503, "harness_endpoint_invalid", "Use HTTPS or the local FastHarness endpoint at 127.0.0.1");
  }
  return url;
}

export function requestHarnessClient(): HarnessClient {
  const url = harnessURL();
  if (url.protocol === "https:") {
    const token = harnessRequestContext.getStore()?.token;
    if (!token) throw new ApiError(503, "harness_identity_required", "Cloud Harness requires an authenticated FastCAS request");
    return new HarnessClient({ url: url.href, token });
  }
  const data = process.env.FASTHARNESS_DATA;
  return applicationClient({
    ...process.env,
    FASTHARNESS_URL: url.href,
    FASTHARNESS_TOKEN_FILE: process.env.FASTHARNESS_TOKEN_FILE ?? (data ? join(data, "client-token") : undefined),
  });
}
