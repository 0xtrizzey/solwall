import { useEffect, useState } from "react";
import { bytesFromB64, formatAmount, formatRaw, parseAmount, rawToText } from "../../lib/format";
import { getQuote, getSwapTransaction, impactAccepted, SLIPPAGE_BPS, type SwapQuote } from "../../lib/jupiter";
import { makeConnection, waitForSignature } from "../../lib/rpc";
import { analyzeTransactions, assertSwapMatches, SecurityError } from "../../lib/txanalyze";
import { KNOWN_TOKENS, WSOL_MINT } from "../../lib/tokens";
import { friendlyRpcError } from "../../lib/errors";
import type { Snapshot } from "../../lib/types";
import { usePortfolio } from "../balances";
import { AmountCard, Btn, Check, Coin, Empty, KV, Note, Sheet, SubHeader } from "../components";
import { IconCheck, IconSwap } from "../icons";
import { useFiat } from "./Home";
import { Result, signAndSend, type Outcome } from "./Result";

const TOKENS = [
  { mint: WSOL_MINT, symbol: "SOL", name: "Solana", decimals: 9 },
  ...Object.values(KNOWN_TOKENS).filter((t) => t.mint !== WSOL_MINT),
];
const bySymbol = (s: string) => TOKENS.find((t) => t.symbol === s)!;
/** Fees plus the deposit for a new token account. */
const SOL_RESERVE = 10_000_000n;
const REFRESH_MS = 15_000;

