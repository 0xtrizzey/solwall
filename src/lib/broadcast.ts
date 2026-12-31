import bs58 from "bs58";
import { b64FromBytes } from "./format";

/**
 * Send a signed transaction and return its signature.
 *
 * Throws only if the server clearly refused it. If the answer got lost, the
 * transaction may be on its way, so the caller gets the signature (known before
 * sending) and looks it up. Calling that a failure would make people send the
 * same money twice.
 *
 * A plain request instead of the library's: that one drops the server's words,
 * and with them the reason why a transaction was refused.
 */
export async function broadcast(url: string, signed: Uint8Array): Promise<string> {
  const signature = bs58.encode(signed.slice(1, 65)); // the first one names the transaction
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "sendTransaction",
    params: [b64FromBytes(signed), { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3 }],
  });
  for (let wait = 500; ; wait *= 2) {
    let status: number;
    let answer: { error?: { message?: unknown; data?: { logs?: unknown } } } | null;
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      status = res.status;
      answer = await res.json().catch(() => null);
    } catch {
      return signature;
    }
    if (status === 429 && wait <= 2000) {
      await new Promise((r) => setTimeout(r, wait));
      continue;
    }
    // A gateway may answer with an error of its own after passing the transaction on.
    if (status >= 500 || status === 408) return signature;
    const error = answer?.error;
    if (error) {
      const logs = Array.isArray(error.data?.logs) ? error.data.logs.slice(-3) : [];
      throw new Error([status, error.message, ...logs].join(" "));
    }
    if (status >= 400) throw new Error(`${status} refused`);
    return signature;
  }
}
