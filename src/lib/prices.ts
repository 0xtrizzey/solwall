// USD prices — Jupiter lite API first (per-mint), CoinGecko fallback for SOL.
// Both are best-effort: on failure the UI degrades to amounts without USD.

import { KNOWN_TOKENS, WSOL_MINT } from "./tokens";

export interface Price {
  usd: number;
  /** change over 24 hours in percent, null if the source doesn't say */
  change: number | null;
}

const cache = new Map<string, Price & { at: number }>();
const TTL = 60_000;

// Always the same list, in the same order, for every user. Asking only for the
// tokens someone holds would hand the price service their portfolio next to their
// IP address. Unknown tokens get no price, which also keeps scam tokens with a
// made-up price out of the total.
const PRICED = Object.keys(KNOWN_TOKENS).sort();
const PRIVATE_FETCH = { referrerPolicy: "no-referrer", credentials: "omit" } as const;

async function jupPrices(): Promise<Record<string, Price>> {
  const mints = PRICED;
  const url = `https://lite-api.jup.ag/price/v3?ids=${mints.join(",")}`;
  const res = await fetch(url, PRIVATE_FETCH);
  if (!res.ok) throw new Error(`price api ${res.status}`);
  const json = await res.json();
  const out: Record<string, Price> = {};
  // v3 shape: { <mint>: { usdPrice, priceChange24h } } ; v2 shape: { data: { <mint>: { price } } }
  const body = json?.data ?? json;
  for (const mint of mints) {
    const entry = body?.[mint];
    const p = Number(entry?.usdPrice ?? entry?.price);
    const c = entry?.priceChange24h;
    if (isFinite(p) && p > 0 && p < 1_000_000) out[mint] = { usd: p, change: typeof c === "number" && c > -100 && c < 10_000 ? c : null };
  }
  return out;
}

async function coingeckoSol(): Promise<number | null> {
  try {
    const res = await fetch("https://api.coingecko.com/api/v3/simple/price?ids=solana&vs_currencies=usd", PRIVATE_FETCH);
    if (!res.ok) return null;
    const json = await res.json();
    const p = Number(json?.solana?.usd);
    return isFinite(p) && p > 0 && p < 1_000_000 ? p : null;
  } catch {
    return null;
  }
}

/** Returns a mint -> price map. Use WSOL_MINT for native SOL. */
export async function fetchPrices(mints: string[]): Promise<Record<string, Price>> {
  const now = Date.now();
  const need = mints.filter((m) => {
    if (!KNOWN_TOKENS[m]) return false;
    const c = cache.get(m);
    return !c || now - c.at > TTL;
  });

  if (need.length > 0) {
    try {
      const fresh = await jupPrices();
      for (const [m, p] of Object.entries(fresh)) cache.set(m, { ...p, at: now });
    } catch {
      // fall through to coingecko for SOL only
    }
    if (need.includes(WSOL_MINT) && !cache.has(WSOL_MINT)) {
      const p = await coingeckoSol();
      if (p) cache.set(WSOL_MINT, { usd: p, change: null, at: now });
    }
  }

  const out: Record<string, Price> = {};
  for (const m of mints) {
    const c = cache.get(m);
    if (c) out[m] = c;
  }
  return out;
}

// ---- fiat FX (USD -> selected currency) ----

export const FIAT_CURRENCIES = ["USD", "EUR", "GBP", "JPY", "CHF", "CAD", "AUD", "CNY", "INR", "BRL", "KRW", "SGD"];

const fx: { at: number; rates: Record<string, number> } = { at: 0, rates: { USD: 1 } };

/** USD -> `fiat` multiplier, or null if unknown (never pretend 1 USD = 1 JPY). */
export async function fetchFiatRate(fiat: string): Promise<number | null> {
  const f = (fiat || "USD").toUpperCase();
  if (f === "USD") return 1;
  if (Date.now() - fx.at < 3_600_000 && fx.rates[f]) return fx.rates[f];
  try {
    const res = await fetch("https://open.er-api.com/v6/latest/USD", PRIVATE_FETCH);
    const json = await res.json();
    if (json?.rates && typeof json.rates === "object") {
      const safeRates: Record<string, number> = {};
      for (const [k, v] of Object.entries(json.rates)) {
        const num = Number(v);
        if (isFinite(num) && num > 0 && num < 100_000) safeRates[k] = num;
      }
      fx.rates = safeRates;
      fx.at = Date.now();
    }
  } catch {
    // keep last-known rates
  }
  const r = fx.rates[f];
  return isFinite(r) && r > 0 ? r : null;
}
