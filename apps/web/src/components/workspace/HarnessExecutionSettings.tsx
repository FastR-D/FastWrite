import { useEffect, useState } from "react";
import { connectLocalHarness, requiresLocalBridge } from "../../lib/local-harness";
import { requestResponse } from "../../api/client";
import { getHarnessPreference, saveHarnessPreference, type HarnessOption, type HarnessProvider, type HarnessSource } from "../../lib/harness-preference";
import { Alert, Button, Field, Select } from "../ui";
import styles from "./ProjectHarnessProfile.module.css";

const effortLabels: Record<string, string> = { low: "低", medium: "中", high: "高", xhigh: "很高" };

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await requestResponse(path, init);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message ?? result.error ?? "Harness 请求失败");
  return result as T;
}

export function HarnessExecutionSettings({ onSaved }: { onSaved?: () => void }) {
  const [source, setSource] = useState(getHarnessPreference().source);
  const [provider, setProvider] = useState<HarnessProvider>(getHarnessPreference().provider ?? "codex");
  const [profileId, setProfileId] = useState(getHarnessPreference().profileId ?? "");
  const [effort, setEffort] = useState(getHarnessPreference().effort ?? "");
  const [profiles, setProfiles] = useState<HarnessOption[]>([]);
  const [connected, setConnected] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const visible = profiles.filter(item => item.provider === provider);
  const selected = visible.find(item => item.id === profileId);
  const needsLocalBridge = source === "local" && requiresLocalBridge();

  useEffect(() => {
    const controller = new AbortController();
    setPending(true); setProfiles([]); setError("");
    const ready = source === "local" ? connectLocalHarness(false, requestResponse) : Promise.resolve();
    void ready.then(() => {
      if (!controller.signal.aborted && source === "local") setConnected(true);
      return json<HarnessOption[]>("/api/harness-options?source=" + source, { signal: controller.signal });
    }).then(list => {
      if (!controller.signal.aborted) setProfiles(list);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "无法读取 Harness 配置");
    }).finally(() => {
      if (!controller.signal.aborted) setPending(false);
    });
    return () => controller.abort();
  }, [source, refresh]);

  useEffect(() => {
    if (!profiles.length) return;
    const matching = profiles.filter(profile => profile.provider === provider);
    const next = matching.find(profile => profile.id === profileId) ?? matching[0] ?? profiles[0];
    if (next) {
      setProvider(next.provider);
      setProfileId(next.id);
      setEffort(value => next.allowedReasoningEfforts?.includes(value) ? value : "");
    }
  }, [profileId, profiles, provider]);

  function openLocalConnection() {
    setConnected(false);
    const attempt = connectLocalHarness(true, requestResponse);
    void attempt.then(() => setRefresh(n => n + 1), failure => {
      setError(failure instanceof Error ? failure.message : "无法连接本机");
    });
  }

  function save() {
    saveHarnessPreference({ source, provider, ...(selected ? { profileId: selected.id } : {}),
      ...(selected?.allowedReasoningEfforts?.includes(effort) ? { effort } : {}) });
    setSaved(true);
    onSaved?.();
  }

  return <div className={styles.form}>
    <div className={styles.fields}>
      <Field label="执行环境"><Select aria-label="执行环境" value={source} options={[
        { value: "cloud", label: "AgentHosts（FastCAS）" }, { value: "local", label: "本机 FastHarness" },
      ]} onChange={value => { setSource(value as HarnessSource); setProfileId(""); setEffort(""); setSaved(false); if (value === "local") openLocalConnection(); }} /></Field>
      {needsLocalBridge ? <div className={styles.form}>
        <p role="status">{connected ? "本机已连接" : pending ? "正在连接本机…" : "本机 FastHarness 尚未连接"}</p>
        {!connected && !pending ? <Button size="small" variant="secondary" onClick={openLocalConnection}>连接本机</Button> : null}
      </div> : null}
      <Field label="Harness"><Select aria-label="Harness 类型" value={provider} options={[
        { value: "codex", label: "Codex" }, { value: "claude", label: "Claude" },
      ]} onChange={value => { setProvider(value as HarnessProvider); setProfileId(""); setEffort(""); setSaved(false); }} /></Field>
      <Field label="模型与配置"><Select aria-label="模型与配置" value={profileId} disabled={pending || !visible.length}
        placeholder="服务默认配置" options={visible.map(item => ({ value: item.id, label: item.model + " · " + item.name }))}
        onChange={value => { setProfileId(value); setEffort(""); setSaved(false); }} /></Field>
      <Field label="思考等级"><Select aria-label="思考等级" value={effort} disabled={!selected?.allowedReasoningEfforts?.length} options={[
        { value: "", label: selected?.reasoningEffort ? "配置默认 · " + (effortLabels[selected.reasoningEffort] ?? selected.reasoningEffort) : "配置默认" },
        ...(selected?.allowedReasoningEfforts ?? []).map(value => ({ value, label: effortLabels[value] ?? value })),
      ]} onChange={value => { setEffort(value); setSaved(false); }} /></Field>
    </div>
    {pending ? <p role="status">正在读取 Harness 配置…</p> : null}
    {error ? <Alert tone="error">{error}</Alert> : null}
    <div className={styles.actions}><Button variant="primary" disabled={pending} onClick={save}>保存 Harness 设置</Button>
      {saved ? <p role="status">已保存，应用于新会话。</p> : null}</div>
  </div>;
}
