import { webcrypto } from "node:crypto";
(globalThis as any).crypto ??= webcrypto;

// web3.js keeps the `fetch` it finds while loading, so tests swap this one. It
// refuses by default: no test may reach a real server.
export const net = {
  reply: async (): Promise<Response> => {
    throw new TypeError("Failed to fetch");
  },
};
globalThis.fetch = (() => net.reply()) as typeof fetch;

export function suite(name: string) {
  let failed = 0;
  return {
    check(cond: unknown, label: string) {
      if (!cond) failed++;
      console.log(`${cond ? "OK  " : "FAIL"} ${label}`);
    },
    done() {
      console.log(failed ? `\n*** ${name}: ${failed} FAILED ***` : `\n${name}: all passed`);
      process.exit(failed ? 1 : 0);
    },
  };
}

function area() {
  const data: Record<string, any> = {};
  return {
    data,
    async get(key?: string) {
      return key == null ? structuredClone(data) : key in data ? { [key]: structuredClone(data[key]) } : {};
    },
    async set(items: Record<string, unknown>) {
      Object.assign(data, structuredClone(items));
    },
    async remove(key: string) {
      delete data[key];
    },
    async clear() {
      for (const k of Object.keys(data)) delete data[k];
    },
  };
}

/** Just enough of chrome.* for the background handlers, with everything recorded. */
export function mockChrome() {
  const local = area();
  const session = area();
  const windows: { id: number; url: string }[] = [];
  const events: { tabId: number; msg: any; opts: any }[] = [];
  (globalThis as any).chrome = {
    storage: { local, session },
    runtime: { id: "self", getURL: (p: string) => `chrome-extension://self/${p}` },
    alarms: { create() {}, clear() {} },
    windows: {
      async create({ url }: { url: string }) {
        const w = { id: windows.length + 1, url };
        windows.push(w);
        return w;
      },
      async update() {},
    },
    tabs: {
      async sendMessage(tabId: number, msg: any, opts: any) {
        events.push({ tabId, msg, opts });
      },
    },
  };
  return { local: local.data, session: session.data, windows, events };
}

export const PASSWORD = "Tr4il-Mango-Kettle-92";
export const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
