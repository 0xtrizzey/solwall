import { useEffect, useState } from "react";
import { formatAmount, formatChange, formatFiat, formatPrice, formatRaw } from "../../lib/format";
import { fetchFiatRate } from "../../lib/prices";
import type { Snapshot } from "../../lib/types";
import { usePortfolio, type Asset } from "../balances";
import { Btn, Change, Coin, Empty, FullAddress, KV, Money, Note, Sheet, SkeletonRows, Unverified } from "../components";
import { IconReceive, IconSend, IconSwap } from "../icons";

/** Value text in the user's currency, or in USD while the exchange rate is unknown. */
export function useFiat(fiat: string) {
  const [rate, setRate] = useState<number | null>(fiat === "USD" ? 1 : null);
  useEffect(() => {
    let live = true;
    setRate(fiat === "USD" ? 1 : null);
    void fetchFiatRate(fiat).then((r) => live && setRate(r));
    return () => {
      live = false;
    };
  }, [fiat]);
  const [factor, currency] = rate == null ? [1, "USD"] : [rate, fiat];
  return Object.assign((usd: number | null) => (usd == null ? "" : formatFiat(usd * factor, currency)), {
    price: (usd: number) => formatPrice(usd * factor, currency),
  });
}

export function Home({ snap, nav, header }: { snap: Snapshot; nav: (r: string) => void; header: (network: string | null) => React.ReactNode }) {
  const { portfolio, reload } = usePortfolio(snap.pub.active!.pubkey, snap.pub.network, snap.pub.customRpcUrl, 20_000);
  const money = useFiat(snap.pub.fiat);
  const [open, setOpen] = useState<Asset | null>(null);
  const { status, assets, totalUsd, dayUsd } = portfolio;
  const sol = assets[0];
  // Said only when it matters: the money shown here is not real money.
  const network = snap.pub.network === "custom" ? (status === "ready" && !portfolio.mainnet ? "Not mainnet" : null) : snap.pub.network === "mainnet-beta" ? null : snap.pub.network;
  const empty = status === "ready" && assets.every((a) => a.raw === 0n);

  return (
    <>
      <section className="hero">
        {header(network)}
        <div className="balance" aria-live="polite">
          {status === "loading" ? (
            <span className="sk sk-balance" aria-label="Loading balance" />
          ) : status === "error" ? (
            "Not available"
          ) : totalUsd != null ? (
            <Money>{money(totalUsd)}</Money>
          ) : (
            `${formatAmount(sol.amount, 4)} SOL`
          )}
        </div>
        <p className="day-change">
          {status === "ready" && !empty && dayUsd != null && totalUsd != null && (
            <span className={dayUsd >= 0.005 ? "up" : dayUsd <= -0.005 ? "down" : ""}>
              {dayUsd < 0 ? "\u2212" : "+"}
              {money(Math.abs(dayUsd))} <span className="pct">{formatChange((dayUsd / (totalUsd - dayUsd)) * 100)}</span> <span className="muted">in 24 hours</span>
            </span>
          )}
        </p>
        <div className="actions">
          <button type="button" onClick={() => nav("/receive")}>
            <IconReceive size={22} /> Receive
          </button>
          <button type="button" onClick={() => nav("/send")} disabled={empty}>
            <IconSend size={22} /> Send
          </button>
          <button type="button" onClick={() => nav("/swap")} disabled={empty}>
            <IconSwap size={22} /> Swap
          </button>
        </div>
      </section>

      {status === "loading" && <SkeletonRows />}
      {status === "error" && (
        <Empty title="Balance not loaded" action={<Btn variant="plain" onClick={() => void reload()}>Try again</Btn>}>
          {portfolio.error} Your funds are not affected.
        </Empty>
      )}
      {empty && (
        <Empty title="Nothing in this account yet" action={<Btn onClick={() => nav("/receive")}>Show my address</Btn>}>
          Send SOL here from an exchange or another wallet. You need a little SOL for network fees, even to move other tokens.
        </Empty>
      )}
      {status === "ready" && !empty && (
        <div className="tokens">
          {assets.map((a) => (
            <button type="button" key={a.id} className="row token" onClick={() => setOpen(a)}>
              <Coin asset={a} />
              <span className="row-mid">
                <span className="row-title">{a.name}</span>
                <span className="row-sub">
                  {a.price ? (
                    <>
                      {money.price(a.price.usd)} {a.price.change != null && <Change percent={a.price.change} />}
                    </>
                  ) : a.holding?.unverified ? (
                    <Unverified asset={a} />
                  ) : (
                    a.symbol
                  )}
                </span>
              </span>
              <span className="row-end">
                <span>{a.usd != null ? money(a.usd) : formatAmount(a.amount, 5)}</span>
                <span className="row-sub">{a.usd != null ? `${formatAmount(a.amount, 5)} ${a.symbol}` : a.symbol}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {status === "ready" && portfolio.tokens !== "all" && (
        <p className="footnote">
          {portfolio.tokens === "common"
            ? "The free network server only reports SOL and well-known tokens. "
            : "Your tokens couldn't be loaded, only SOL is shown. "}
          <button type="button" className="link" onClick={() => nav("/settings?open=network")}>
            Use another server
          </button>
        </p>
      )}

      {open && (
        <Sheet title={open.name} onClose={() => setOpen(null)}>
          {open.holding?.imitates && (
            <Note tone="danger">
              This token copies the name of {open.holding.imitates} but is a different token. Don't visit links it mentions and don't pay to “unlock” it.
            </Note>
          )}
          {!open.holding?.imitates && open.holding?.unverified && (
            <Note tone="warn">SOLWALL doesn't know this token. Anyone can create one with any name and send it to you.</Note>
          )}
          <div className="token-head">
            <Coin asset={open} size={56} />
            <p className="headline">
              {formatRaw(open.raw, open.decimals)} {open.symbol}
              {open.usd != null && <small>{money(open.usd)}</small>}
            </p>
          </div>
          {open.price && (
            <dl className="card">
              <KV label="Price">{money.price(open.price.usd)}</KV>
              {open.price.change != null && (
                <KV label="Last 24 hours">
                  <Change percent={open.price.change} />
                </KV>
              )}
            </dl>
          )}
          {!open.isNative && (
            <div className="field">
              <span className="label">Token contract</span>
              <FullAddress address={open.mint} />
            </div>
          )}
          <div className="btn-row">
            {!open.holding?.unverified && (
              <Btn variant="plain" onClick={() => nav(`/swap?from=${open.mint}`)}>
                Swap
              </Btn>
            )}
            <Btn onClick={() => nav(`/send?asset=${open.id}`)}>Send {open.symbol}</Btn>
          </div>
        </Sheet>
      )}
    </>
  );
}
