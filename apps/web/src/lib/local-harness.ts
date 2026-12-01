const origins = new Set(["https://ppt.fastrd.io", "https://figure.fastrd.io", "https://write.fastrd.io"]);
const relay = "http://127.0.0.1:4780/api/local-bridge";
type Connection = { connected: boolean; bindingId?: string };
type Fetcher = (path: string, init?: RequestInit) => Promise<Response>;

let pending: Promise<void> | undefined;
let verifiedUntil = 0;

export function requiresLocalBridge(): boolean {
  return origins.has(location.origin);
}

export function connectLocalHarness(interactive = false, productFetch: Fetcher = fetch): Promise<void> {
  if (!requiresLocalBridge() || Date.now() < verifiedUntil) return Promise.resolve();
  if (pending) return pending;
  pending = connect(interactive, productFetch).then(() => {
    verifiedUntil = Date.now() + 10_000;
  }).finally(() => { pending = undefined; });
  return pending;
}

async function connect(interactive: boolean, productFetch: Fetcher) {
  if (!interactive) {
    let permission: PermissionState | undefined;
    try {
      permission = (await navigator.permissions.query({ name: "loopback-network" as PermissionName })).state;
    } catch { /* Older browsers can connect without this permission API. */ }
    if (permission && permission !== "granted") throw new Error("请在 Harness 设置中连接本机，并允许浏览器访问本机。");
  }
  const localRequest = async (init?: RequestInit) => {
    try {
      const options: RequestInit & { targetAddressSpace: "loopback" } = {
        ...init, targetAddressSpace: "loopback", credentials: "omit", cache: "no-store", signal: AbortSignal.timeout(15_000),
      };
      const response = await fetch(relay, options);
      if (response.ok) return await response.json() as Connection;
    } catch { /* Preserve a single actionable offline message. */ }
    throw new Error("无法连接本机 FastHarness。请确认托盘服务已启动，并允许浏览器访问本机。");
  };
  const local = await localRequest();
  const status = async () => {
    const response = await productFetch("/api/harness-connection");
    if (!response.ok) throw new Error("请先登录产品，再连接本机 FastHarness。");
    return await response.json() as Connection;
  };
  const current = await status();
  let bindingId = local.bindingId;
  if (bindingId && current.bindingId === bindingId) {
    if (current.connected) return;
  } else {
    const challenge = await productFetch("/api/harness-connection", { method: "POST" });
    if (!challenge.ok) throw new Error("无法连接产品账户，请重新登录后重试。");
    const { code } = await challenge.json() as { code: string };
    const bound = await localRequest({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) });
    bindingId = bound.bindingId;
    if (!bindingId) throw new Error("本机 FastHarness 未返回连接状态。请重试。");
  }
  for (let attempt = 0; attempt < 10; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 200));
    const next = await status();
    if (next.connected && next.bindingId === bindingId) return;
  }
  throw new Error("本机 FastHarness 尚未上线。请稍后重试。");
}
