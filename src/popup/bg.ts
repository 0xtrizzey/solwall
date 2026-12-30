// Typed request helper: popup -> background service worker.

import type { BgRequest, BgResponse } from "../lib/types";

/** The background went away before it answered, so nobody knows what it did. */
export class NoAnswer extends Error {}

export async function bg<T = unknown>(msg: BgRequest): Promise<T> {
  const res = (await chrome.runtime.sendMessage(msg).catch(() => undefined)) as BgResponse<T> | undefined;
  if (!res) throw new NoAnswer("The wallet didn't answer. Try again.");
  if (!res.ok) throw new Error(res.error);
  return res.data;
}
