import { expect, test } from "bun:test";
import { ProductBridge } from "./product-bridge";

test("local product pairing accepts a code once, isolates accounts, and revokes queued access", async () => {
  const bridge = new ProductBridge();
  const request = (action: string, body: unknown, bearer?: string) => bridge.serve(new Request("https://write.fastrd.io/api/harness-bridge/" + action, {
    method: "POST", body: JSON.stringify(body), ...(bearer ? { headers: { authorization: "Bearer " + bearer } } : {}),
  }), action);
  const { code } = await bridge.pairing("owner", "POST").json() as { code: string };
  const { token, account } = await (await request("connect", { code })).json() as { token: string; account: string };
  expect(account).toBe("owner");
  await expect(request("connect", { code })).rejects.toMatchObject({ status: 403 });
  const poll = request("poll", {}, token);
  await expect(bridge.request("someone-else", "profiles")).rejects.toMatchObject({ status: 503 });
  const operation = bridge.request("owner", "profiles");
  const { id, method, path } = await (await poll).json() as { id: string; method: string; path: string };
  expect({ method, path }).toEqual({ method: "GET", path: "profiles" });
  expect((await request("reply", { id, status: 200, body: [{ id: "codex-test" }] }, token)).status).toBe(204);
  expect(await (await operation).json()).toEqual([{ id: "codex-test" }]);
  expect((await request("disconnect", {}, token)).status).toBe(204);
  await expect(request("poll", {}, token)).rejects.toMatchObject({ status: 401 });
});
