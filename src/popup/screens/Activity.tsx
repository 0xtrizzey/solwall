import { useCallback, useEffect, useState } from "react";
import { dayLabel, truncateAddress } from "../../lib/format";
import { friendlyRpcError } from "../../lib/errors";
import { findLookalike } from "../../lib/recipient";
import { explorerTxUrl, fetchActivity, makeConnection, type ActivityItem } from "../../lib/rpc";
import type { Snapshot } from "../../lib/types";
import { bg } from "../bg";
import { Btn, Empty, Field, FullAddress, KV, Note, Sheet, SkeletonRows, useAction } from "../components";
import { IconClose, IconExternal, IconLink, IconReceive, IconSend } from "../icons";

const cache = new Map<string, { at: number; items: ActivityItem[] }>();

export function Activity({ snap, nav }: { snap: Snapshot; nav: (r: string) => void }) {
  const { pubkey } = snap.pub.active!;
  const key = `${pubkey}|${snap.pub.network}|${snap.pub.customRpcUrl}`;
  const [items, setItems] = useState<ActivityItem[] | null>(cache.get(key)?.items ?? null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<ActivityItem | null>(null);
  const [showHidden, setShowHidden] = useState(false);

  const known = [...(snap.addressBook ?? []), ...snap.pub.wallets.flatMap((w) => w.accounts.map((a) => ({ address: a.pubkey, name: a.name })))];
  const nameOf = (address?: string) => known.find((k) => k.address === address)?.name;

  const load = useCallback(async () => {
    setError(null);
    try {
      const next = await fetchActivity(makeConnection(snap.pub.network, snap.pub.customRpcUrl), pubkey, 25);
      cache.set(key, { at: Date.now(), items: next });
      setItems(next);
    } catch (e) {
      setError(friendlyRpcError(e));
    }
  }, [key]);
  useEffect(() => {
    if (Date.now() - (cache.get(key)?.at ?? 0) > 30_000) void load();
  }, [load]);

  const head = (
    <header className="page-head">
      <h1>Activity</h1>
    </header>
  );
  if (!items) {
    return (
      <>
        {head}
        {error ? (
          <Empty
            title="Activity not loaded"
            action={
              <div className="btn-row">
                <Btn variant="plain" onClick={() => nav("/settings?open=network")}>
                  Use another server
                </Btn>
                <Btn onClick={() => void load()}>Try again</Btn>
              </div>
            }
          >
            {error}
          </Empty>
        ) : (
          <SkeletonRows />
        )}
      </>
    );
  }

  const hidden = items.filter((i) => i.isSpam && !nameOf(i.counterparty));
  const visible = showHidden ? items : items.filter((i) => !hidden.includes(i));
  const days = new Map<string, ActivityItem[]>();
  for (const i of visible) days.set(dayLabel(i.time), [...(days.get(dayLabel(i.time)) ?? []), i]);

  return (
    <>
      {head}
      {visible.length === 0 && <Empty title="No transactions yet">What you send, receive and sign with this account shows up here.</Empty>}
      {[...days].map(([day, list]) => (
        <section key={day} className="group">
          <h2>{day}</h2>
          <div className="card">
          {list.map((i) => (
            <button type="button" key={i.signature} className="row" onClick={() => setOpen(i)}>
              <Kind item={i} />
              <span className="row-mid">
                <span className="row-title">
                  {i.err ? "Failed" : i.label} {hidden.includes(i) && <span className="tag">Hidden</span>}
                </span>
                <span className="row-sub">{who(i, nameOf(i.counterparty))}</span>
              </span>
              <span className={`row-end ${i.delta.startsWith("+") ? "up" : ""}`}>{i.err ? "" : i.delta}</span>
            </button>
          ))}
          </div>
        </section>
      ))}
      {hidden.length > 0 && (
        <p className="footnote">
          {hidden.length} tiny or unknown {hidden.length === 1 ? "deposit" : "deposits"} {showHidden ? "shown" : "hidden"}. Scammers send these so you copy their address.{" "}
          <button type="button" className="link" onClick={() => setShowHidden(!showHidden)}>
            {showHidden ? "Hide them" : "Show them"}
          </button>
        </p>
      )}
      {open && <Details item={open} name={nameOf(open.counterparty)} suspicious={hidden.includes(open)} twin={open.counterparty ? findLookalike(open.counterparty, known) : null} network={snap.pub.network} onClose={() => setOpen(null)} />}
    </>
  );
}

const who = (i: ActivityItem, name?: string) => {
  const other = name ?? (i.counterparty ? truncateAddress(i.counterparty) : "");
  if (i.err) return "Nothing moved except the fee";
  return i.kind === "sent" && other ? `To ${other}` : i.kind === "received" && other ? `From ${other}` : i.kind === "app" ? "Signed for a website" : "";
};

function Kind({ item }: { item: ActivityItem }) {
  return <span className={`kind ${item.err ? "failed" : item.kind}`}>{item.err ? <IconClose /> : item.kind === "sent" ? <IconSend /> : item.kind === "received" ? <IconReceive /> : <IconLink />}</span>;
}

function Details({ item: i, name, suspicious, twin, network, onClose }: { item: ActivityItem; name?: string; suspicious: boolean; twin: { name: string } | null; network: Snapshot["pub"]["network"]; onClose: () => void }) {
  const [label, setLabel] = useState("");
  const { busy, run } = useAction();
  const unsafe = suspicious || !!twin;
  return (
    <Sheet title={i.err ? "Failed transaction" : i.label} onClose={onClose}>
      {i.delta && <p className="headline">{i.delta}</p>}
      {twin && <Note tone="danger">This address looks like {twin.name} but is a different one. Never copy it.</Note>}
      {!twin && suspicious && <Note tone="warn">Probably sent to get you to copy this address or open a link. Ignore it.</Note>}
      {i.counterparty && (
        <div className="field">
          <span className="label">
            {i.kind === "sent" ? "To" : "From"} {name}
          </span>
          {/* An address we just warned about gets no copy button. */}
          {unsafe ? <p className="mono address">{i.counterparty}</p> : <FullAddress address={i.counterparty} />}
        </div>
      )}
      <dl className="card">
        <KV label="Time">{i.time ? new Date(i.time * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" }) : "Unknown"}</KV>
        {!!i.fee && <KV label="Network fee">{i.fee.toLocaleString("en-US", { maximumFractionDigits: 9 })} SOL</KV>}
      </dl>
      <a className="link" href={explorerTxUrl(i.signature, network)} target="_blank" rel="noreferrer noopener">
        Open in Solscan <IconExternal size={14} />
      </a>
      {i.counterparty && !name && !unsafe && (
        <form
          className="save-contact"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await run(() => bg({ type: "addAddress", address: i.counterparty!, name: label }), "Contact saved")) onClose();
          }}
        >
          <Field label="Save this address as" placeholder="Name" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={32} />
          <Btn type="submit" variant="plain" disabled={!label.trim()} loading={busy}>
            Save contact
          </Btn>
        </form>
      )}
    </Sheet>
  );
}
