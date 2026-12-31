import { useMemo, useState } from "react";
import { b64FromBytes, formatRaw, parseAmount, rawToText, truncateAddress } from "../../lib/format";
import { buildSolTransfer, buildTokenTransfer, estimateFee, makeConnection, newTokenAccountCost, waitForSignature } from "../../lib/rpc";
import { checkRecipient, parseAddress, type RecipientNote } from "../../lib/recipient";
import { friendlyRpcError } from "../../lib/errors";
import type { Snapshot } from "../../lib/types";
import { usePortfolio, type Asset } from "../balances";
import { AmountCard, Btn, Check, Coin, Field, FullAddress, KV, Note, Sheet, SubHeader, Unverified } from "../components";
import { IconContacts } from "../icons";
import { useFiat } from "./Home";
import { Result, signAndSend, type Outcome } from "./Result";

/** Kept back by "Max" so the account can still pay fees and stay open. */
const SOL_RESERVE = 1_000_000n;
/** The network rejects a transfer that leaves a new account with less than this. */
const NEW_ACCOUNT_MIN = 890_880n;

interface Review {
  to: string;
  raw: bigint;
  asset: Asset;
  notes: RecipientNote[];
  fee: bigint | null;
}

export function Send({ snap, nav, query }: { snap: Snapshot; nav: (r: string) => void; query: URLSearchParams }) {
  const me = snap.pub.active!.pubkey;
  const { portfolio, reload } = usePortfolio(me, snap.pub.network, snap.pub.customRpcUrl);
  const money = useFiat(snap.pub.fiat);
  const contacts = snap.addressBook ?? [];

  const [assetId, setAssetId] = useState(query.get("asset") ?? "sol");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [picker, setPicker] = useState<"asset" | "contact" | null>(null);
  const [checking, setChecking] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const asset = portfolio.assets.find((a) => a.id === assetId) ?? portfolio.assets[0];
  const address = parseAddress(to)?.toBase58();
  const contact = contacts.find((c) => c.address === address);
  const raw = asset ? parseAmount(amount, asset.decimals) : null;

  const toError = !to.trim() ? null : !address ? "That's not a Solana address. Check that you copied all of it." : address === me ? "This is the account you're sending from." : null;
  const amountError =
    !amount.trim() || !asset
      ? null
      : raw === null
        ? /\d[.,]\d{3}$/.test(amount.trim())
          ? "Is that a thousand or a decimal? Write 1000 or 1.0."
          : `Enter a plain number with up to ${asset.decimals} decimals, like 1.5.`
        : raw > asset.raw
          ? `You have ${formatRaw(asset.raw, asset.decimals)} ${asset.symbol}.`
          : null;
  const ready = !!asset && !!address && !toError && !amountError && raw !== null && raw > 0n;

  const build = (r: Pick<Review, "to" | "raw" | "asset">) => {
    const conn = makeConnection(snap.pub.network, snap.pub.customRpcUrl);
    return r.asset.isNative ? buildSolTransfer(conn, me, r.to, r.raw) : buildTokenTransfer(conn, me, r.to, r.asset.holding!, r.raw);
  };

  const check = async () => {
    if (!ready) return;
    setChecking(true);
    setFormError(null);
    try {
      const conn = makeConnection(snap.pub.network, snap.pub.customRpcUrl);
      const own = snap.pub.wallets.flatMap((w) => w.accounts.map((a) => ({ address: a.pubkey, name: a.name })));
      const [notes, fee, rent] = await Promise.all([
        checkRecipient(conn, address, [...contacts, ...own]),
        build({ to: address, raw, asset }).then((tx) => estimateFee(conn, tx)),
        asset.isNative ? 0n : newTokenAccountCost(conn, address, asset.holding!),
      ]);
      const isNew = notes.some((n) => n.text.includes("never been used"));
      if (asset.isNative && isNew && raw < NEW_ACCOUNT_MIN) {
        notes.unshift({ level: "block", text: "This account is new. The first transfer to it must be at least 0.00089088 SOL." });
      }
      const total = fee == null || rent == null ? null : BigInt(fee) + rent;
      const sol = portfolio.assets[0].raw;
      if (total != null && sol < total + (asset.isNative ? raw : 0n)) {
        notes.unshift({ level: "block", text: `You need ${formatRaw(total, 9)} SOL for the network fee${asset.isNative ? " on top of the amount" : ""}.` });
      }
      setReview({ to: address, raw, asset, notes, fee: total });
    } catch (e) {
      setFormError(friendlyRpcError(e));
    } finally {
      setChecking(false);
    }
  };

  const send = async (r: Review) => {
    try {
      const tx = await build(r); // fresh blockhash
      const bytes = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
      const sent = await signAndSend(b64FromBytes(new Uint8Array(bytes)));
      if ("status" in sent) return setOutcome(sent);
      const { signature } = sent;
      setOutcome({ status: "pending", signature });
      const status = await waitForSignature(makeConnection(snap.pub.network, snap.pub.customRpcUrl), signature);
      setOutcome({ status, signature });
      void reload();
    } catch (e) {
      setOutcome({ status: "error", error: friendlyRpcError(e) }); // nothing was signed yet
    }
  };

  if (review && outcome) {
    return (
      <Result
        verb={["Sending", "Sent"]}
        summary={`${formatRaw(review.raw, review.asset.decimals)} ${review.asset.symbol} to ${contacts.find((c) => c.address === review.to)?.name ?? truncateAddress(review.to)}`}
        outcome={outcome}
        network={snap.pub.network}
        saveAddress={contacts.some((c) => c.address === review.to) ? undefined : review.to}
        onDone={() => nav("/")}
        onBack={() => setOutcome(null)}
      />
    );
  }
  if (review) {
    return <ReviewScreen review={review} name={contacts.find((c) => c.address === review.to)?.name} network={snap.pub.network} money={money} onBack={() => setReview(null)} onSend={() => send(review)} />;
  }

  return (
    <form
      className="screen"
      onSubmit={(e) => {
        e.preventDefault();
        void check();
      }}
    >
      <SubHeader title="Send" onBack={() => nav("/")} />
      <div className="content">
        <Field
          label="To"
          mono
          placeholder="Solana address"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          error={toError}
          hint={contact ? `Saved as ${contact.name}` : undefined}
          autoFocus
          trailing={
            contacts.length > 0 && (
              <button type="button" className="field-btn" onClick={() => setPicker("contact")}>
                <IconContacts size={16} /> Contacts
              </button>
            )
          }
        />
        <AmountCard
          label="Amount"
          asset={asset}
          onAsset={() => setPicker("asset")}
          error={amountError}
          below={raw && asset?.usd != null && asset.amount > 0 ? `About ${money((Number(raw) / 10 ** asset.decimals) * (asset.usd / asset.amount))}` : asset && <Unverified asset={asset} />}
          balance={asset && `${formatRaw(asset.raw, asset.decimals)} ${asset.symbol}`}
          onMax={asset && (() => setAmount(rawToText(asset.isNative ? (asset.raw > SOL_RESERVE ? asset.raw - SOL_RESERVE : 0n) : asset.raw, asset.decimals)))}
        >
          {(id) => <input id={id} inputMode="decimal" placeholder="0" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={!!amountError} autoComplete="off" />}
        </AmountCard>
        {formError && <Note tone="warn">{formError}</Note>}
      </div>
      <footer className="bar">
        <Btn type="submit" disabled={!ready} loading={checking}>
          {checking ? "Checking address" : "Review"}
        </Btn>
      </footer>

      {picker === "asset" && (
        <Sheet title="Send which asset?" onClose={() => setPicker(null)}>
          {portfolio.assets.map((a) => (
            <button
              type="button"
              key={a.id}
              className="row"
              onClick={() => {
                setAssetId(a.id);
                setAmount("");
                setPicker(null);
              }}
            >
              <Coin asset={a} />
              <span className="row-mid">
                <span className="row-title">
                  {a.name} <Unverified asset={a} />
                </span>
                <span className="row-sub">
                  {formatRaw(a.raw, a.decimals)} {a.symbol}
                </span>
              </span>
            </button>
          ))}
        </Sheet>
      )}
      {picker === "contact" && (
        <Sheet title="Contacts" onClose={() => setPicker(null)}>
          {contacts.map((c) => (
            <button
              type="button"
              key={c.address}
              className="row"
              onClick={() => {
                setTo(c.address);
                setPicker(null);
              }}
            >
              <span className="row-mid">
                <span className="row-title">{c.name}</span>
                <span className="row-sub">{truncateAddress(c.address, 8)}</span>
              </span>
            </button>
          ))}
        </Sheet>
      )}
    </form>
  );
}