export function Swap({ snap, nav, query }: { snap: Snapshot; nav: (r: string) => void; query: URLSearchParams }) {
  const me = snap.pub.active!.pubkey;
  const { portfolio, reload } = usePortfolio(me, snap.pub.network, snap.pub.customRpcUrl);
  const money = useFiat(snap.pub.fiat);
  const [from, setFrom] = useState(() => TOKENS.find((t) => t.mint === query.get("from")) ?? TOKENS[0]);
  const [to, setTo] = useState(() => (from.symbol === "USDC" ? TOKENS[0] : bySymbol("USDC")));
  const [amount, setAmount] = useState("");
  const [quote, setQuote] = useState<SwapQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picker, setPicker] = useState<"from" | "to" | null>(null);
  const [acceptedImpact, setAcceptedImpact] = useState(0);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ summary: string; outcome: Outcome } | null>(null);

  const { mainnet } = portfolio;
  const raw = parseAmount(amount, from.decimals);
  const have = (mint: string) => portfolio.assets.find((a) => (mint === WSOL_MINT ? a.isNative : a.mint === mint))?.raw ?? 0n;
  const balance = have(from.mint);
  const tooMuch = raw != null && raw > balance;
  const lowOnSol = !tooMuch && raw != null && have(WSOL_MINT) < (from.mint === WSOL_MINT ? raw : 0n) + 5_000_000n;

  // Fetch a quote after typing stops and keep it fresh. A result that arrives for
  // an older input is dropped, so the price shown always belongs to this input.
  useEffect(() => {
    setQuote(null);
    setError(null);
    setAcceptedImpact(0);
    if (!mainnet || busy || done || raw == null || raw === 0n || tooMuch) return;
    let live = true;
    let timer = 0;
    const load = async () => {
      try {
        const q = await getQuote(from.mint, to.mint, raw);
        if (live) {
          setQuote(q);
          setError(null);
        }
      } catch (e) {
        if (live) {
          setQuote(null);
          setError(e instanceof TypeError ? friendlyRpcError(e) : "No price for this pair and amount right now. Try another amount.");
        }
      }
      if (live) timer = window.setTimeout(load, REFRESH_MS);
    };
    timer = window.setTimeout(load, 450);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [amount, from, to, mainnet, busy, tooMuch, !!done]);

  const shown = (r: bigint) => {
    const n = Number(r) / 10 ** to.decimals;
    return formatAmount(n, n >= 1 ? 4 : 9);
  };
  const worth = (mint: string, r: bigint | null, decimals: number) => {
    const price = portfolio.assets.find((a) => a.mint === mint && a.price)?.price?.usd;
    return r && price != null ? money((Number(r) / 10 ** decimals) * price) : "";
  };
  const summary = quote ? `${formatRaw(quote.inRaw, from.decimals)} ${from.symbol} to about ${shown(quote.outRaw)} ${to.symbol}` : "";

  const swap = async (q: SwapQuote) => {
    setBusy(true);
    try {
      const conn = makeConnection(snap.pub.network, snap.pub.customRpcUrl);
      const txB64 = await getSwapTransaction(q, me);
      const analysis = await analyzeTransactions(conn, [bytesFromB64(txB64)], me);
      assertSwapMatches(analysis, { inMint: q.inputMint, outMint: q.outputMint, inRaw: q.inRaw, minOutRaw: q.minOutRaw });
      const sent = await signAndSend(txB64);
      if ("status" in sent) return setDone({ summary, outcome: sent });
      const { signature } = sent;
      setDone({ summary, outcome: { status: "pending", signature } });
      setDone({ summary, outcome: { status: await waitForSignature(conn, signature, 60_000), signature } });
      void reload();
    } catch (e) {
      setDone({ summary, outcome: { status: "error", error: e instanceof SecurityError ? e.message : friendlyRpcError(e) } }); // nothing was signed yet
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return <Result verb={["Swapping", "Swapped"]} summary={done.summary} outcome={done.outcome} network={snap.pub.network} onDone={() => nav("/")} onBack={() => setDone(null)} />;
  }

  const pick = (t: (typeof TOKENS)[number]) => {
    const [a, b] = picker === "from" ? [t, to] : [from, t];
    const flipped = a.mint === b.mint;
    setFrom(flipped && picker === "to" ? to : a);
    setTo(flipped && picker === "from" ? from : b);
    if (picker === "from") setAmount("");
    setPicker(null);
  };
  const impact = quote?.priceImpactPct ?? 0;
  const accepted = impactAccepted(acceptedImpact, impact);

  return (
    <div className="screen">
      <SubHeader title="Swap" onBack={() => nav("/")} />
      {!mainnet ? (
        <Empty title="Swaps work on Mainnet only" action={<Btn variant="plain" onClick={() => nav("/settings?open=network")}>Change network</Btn>}>
          {snap.pub.network === "custom" ? "Your own server runs another network or doesn't answer." : `You're connected to ${snap.pub.network}.`}
        </Empty>
      ) : (
        <>
          <div className="content">
            <div className="swap-pair">
              <AmountCard
                label="You pay"
                asset={from}
                onAsset={() => setPicker("from")}
                error={tooMuch ? `Not enough ${from.symbol}` : null}
                below={worth(from.mint, raw, from.decimals)}
                balance={`${formatRaw(balance, from.decimals)} ${from.symbol}`}
                onMax={() => setAmount(rawToText(from.mint === WSOL_MINT ? (balance > SOL_RESERVE ? balance - SOL_RESERVE : 0n) : balance, from.decimals))}
              >
                {(id) => <input id={id} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={busy} autoFocus autoComplete="off" />}
              </AmountCard>
              <button
                type="button"
                className="swap-flip"
                aria-label="Swap the two tokens"
                disabled={busy}
                onClick={() => {
                  setFrom(to);
                  setTo(from);
                  setAmount("");
                }}
              >
                <IconSwap size={18} />
              </button>
              <AmountCard label="You receive about" asset={to} onAsset={() => setPicker("to")} below={worth(to.mint, quote?.outRaw ?? null, to.decimals)}>
                {(id) => (
                  <output id={id} className={quote ? "" : "blank"}>
                    {quote ? shown(quote.outRaw) : "0"}
                  </output>
                )}
              </AmountCard>
            </div>
            {impact >= 3 && (
              <>
                <Note tone="danger">You'd lose about {impact.toFixed(1)}% to the price impact because there is little of this token for sale. Try a smaller amount.</Note>
                <Check checked={accepted} onChange={(on) => setAcceptedImpact(on ? impact : 0)}>
                  Swap at this price anyway
                </Check>
              </>
            )}
            {quote && (
              <dl className="card">
                <KV label="At least">
                  {shown(quote.minOutRaw)} {to.symbol}
                </KV>
                <KV label="Price impact">
                  <span className={impact >= 1 ? "error" : ""}>{impact < 0.01 ? "Under 0.01%" : `${impact.toFixed(2)}%`}</span>
                </KV>
                <KV label="Through">Jupiter{quote.routeLabels.length ? `, ${quote.routeLabels.slice(0, 2).join(", ")}` : ""}</KV>
              </dl>
            )}
            {quote && <p className="field-msg">If the price moves more than {SLIPPAGE_BPS / 100}%, the swap is cancelled. Jupiter sees your address and the amount.</p>}
            {lowOnSol && <Note tone="warn">Keep about 0.005 SOL in the account for network fees.</Note>}
            {error && <Note tone="warn">{error}</Note>}
          </div>
          <footer className="bar">
            <Btn disabled={!quote || tooMuch || (impact >= 3 && !accepted)} loading={busy} onClick={() => quote && void swap(quote)}>
              {busy ? "Checking and signing" : tooMuch ? `Not enough ${from.symbol}` : quote ? `Swap ${formatRaw(quote.inRaw, from.decimals)} ${from.symbol}` : raw && !error ? "Getting price" : "Swap"}
            </Btn>
          </footer>
        </>
      )}
      {picker && (
        <Sheet title={picker === "from" ? "Pay with" : "Receive"} onClose={() => setPicker(null)}>
          {TOKENS.map((t) => (
            <button type="button" key={t.mint} className="row" onClick={() => pick(t)}>
              <Coin asset={t} />
              <span className="row-mid">
                <span className="row-title">{t.name}</span>
                <span className="row-sub">
                  {have(t.mint) > 0n ? `${formatRaw(have(t.mint), t.decimals)} ` : ""}
                  {t.symbol}
                </span>
              </span>
              {(picker === "from" ? from : to).mint === t.mint && <IconCheck />}
            </button>
          ))}
        </Sheet>
      )}
    </div>
  );
}
