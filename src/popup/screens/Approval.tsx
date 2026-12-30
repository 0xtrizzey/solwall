import { useEffect, useState } from "react";
import { bytesFromB64, formatRaw, truncateAddress } from "../../lib/format";
import { makeConnection } from "../../lib/rpc";
import { breaksLine } from "../../lib/text";
import { analyzeTransactions, type TxAnalysis } from "../../lib/txanalyze";
import type { ApprovalRequest, Snapshot } from "../../lib/types";
import { WSOL_MINT } from "../../lib/tokens";
import { bg } from "../bg";
import { Avatar, Btn, Check, Coin, Empty, KV, Note } from "../components";
import { IconGlobe } from "../icons";

type Preview = "loading" | "unavailable" | TxAnalysis;

/** The button only works a moment after the content is there, so a click meant
 *  for the page underneath can't approve anything. */
const ARM_MS = 900;

export function Approval({ snap, id }: { snap: Snapshot; id: string }) {
  const [request, setRequest] = useState<ApprovalRequest | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview>("loading");
  const [pubkey, setPubkey] = useState(snap.pub.active!.pubkey);
  const [accepted, setAccepted] = useState(false);
  const [armed, setArmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const answer = async (approved: boolean, account = pubkey) => {
    setBusy(true);
    try {
      await bg({ type: "resolveApproval", id, approved, pubkey: account });
      window.close();
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    bg<ApprovalRequest>({ type: "getApproval", id }).then(
      (r) => {
        // The site was already connected and only waited for the unlock.
        const site = snap.connectedSites?.[r.origin];
        if (r.payload.kind === "connect" && site) return void answer(true, site.pubkey);
        setRequest(r);
      },
      (e) => setProblem(e instanceof Error ? e.message : String(e)),
    );
  }, [id]);

  useEffect(() => {
    if (request?.payload.kind !== "signTransaction") return;
    const txs = request.payload.txsB64.map(bytesFromB64);
    let live = true;
    const settle = (p: Preview) => live && setPreview((old) => (old === "loading" ? p : old));
    const timer = setTimeout(() => settle("unavailable"), 20_000);
    Promise.resolve()
      .then(() => analyzeTransactions(makeConnection(snap.pub.network, snap.pub.customRpcUrl), txs, snap.connectedSites?.[request.origin]?.pubkey ?? ""))
      .then(settle, () => settle("unavailable"));
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [request]);

  const waiting = !request || (request.payload.kind === "signTransaction" && preview === "loading");
  useEffect(() => {
    if (waiting) return;
    const t = setTimeout(() => setArmed(true), ARM_MS);
    return () => clearTimeout(t);
  }, [waiting]);

  if (problem) {
    return (
      <div className="screen">
        <Empty title="Request closed" action={<Btn onClick={() => window.close()}>Close window</Btn>}>
          {problem}
        </Empty>
      </div>
    );
  }
  if (!request) return <div className="screen" aria-busy="true" />;

  const { payload, origin } = request;
  const host = new URL(origin).host;
  const account = payload.kind === "signIn" ? payload.address : snap.connectedSites?.[origin]?.pubkey;
  const named = snap.pub.wallets.flatMap((w) => w.accounts).find((a) => a.pubkey === account);
  const isTx = payload.kind === "signTransaction";
  const review = typeof preview === "object" ? preview : null;
  const risky = isTx && !waiting && (!review || !review.verified || review.dangers.length > 0);
  const danger = isTx && !!review?.dangers.length;

  const title = {
    connect: "wants to connect",
    signIn: "wants you to sign in",
    signMessage: "wants you to sign a message",
    signTransaction: payload.kind === "signTransaction" && payload.txsB64.length > 1 ? `wants ${payload.txsB64.length} transactions signed` : "wants a transaction signed",
  }[payload.kind];
  const action = { connect: "Connect", signIn: "Sign in", signMessage: "Sign", signTransaction: payload.kind === "signTransaction" && payload.send ? "Sign and send" : "Sign" }[payload.kind];

  return (
    <div className="screen">
      <header className="request-head">
        <span className="site-mark" aria-hidden>
          <IconGlobe size={26} />
        </span>
        <div>
          <strong>{host}</strong>
          <h1>{title}</h1>
        </div>
      </header>
      <div className="content">
        {/(^|\.)xn--/i.test(host) && (
          <Note tone="danger">This address uses special letters that can imitate a well-known site. Continue only if you are certain it's the right one.</Note>
        )}

        {payload.kind === "connect" && (
          <>
            <fieldset className="choices stacked">
              <legend>Connect which account?</legend>
              {snap.pub.wallets.flatMap((w) =>
                w.accounts.map((a) => (
                  <label key={a.pubkey}>
                    <input type="radio" name="account" checked={a.pubkey === pubkey} onChange={() => setPubkey(a.pubkey)} />
                    <Avatar pubkey={a.pubkey} size={32} />
                    <span>
                      {a.name} <span className="row-sub">{w.name}</span>
                    </span>
                    <span className="row-sub">{truncateAddress(a.pubkey)}</span>
                  </label>
                )),
              )}
            </fieldset>
            <p className="muted">
              The site will see this account's address, balance and history, but none of your other accounts. It has to ask again before anything is signed.
            </p>
          </>
        )}

        {payload.kind === "signIn" && (
          <>
            {payload.checks.warnings.map((w) => (
              <Note key={w} tone="warn">
                {w}
              </Note>
            ))}
            <p className="muted">This proves the account is yours. It moves no funds and costs nothing.</p>
            <pre className="message">{payload.message}</pre>
          </>
        )}

        {payload.kind === "signMessage" && <Message b64={payload.messageB64} />}

        {isTx && preview === "loading" && (
          <p className="checking">
            <span className="spinner" aria-hidden /> Working out what this does
          </p>
        )}
        {isTx && preview === "unavailable" && <Note tone="danger">The network didn't answer, so nobody can say what this transaction does. Reject it and try again later.</Note>}
        {review && <TxDetails a={review} />}

        {account && (
          <dl className="card">
            <KV label="Account">
              {named?.name} <span className="row-sub">{truncateAddress(account)}</span>
            </KV>
            {isTx && review && review.feeLamports > 0n && <KV label="Network fee, included">{formatRaw(review.feeLamports, 9)} SOL</KV>}
            {isTx && ["devnet", "testnet"].includes(snap.pub.network) && <KV label="Network">{snap.pub.network}</KV>}
          </dl>
        )}
        {risky && (
          <Check checked={accepted} onChange={setAccepted}>
            {danger ? "I understand this can cost me my funds" : "Sign without knowing the result"}
          </Check>
        )}
      </div>
      <footer className="bar two">
        <Btn variant={risky ? "primary" : "plain"} disabled={busy} onClick={() => void answer(false)}>
          Reject
        </Btn>
        <Btn variant={risky ? "danger" : "primary"} disabled={!armed || (risky && !accepted)} loading={busy} onClick={() => void answer(true)}>
          {action}
        </Btn>
      </footer>
    </div>
  );
}

function TxDetails({ a }: { a: TxAnalysis }) {
  const failing = a.txs.filter((t) => t.status === "fails").length;
  const unknown = a.txs.filter((t) => t.status === "unknown").length;
  const many = a.txs.length > 1;
  return (
    <>
      {a.dangers.map((d) => (
        <Note key={d} tone="danger">
          {d}
        </Note>
      ))}
      {a.changes.length > 0 && (
        <section className="changes card" aria-label="Balance changes">
          {[...a.changes]
            .sort((x, y) => (x.raw < y.raw ? -1 : 1))
            .map((c) => (
              <div key={c.mint} className={c.raw < 0n ? "out" : "in"}>
                <Coin asset={{ mint: c.mint === "SOL" ? WSOL_MINT : c.mint, symbol: c.symbol ?? "" }} size={32} />
                <span>{c.raw < 0n ? "You pay" : "You get"}</span>
                <strong>
                  {c.raw < 0n ? "\u2212" : "+"}
                  {formatRaw(c.raw < 0n ? -c.raw : c.raw, c.decimals)} {c.symbol ?? "unknown token"}
                  {!c.symbol && <small className="mono">{truncateAddress(c.mint)}</small>}
                </strong>
              </div>
            ))}
        </section>
      )}
      {a.verified && a.changes.length > 0 && a.changes.every((c) => c.raw < 0n) && <p className="muted">You get nothing back in this transaction.</p>}
      {a.verified && a.changes.length === 0 && <Note tone="info">Your balances stay the same in the test run.{a.txs.some((t) => t.unknownPrograms > 0) ? " It uses a program SOLWALL doesn't know, which could act differently later." : ""}</Note>}
      {failing > 0 && (
        <Note tone="warn">
          {many ? `${failing} of ${a.txs.length} transactions fail` : "This transaction fails"} in a test run. Often that's an outdated request, but a signed transaction can still be used
          later, when it works.
        </Note>
      )}
      {unknown > 0 && <Note tone="warn">{many ? `${unknown} of ${a.txs.length} transactions` : "This transaction"} couldn't be tested, so {a.changes.length ? "the amounts above may be incomplete" : "SOLWALL can't tell what it does to your balance"}.</Note>}
      <details className="more" open={!a.verified}>
        <summary>All steps</summary>
        {a.txs.map((t, i) => (
          <div key={i}>
            {many && <h3>Transaction {i + 1}</h3>}
            <ul>
              {t.lines.map((l, k) => (
                <li key={k} className={l.tone}>
                  {l.label}
                </li>
              ))}
              {t.programs.length > 0 && <li>Programs: {t.programs.join(", ")}</li>}
            </ul>
          </div>
        ))}
      </details>
    </>
  );
}

function Message({ b64 }: { b64: string }) {
  const bytes = bytesFromB64(b64);
  let text: string | null = null;
  try {
    const t = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // Shown as text only if nothing in it can hide or reorder what you read.
    if (!breaksLine(t.replace(/[\n\t]|\r\n/g, " "))) text = t;
  } catch {
    /* binary */
  }
  return (
    <>
      <p className="muted">Signing moves no funds by itself, but it can log you in or accept terms. Sign only what you understand.</p>
      {text === null && <Note tone="warn">This message isn't readable text. Sign it only if you know exactly why the site needs it.</Note>}
      <pre className="message">{text ?? Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(" ")}</pre>
    </>
  );
}
