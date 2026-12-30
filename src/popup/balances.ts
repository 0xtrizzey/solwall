// Portfolio data for the active account, cached for 30 s so switching tabs is
// instant. Balances stay exact (bigint); floats are used for display only.

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPrices, type Price } from "../lib/prices";
import { friendlyRpcError } from "../lib/errors";
import { fetchSolBalance, fetchTokenHoldings, isMainnet, makeConnection, type TokenHolding } from "../lib/rpc";
import { KNOWN_TOKENS, WSOL_MINT } from "../lib/tokens";
import type { NetworkId } from "../lib/types";

export interface Asset {
  /** "sol", or the token account address: one mint can have several accounts */
  id: string;
  isNative: boolean;
  mint: string;
  symbol: string;
  name: string;
  raw: bigint;
  decimals: number;
  amount: number;
  usd: number | null;
  price?: Price;
  holding?: TokenHolding;
}

export interface Portfolio {
  status: "loading" | "ready" | "error";
  assets: Asset[];
  nfts: TokenHolding[];
  totalUsd: number | null;
  /** what the total gained or lost in 24 hours, null unless known for every priced asset */
  dayUsd: number | null;
  mainnet: boolean;
  /** how much of the token list the server returned; anything but "all" is shown */
  tokens: "all" | "common" | "missing";
  error?: string;
}

const EMPTY: Portfolio = { status: "loading", assets: [], nfts: [], totalUsd: null, dayUsd: null, mainnet: true, tokens: "all" };
const TTL = 30_000;
const cache = new Map<string, { at: number; data: Portfolio }>();

function timeBox<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

async function loadPortfolio(pubkey: string, network: NetworkId, customRpcUrl: string): Promise<Portfolio> {
  const conn = makeConnection(network, customRpcUrl);
  const [lamports, tokenList, mainnet] = await Promise.all([
    timeBox(fetchSolBalance(conn, pubkey), 9000),
    timeBox(fetchTokenHoldings(conn, pubkey), 9000),
    timeBox(isMainnet(network, customRpcUrl), 9000),
  ]);
  if (lamports === null) throw new Error("timed out");
  const holdings = tokenList?.holdings ?? [];
  const tokens = holdings.filter((h) => !h.isNft);
  const prices =
    mainnet ? ((await timeBox(fetchPrices([WSOL_MINT, ...tokens.map((h) => h.mint)]), 6000)) ?? {}) : {};
  const value = (mint: string, amount: number) => (prices[mint] ? amount * prices[mint].usd : null);

  const assets: Asset[] = [
    {
      id: "sol",
      isNative: true,
      mint: WSOL_MINT,
      symbol: "SOL",
      name: "Solana",
      raw: BigInt(lamports),
      decimals: 9,
      amount: lamports / 1e9,
      usd: value(WSOL_MINT, lamports / 1e9),
      price: prices[WSOL_MINT],
    },
    ...tokens
      .map((h) => ({
        id: h.ata,
        isNative: false,
        mint: h.mint,
        symbol: h.symbol,
        name: h.name,
        raw: BigInt(h.rawAmount),
        decimals: h.decimals,
        amount: h.amount,
        usd: value(h.mint, h.amount),
        price: prices[h.mint],
        holding: h,
      }))
      // Known tokens by value, then strangers: an unknown token never tops the list.
      .sort((a, b) => Number(!!KNOWN_TOKENS[b.mint]) - Number(!!KNOWN_TOKENS[a.mint]) || (b.usd ?? 0) - (a.usd ?? 0)),
  ];
  const priced = assets.filter((a) => a.usd != null);
  const moved = priced.filter((a) => a.usd! > 0);
  return {
    status: "ready",
    assets,
    nfts: holdings.filter((h) => h.isNft),
    totalUsd: priced.length ? priced.reduce((s, a) => s + a.usd!, 0) : null,
    dayUsd: moved.length && moved.every((a) => a.price!.change != null) ? moved.reduce((s, a) => s + a.usd! - a.usd! / (1 + a.price!.change! / 100), 0) : null,
    mainnet: !!mainnet,
    tokens: tokenList === null ? "missing" : tokenList.complete ? "all" : "common",
  };
}

export function usePortfolio(pubkey: string, network: NetworkId, customRpcUrl: string, refreshMs?: number) {
  const key = `${pubkey}|${network}|${customRpcUrl}`;
  const [state, setState] = useState<{ key: string; data: Portfolio }>(() => ({ key, data: cache.get(key)?.data ?? EMPTY }));
  const current = useRef(key);
  current.current = key;

  const load = useCallback(
    async (force = false) => {
      const hit = cache.get(key);
      if (hit) setState({ key, data: hit.data });
      if (hit && !force && Date.now() - hit.at < TTL) return;
      let data: Portfolio;
      try {
        data = await loadPortfolio(pubkey, network, customRpcUrl);
        cache.set(key, { at: Date.now(), data });
      } catch (e) {
        // Keep showing the last known balances if a refresh fails.
        data = cache.get(key)?.data ?? { ...EMPTY, status: "error", error: friendlyRpcError(e) };
      }
      if (current.current === key) setState({ key, data });
    },
    [key, pubkey, network, customRpcUrl],
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!refreshMs) return;
    const refresh = () => void (!document.hidden && load(true));
    const id = setInterval(refresh, refreshMs);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [refreshMs, load]);

  // Never show the previous account's balances under the new account's name.
  return { portfolio: state.key === key ? state.data : EMPTY, reload: () => load(true) };
}
