import { createHash, randomBytes } from "node:crypto";
import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { ApiError, json } from "../http";

type Task = { id: string; method: string; path: string; body?: unknown };
type Reply = { status: number; body: unknown };
type Device = {
  user: string;
  id: string;
  seen: number;
  queue: Task[];
  polls: Set<() => void>;
  requests: Map<string, (reply?: Reply) => void>;
};

const credential = () => randomBytes(32).toString("hex");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const validToken = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

export class ProductBridge {
  private codes = new Map<string, { user: string; expires: number }>();
  private devices = new Map<string, Device>();
  private users = new Map<string, Device>();

  constructor(private readonly stateFile?: string) {
    if (!stateFile) return;
    try {
      const entries: unknown = JSON.parse(readFileSync(stateFile, "utf8"));
      if (!Array.isArray(entries)) throw new Error("Invalid product bridge state");
      for (const entry of entries) {
        if (!Array.isArray(entry) || !validToken(entry[0]) || typeof entry[1] !== "string") throw new Error("Invalid product bridge state");
        const device = this.device(entry[1], entry[0]);
        this.devices.set(entry[0], device);
        this.users.set(entry[1], device);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }

  private device(user: string, id: string): Device {
    return { user, id, seen: 0, queue: [], polls: new Set(), requests: new Map() };
  }

  private persist(user: string, tokenHash?: string) {
    if (!this.stateFile) return;
    const entries = [...this.devices].filter(([, device]) => device.user !== user).map(([id, device]) => [id, device.user]);
    if (tokenHash) entries.push([tokenHash, user]);
    const temporary = this.stateFile + "." + randomBytes(8).toString("hex");
    writeFileSync(temporary, JSON.stringify(entries), { mode: 0o600, flag: "wx" });
    try { renameSync(temporary, this.stateFile); }
    catch (error) { unlinkSync(temporary); throw error; }
  }

  pairing(user: string, method: string) {
    if (method === "GET") {
      const device = this.users.get(user);
      return json({ paired: !!device, connected: !!device && Date.now() - device.seen < 30_000, bindingId: device?.id });
    }
    if (method === "POST") {
      for (const [id, row] of this.codes) if (row.user === user || row.expires < Date.now()) this.codes.delete(id);
      const code = credential();
      this.codes.set(hash(code), { user, expires: Date.now() + 300_000 });
      return json({ code }, 201);
    }
    if (method === "DELETE") {
      this.persist(user);
      this.revoke(user);
      for (const [id, row] of this.codes) if (row.user === user) this.codes.delete(id);
      return json({ paired: false, connected: false });
    }
    throw new ApiError(405, "bridge_method", "无效连接操作");
  }

  private revoke(user: string) {
    const device = this.users.get(user);
    if (!device) return;
    this.users.delete(user);
    for (const [id, row] of this.devices) if (device === row) this.devices.delete(id);
    for (const done of device.requests.values()) done();
    for (const poll of device.polls) poll();
  }

  async serve(request: Request, command: string): Promise<Response> {
    if (request.method !== "POST") throw new ApiError(405, "bridge_method", "无效桥接操作");
    if (command === "connect") {
      const input = await this.read(request, 1024);
      if (!validToken(input.code)) throw new ApiError(400, "bridge_code", "连接授权无效");
      const codeHash = hash(input.code);
      const row = this.codes.get(codeHash);
      this.codes.delete(codeHash);
      if (!row || row.expires <= Date.now()) throw new ApiError(403, "bridge_code", "连接授权无效或已过期");
      const token = credential();
      const tokenHash = hash(token);
      this.persist(row.user, tokenHash);
      this.revoke(row.user);
      const device = this.device(row.user, tokenHash);
      this.devices.set(tokenHash, device);
      this.users.set(row.user, device);
      return json({ token, account: row.user });
    }
    const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
    const device = validToken(token) && this.devices.get(hash(token));
    if (!device) throw new ApiError(401, "bridge_revoked", "本机连接已失效");
    if (command === "disconnect") {
      if (this.users.get(device.user) === device) {
        this.persist(device.user);
        this.revoke(device.user);
      }
      return new Response(null, { status: 204 });
    }
    if (command === "poll") {
      device.seen = Date.now();
      if (!device.queue.length) await new Promise<void>(resolve => {
        const finish = () => { clearTimeout(timer); device.polls.delete(finish); request.signal.removeEventListener("abort", finish); resolve(); };
        const timer = setTimeout(finish, 10_000);
        device.polls.add(finish);
        request.signal.addEventListener("abort", finish, { once: true });
      });
      if (this.users.get(device.user) !== device) throw new ApiError(401, "bridge_revoked", "本机连接已失效");
      const task = device.queue.shift();
      return task ? json(task) : new Response(null, { status: 204 });
    }
    if (command === "reply") {
      const input = await this.read(request, 24 * 1024 * 1024);
      if (!validToken(input.id) || typeof input.status !== "number" || !Number.isInteger(input.status) || input.status < 200 || input.status > 599 || !("body" in input)) {
        throw new ApiError(400, "bridge_reply", "本机响应无效");
      }
      device.requests.get(input.id)?.({ status: input.status, body: input.body });
      return new Response(null, { status: 204 });
    }
    throw new ApiError(404, "bridge_route", "桥接操作不存在");
  }

  async request(user: string, path: string, init?: RequestInit): Promise<Response> {
    const device = this.users.get(user);
    if (!device || Date.now() - device.seen >= 30_000) throw new ApiError(503, "bridge_offline", "本机 FastHarness 未连接，请启动本机服务后重试");
    if (device.requests.size >= 16) throw new ApiError(429, "bridge_busy", "本机 FastHarness 正忙");
    const signal = init?.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(27_000)]) : AbortSignal.timeout(27_000);
    signal.throwIfAborted();
    const task: Task = { id: credential(), method: init?.method ?? "GET", path };
    if (typeof init?.body === "string") task.body = JSON.parse(init.body);
    const reply = await new Promise<Reply | undefined>(resolve => {
      const done = (result?: Reply) => {
        signal.removeEventListener("abort", abort);
        device.requests.delete(task.id);
        device.queue = device.queue.filter(queued => queued.id !== task.id);
        resolve(result);
      };
      const abort = () => done();
      signal.addEventListener("abort", abort, { once: true });
      device.requests.set(task.id, done);
      device.queue.push(task);
      device.polls.values().next().value?.();
    });
    if (!reply) throw new ApiError(503, "bridge_timeout", "本机 FastHarness 请求已中断");
    return reply.status === 204 || reply.status === 205 || reply.status === 304 ? new Response(null, { status: reply.status }) : json(reply.body, reply.status);
  }

  private async read(request: Request, limit: number): Promise<Record<string, unknown>> {
    const reader = request.body?.getReader();
    if (!reader) throw new ApiError(400, "bridge_body", "请求数据无效");
    const chunks = [];
    let bytes = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > limit) { await reader.cancel(); throw new ApiError(413, "bridge_body", "请求数据过大"); }
      chunks.push(value);
    }
    try {
      const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
    } catch { /* handled below */ }
    throw new ApiError(400, "bridge_body", "请求数据无效");
  }
}
