import { applyD1Migrations, env, SELF } from "cloudflare:test";

export interface TestProfile {
  id: string;
  name: string;
  avatarColor: string;
  wins: number;
  losses: number;
  streakCount: number;
  lastGamePlayedAt: number | null;
  streakDays: string;
  createdAt: number;
  lastActiveAt: number;
}

export async function setupTestDb(): Promise<void> {
  const migrations = (env as unknown as { TEST_MIGRATIONS: D1Migration[] })
    .TEST_MIGRATIONS;
  await applyD1Migrations(env.DB, migrations);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM friendships"),
    env.DB.prepare("DELETE FROM matches"),
    env.DB.prepare("DELETE FROM profiles"),
  ]);
}

export async function apiFetch(
  path: string,
  init?: RequestInit
): Promise<Response> {
  return SELF.fetch(`https://example.com${path}`, init);
}

export function authHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
}

export async function createTestProfile(
  name: string,
  avatarColor = "green"
): Promise<{ profile: TestProfile; token: string }> {
  const res = await apiFetch("/api/profiles", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, avatarColor }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Failed to create test profile (${res.status}): ${text}`);
  }
  return (await res.json()) as { profile: TestProfile; token: string };
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class TestWsClient<TServer extends { type: string } = { type: string }> {
  readonly ws: WebSocket;
  private readonly queue: TServer[] = [];
  private readonly waiters: Array<{
    predicate: (msg: TServer) => boolean;
    resolve: (msg: TServer) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private closedInfo: { code: number; reason: string } | null = null;
  private closeWaiters: Array<(info: { code: number; reason: string }) => void> =
    [];

  constructor(ws: WebSocket) {
    this.ws = ws;
    this.ws.accept();
    this.ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      const parsed = JSON.parse(event.data) as TServer;
      const idx = this.waiters.findIndex((w) => w.predicate(parsed));
      if (idx !== -1) {
        const waiter = this.waiters.splice(idx, 1)[0];
        clearTimeout(waiter.timer);
        waiter.resolve(parsed);
      } else {
        this.queue.push(parsed);
      }
    });
    this.ws.addEventListener("close", (event) => {
      this.closedInfo = { code: event.code, reason: event.reason };
      const pending = this.closeWaiters.splice(0);
      for (const resolve of pending) {
        resolve(this.closedInfo);
      }
    });
  }

  send(msg: unknown): void {
    this.ws.send(JSON.stringify(msg));
  }

  close(code = 1000, reason = "test done"): void {
    try {
      this.ws.close(code, reason);
    } catch {
      // ignore if already closed
    }
  }

  drain(): TServer[] {
    return this.queue.splice(0);
  }

  waitForMessage(
    predicate: (msg: TServer) => boolean,
    timeoutMs = 5000
  ): Promise<TServer> {
    const existingIdx = this.queue.findIndex(predicate);
    if (existingIdx !== -1) {
      return Promise.resolve(this.queue.splice(existingIdx, 1)[0]);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === resolve);
        if (idx !== -1) this.waiters.splice(idx, 1);
        reject(
          new Error(
            `Timed out after ${timeoutMs}ms waiting for WS message. Buffered: ${JSON.stringify(
              this.queue
            )}`
          )
        );
      }, timeoutMs);
      this.waiters.push({ predicate, resolve, reject, timer });
    });
  }

  waitForType<K extends TServer["type"]>(
    type: K,
    timeoutMs = 5000
  ): Promise<Extract<TServer, { type: K }>> {
    return this.waitForMessage(
      (msg): msg is Extract<TServer, { type: K }> => msg.type === type,
      timeoutMs
    ) as Promise<Extract<TServer, { type: K }>>;
  }

  waitForClose(
    timeoutMs = 5000
  ): Promise<{ code: number; reason: string }> {
    if (this.closedInfo) {
      return Promise.resolve(this.closedInfo);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.closeWaiters.indexOf(resolve);
        if (idx !== -1) this.closeWaiters.splice(idx, 1);
        reject(new Error(`Timed out after ${timeoutMs}ms waiting for WS close`));
      }, timeoutMs);
      this.closeWaiters.push((info) => {
        clearTimeout(timer);
        resolve(info);
      });
    });
  }
}

export async function connectWs<
  TServer extends { type: string } = { type: string },
>(path: string, token?: string): Promise<TestWsClient<TServer>> {
  const separator = path.includes("?") ? "&" : "?";
  const url =
    token !== undefined
      ? `https://example.com${path}${separator}token=${encodeURIComponent(token)}`
      : `https://example.com${path}`;
  const res = await SELF.fetch(url, {
    headers: { Upgrade: "websocket" },
  });
  if (res.status !== 101 || !res.webSocket) {
    throw new Error(`WebSocket upgrade failed with status ${res.status}`);
  }
  return new TestWsClient<TServer>(res.webSocket);
}