function ReviewScreen({
  review: r,
  name,
  network,
  money,
  onBack,
  onSend,
}: {
  review: Review;
  name?: string;
  network: string;
  money: (usd: number | null) => string;
  onBack: () => void;
  onSend: () => Promise<void>;
}) {
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const blocked = r.notes.some((n) => n.level === "block");
  const risky = r.notes.some((n) => n.level === "danger") || !!r.asset.holding?.imitates;
  const value = useMemo(() => (r.asset.usd != null && r.asset.amount > 0 ? (Number(r.raw) / 10 ** r.asset.decimals) * (r.asset.usd / r.asset.amount) : null), [r]);

  return (
    <div className="screen">
      <SubHeader title="Check before sending" onBack={busy ? undefined : onBack} />
      <div className="content">
        <div className="token-head">
          <Coin asset={r.asset} size={56} />
          <p className="headline">
            {formatRaw(r.raw, r.asset.decimals)} {r.asset.symbol}
            {value != null && <small>{money(value)}</small>}
          </p>
        </div>
        <div className="field">
          <span className="label">{name ? `To ${name}` : "To this address"}</span>
          <FullAddress address={r.to} />
          <p className="field-msg">Compare the whole address with the one you were given. Transfers can't be undone.</p>
        </div>
        {r.asset.holding?.imitates && <Note tone="danger">This is not the real {r.asset.holding.imitates}.</Note>}
        {r.notes.map((n) => (
          <Note key={n.text} tone={n.level === "info" ? "info" : "danger"}>
            {n.text}
          </Note>
        ))}
        <dl className="card">
          <KV label="Network fee">{r.fee == null ? "Unknown right now" : `${formatRaw(r.fee, 9)} SOL`}</KV>
          {["devnet", "testnet"].includes(network) && <KV label="Network">{network}</KV>}
        </dl>
        {r.fee != null && r.fee > 2_000_000n && <p className="field-msg">Includes about 0.002 SOL to open a {r.asset.symbol} account for the recipient.</p>}
        {risky && !blocked && (
          <Check checked={accepted} onChange={setAccepted}>
            I read the warning and still want to send
          </Check>
        )}
      </div>
      <footer className="bar">
        <Btn
          disabled={blocked || (risky && !accepted)}
          loading={busy}
          onClick={() => {
            setBusy(true);
            void onSend();
          }}
        >
          Send {formatRaw(r.raw, r.asset.decimals)} {r.asset.symbol}
        </Btn>
      </footer>
    </div>
  );
}
