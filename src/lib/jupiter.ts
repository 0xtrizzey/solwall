// Jupiter swaps (mainnet only). Every response is untrusted: the quote must match
// what was asked, and the built transaction is checked by assertSwapMatches().

export interface SwapQuote {
  inputMint: string;
  outputMint: string;
  inRaw: bigint;
  outRaw: bigint;
  /** least the user accepts, computed here and never taken from the API */
  minOutRaw: bigint;
  priceImpactPct: number;
  routeLabels: string[];
  raw: unknown;
}

const BASE = "https://lite-api.jup.ag/swap/v1";
export const SLIPPAGE_BPS = 50;

/**
 * Does the consent given at one price impact still cover the current one? The
 * price refreshes while the box is ticked. Half a point is noise, more is a new
 * decision. Zero means no consent was given.
 */
export const impactAccepted = (accepted: number, now: number) => accepted > 0 && now <= accepted + 0.5;

/** Validate a quote response against the request. Exported for tests. */
export function parseQuote(json: any, inputMint: string, outputMint: string, rawAmount: bigint): SwapQuote {
  const int = (v: unknown) => (typeof v === "string" && /^\d{1,20}$/.test(v) ? BigInt(v) : null);
  const inRaw = int(json?.inAmount);
  const outRaw = int(json?.outAmount);
  if (json?.inputMint !== inputMint || json?.outputMint !== outputMint || inRaw !== rawAmount || !outRaw || json?.slippageBps !== SLIPPAGE_BPS) {
    throw new Error("The quote doesn't match your request.");
  }
  const impact = Number(json.priceImpactPct ?? 0);
  return {
    inputMint,
    outputMint,
    inRaw,
    outRaw,
    minOutRaw: (outRaw * BigInt(10_000 - SLIPPAGE_BPS)) / 10_000n,
    priceImpactPct: Number.isFinite(impact) ? Math.abs(impact) * 100 : 100,
    routeLabels: (Array.isArray(json.routePlan) ? json.routePlan : [])
      .map((r: any) => r?.swapInfo?.label)
      .filter((l: unknown): l is string => typeof l === "string")
      .map((l: string) => l.slice(0, 24)),
    raw: json,
  };
}

export async function getQuote(inputMint: string, outputMint: string, rawAmount: bigint): Promise<SwapQuote> {
  const query = new URLSearchParams({ inputMint, outputMint, amount: rawAmount.toString(), slippageBps: String(SLIPPAGE_BPS) });
  const res = await fetch(`${BASE}/quote?${query}`, { referrerPolicy: "no-referrer", credentials: "omit", signal: AbortSignal.timeout(10_000) });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.error || json.errorCode) throw new Error(`Quote failed (${res.status})`);
  return parseQuote(json, inputMint, outputMint, rawAmount);
}

/** Returns a base64-serialized VersionedTransaction. Untrusted until simulated. */
export async function getSwapTransaction(quote: SwapQuote, userPublicKey: string): Promise<string> {
  const res = await fetch(`${BASE}/swap`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    referrerPolicy: "no-referrer",
    credentials: "omit",
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ quoteResponse: quote.raw, userPublicKey, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || typeof json?.swapTransaction !== "string") throw new Error(`Swap build failed (${res.status})`);
  return json.swapTransaction;
}
