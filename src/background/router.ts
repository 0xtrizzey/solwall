// Trust boundary: decides who may ask for what, before any handler runs.

import type { BgRequest, BgResponse } from "../lib/types";

export interface Sender {
  id?: string;
  origin?: string;
  url?: string;
  frameId?: number;
  documentId?: string;
  tab?: { id?: number };
}

export type Route =
  | { ok: false; error: string }
  | { ok: true; msg: BgRequest; ctx: { origin: string; trusted: boolean; peer?: { tabId: number; documentId: string } } };

/** Pages the wallet serves: https, plus plain http on this machine for developers. */
export function isPageOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    if (u.origin !== origin) return false;
    return u.protocol === "https:" || (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1"));
  } catch {
    return false;
  }
}

/**
 * Allowlist, not denylist: a web page can reach exactly one message type. A new
 * privileged message is therefore protected without anyone remembering to list it.
 */
export function route(msg: unknown, sender: Sender, self: { id: string; origin: string }): Route {
  if (sender.id !== self.id) return { ok: false, error: "unauthorized" };
  if (typeof msg !== "object" || msg === null || typeof (msg as { type?: unknown }).type !== "string") {
    return { ok: false, error: "bad message" };
  }
  const origin = sender.origin ?? originOf(sender.url);
  if (!origin) return { ok: false, error: "unauthorized" };
  const isDapp = (msg as { type: string }).type === "dapp";

  if (origin === self.origin) {
    if (isDapp) return { ok: false, error: "bad channel" };
    return { ok: true, msg: msg as BgRequest, ctx: { origin, trusted: true } };
  }
  if (!isDapp || !isPageOrigin(origin) || sender.tab?.id == null || sender.frameId !== 0) {
    return { ok: false, error: "unauthorized" };
  }
  const { method, params } = msg as { method?: unknown; params?: unknown };
  if (typeof method !== "string") return { ok: false, error: "bad message" };
  return {
    ok: true,
    msg: { type: "dapp", method, params: typeof params === "object" && params !== null ? params : {} } as BgRequest,
    ctx: {
      origin,
      trusted: false,
      peer: sender.documentId ? { tabId: sender.tab.id, documentId: sender.documentId } : undefined,
    },
  };
}

function originOf(url?: string): string | undefined {
  try {
    return url ? new URL(url).origin : undefined;
  } catch {
    return undefined;
  }
}

export const refuse = (error: string): BgResponse => ({ ok: false, error });
