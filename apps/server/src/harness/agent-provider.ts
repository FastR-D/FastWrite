import type { HarnessClient, Profile } from "@fastrd/harness-client";
import { profileFor } from "@fastrd/harness-client/node";
import { StructuredAgentProvider } from "../agent/provider";
import { ApiError } from "../http";
import { harnessRequestContext, harnessURL, requestHarnessClient } from "./client-context";

export class FastHarnessAgentProvider extends StructuredAgentProvider {
  constructor(private readonly kind: "codex" | "claude") { super(); }

  get profileId(): string {
    return process.env.FASTWRITE_HARNESS_STRUCTURED_PROFILE
      ?? (harnessURL().protocol === "http:" && this.kind === "codex" ? "fastwrite-codex-review" : profileFor(this.kind));
  }

  async profile(client: HarnessClient = requestHarnessClient()): Promise<Profile> {
    const settings = harnessRequestContext.getStore();
    const id = settings?.profileId ?? this.profileId;
    const kind = settings?.profileId && settings.provider ? settings.provider : this.kind;
    const local = settings?.source === "local" || harnessURL().protocol === "http:";
    const profiles = await client.profiles();
    const profile = profiles.find(candidate => candidate.id === id
      && candidate.apps.includes("fastwrite") && candidate.provider === kind
      && (!local || candidate.policy === "review"))
      ?? (settings?.profileId && local ? profiles.find(candidate => candidate.id === this.profileId && candidate.apps.includes("fastwrite") && candidate.provider === this.kind && candidate.policy === "review") : undefined);
    if (!profile) throw new ApiError(503, "harness_profile_unavailable", `FastWrite 无法使用 FastHarness 配置 ${id}`);
    return profile;
  }

  fileGenerationConcurrency(): number { return 1; }

  protected async structuredResponse<T>(
    instructions: string, input: string, name: string, schema: Record<string, unknown>, signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted();
    let client: HarnessClient;
    let profile: Profile;
    try {
      client = requestHarnessClient();
      profile = await this.profile(client);
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError(503, "harness_unavailable", "无法连接 FastHarness，请检查桥接服务和凭据");
    }
    const settings = harnessRequestContext.getStore();
    const sessionOptions = {
      app: "fastwrite" as const,
      projectId: settings?.projectId ?? "fastwrite-structured",
      profileId: profile.id,
      title: name,
      ...(settings?.profileId === profile.id && settings?.reasoningEffort ? { reasoningEffort: settings.reasoningEffort } : {}),
    };
    const session = await client.createSession(sessionOptions);
    signal?.throwIfAborted();
    const run = await client.start(session.id, {
      content: `${instructions}\nDo not use tools or edit files.\n\nSchema (${name}):\n${JSON.stringify(schema)}\n\n${input}`,
    });
    try {
      for await (const event of client.events(run.id, signal ? { signal } : {})) {
        if (event.type === "approval.requested") {
          throw new ApiError(502, "harness_unexpected_approval", "结构化写作任务要求仅返回文本");
        }
      }
      signal?.throwIfAborted();
      const result = await client.run(run.id);
      if (result.status !== "completed") throw new ApiError(502, "harness_run_failed", result.error ?? `FastHarness: ${result.status}`);
      const text = result.output.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
      try {
        const parsed: unknown = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new SyntaxError("Expected a JSON object");
        return parsed as T;
      } catch {
        throw new ApiError(502, "harness_output_invalid", "FastHarness 返回的写作结果不是有效的 JSON 对象");
      }
    } catch (error) {
      await client.cancel(run.id).catch(() => {});
      throw error;
    }
  }
}
