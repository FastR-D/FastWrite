import { useEffect, useState } from "react";
import type { HarnessProfile } from "@fastwrite/shared";
import { api } from "../../api/client";
import { userFacingError } from "../../lib/notifications";
import { Alert, Button, Field, Select, TextField } from "../ui";
import styles from "./ProjectHarnessProfile.module.css";

type ProfileScope = { scope: "system" } | { scope: "team"; teamId: string };
type WireApi = HarnessProfile["wireApi"];

export function HarnessProfileEditor(props: ProfileScope) {
  const { scope } = props;
  const teamId = props.scope === "team" ? props.teamId : undefined;
  const [profile, setProfile] = useState<HarnessProfile>();
  const [apiKey, setApiKey] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [model, setModel] = useState("");
  const [wireApi, setWireApi] = useState<WireApi>("responses");
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoaded(false);
    setError("");
    void api.harness.profiles(controller.signal).then(profiles => {
      if (controller.signal.aborted) return;
      const current = profiles.find(item => item.scope === scope && !item.revokedAt && (scope === "system" || item.teamId === teamId));
      setProfile(current);
      setApiKey("");
      setBaseUrl(current?.baseUrl ?? "");
      setModel(current?.model ?? "");
      setWireApi(current?.wireApi ?? "responses");
      setLoaded(true);
    }).catch(failure => {
      if (!controller.signal.aborted) setError(userFacingError(failure, "无法加载模型配置"));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [scope, teamId, refreshKey]);

  const save = async () => {
    if (busy || !loaded) return;
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      const updated = await api.harness.saveProfile({
        scope,
        ...(teamId ? { teamId } : {}),
        ...(profile ? { profileId: profile.id } : {}),
        name: profile?.name ?? (scope === "system" ? "系统模型" : "团队模型"),
        provider: profile?.provider ?? "codex",
        baseUrl: baseUrl.trim(),
        model: model.trim(),
        wireApi,
        allowedTools: profile?.allowedTools ?? [],
        maxConcurrentRuns: profile?.maxConcurrentRuns ?? 1,
        ...(profile?.dailyBudgetUsd !== undefined ? { dailyBudgetUsd: profile.dailyBudgetUsd } : {}),
        ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {})
      });
      setProfile(updated);
      setApiKey("");
      setBaseUrl(updated.baseUrl ?? "");
      setModel(updated.model ?? "");
      setSaved(true);
    } catch (failure) {
      setError(userFacingError(failure, "无法保存模型配置"));
    } finally {
      setBusy(false);
    }
  };

  return <form className={styles.form} aria-label="模型配置" onSubmit={event => { event.preventDefault(); void save(); }}>
    {loading ? <p role="status">正在加载模型配置…</p> : null}
    {error ? <Alert tone="error" actions={!loaded ? <Button size="small" onClick={() => setRefreshKey(key => key + 1)}>重试</Button> : null}>{error}</Alert> : null}
    {loaded ? <>
      <div className={styles.fields}>
        <Field label="API 密钥">{({ id }) => <TextField id={id} type="password" autoComplete="new-password" value={apiKey} onChange={value => { setApiKey(value); setSaved(false); }} placeholder={profile?.secretId ? "留空以保留现有密钥" : "填写服务密钥（可选）"} disabled={busy} />}</Field>
        <Field label="服务地址">{({ id }) => <TextField id={id} type="url" value={baseUrl} onChange={value => { setBaseUrl(value); setSaved(false); }} placeholder="https://api.openai.com/v1" disabled={busy} />}</Field>
        <Field label="模型">{({ id }) => <TextField id={id} value={model} onChange={value => { setModel(value); setSaved(false); }} placeholder="使用服务默认模型" disabled={busy} />}</Field>
        <Field label="接口协议"><Select aria-label="接口协议" value={wireApi} onChange={value => { setWireApi(value as WireApi); setSaved(false); }} options={[
          { value: "responses", label: "Responses" }, { value: "chat", label: "Chat Completions" }
        ]} disabled={busy} /></Field>
      </div>
      <div className={styles.actions}>
        {saved ? <Alert tone="success">配置已保存</Alert> : null}
        <Button type="submit" size="small" variant="primary" loading={busy}>保存模型配置</Button>
      </div>
    </> : null}
  </form>;
}
