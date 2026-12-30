// What happened to a transfer or swap. "Unclear" is its own state: calling it a
// failure would make people send the same money twice.

import { useState } from "react";
import { explorerTxUrl } from "../../lib/rpc";
import type { NetworkId } from "../../lib/types";
import { friendlyTxError } from "../../lib/errors";
import { bg, NoAnswer } from "../bg";
import { Btn, Field, Note, useAction } from "../components";
import { IconCheck, IconClose, IconExternal, IconTimer } from "../icons";

export type Outcome =
  | { status: "pending" | "confirmed" | "timeout" | "failed"; signature: string }
  | { status: "unclear" }
  | { status: "error"; error: string };

/** Hand a transaction to the background. Only a clear refusal counts as "not sent". */
export async function signAndSend(txB64: string): Promise<{ signature: string } | Extract<Outcome, { status: "unclear" | "error" }>> {
  try {
    return await bg<{ signature: string }>({ type: "signAndSend", txB64 });
  } catch (e) {
    return e instanceof NoAnswer ? { status: "unclear" } : { status: "error", error: friendlyTxError(e) };
  }
}

export function Result({
  verb,
  summary,
  outcome,
  network,
  saveAddress,
  onDone,
  onBack,
}: {
  verb: [doing: string, done: string];
  summary: string;
  outcome: Outcome;
  network: NetworkId;
  saveAddress?: string;
  onDone: () => void;
  onBack: () => void;
}) {
  const [name, setName] = useState("");
  const [saved, setSaved] = useState(false);
  const { busy, run } = useAction();
  const title = {
    pending: verb[0],
    confirmed: verb[1],
    timeout: "Not confirmed yet",
    unclear: "Not confirmed yet",
    failed: "Rejected by the network",
    error: `Not ${verb[1].toLowerCase()}`,
  }[outcome.status];

  return (
    <div className="screen">
      <div className={`result-head ${outcome.status}`}>
        <span className="result-mark" aria-hidden>
          {outcome.status === "pending" ? <span className="spinner" /> : outcome.status === "confirmed" ? <IconCheck size={36} /> : outcome.status === "timeout" || outcome.status === "unclear" ? <IconTimer size={34} /> : <IconClose size={34} />}
        </span>
        <h1 aria-live="polite">{title}</h1>
        <p>{summary}</p>
      </div>
      <div className="content">
        {outcome.status === "pending" && <p className="muted center">Usually takes a few seconds. You can close this window, it goes through anyway.</p>}
        {outcome.status === "timeout" && <Note tone="warn">The network is slow. Check the explorer before you try again, it may still go through.</Note>}
        {outcome.status === "unclear" && <Note tone="warn">The connection broke while sending, so this may still go through. Check Activity before you try again.</Note>}
        {outcome.status === "failed" && <Note tone="danger">Only the network fee was charged. The amount is still in your account.</Note>}
        {outcome.status === "error" && <Note tone="danger">{outcome.error}</Note>}
        {"signature" in outcome && (
          <a className="link center" href={explorerTxUrl(outcome.signature, network)} target="_blank" rel="noreferrer noopener">
            Open in Solscan <IconExternal size={14} />
          </a>
        )}
        {outcome.status === "confirmed" && saveAddress && !saved && (
          <form
            className="save-contact"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await run(() => bg({ type: "addAddress", address: saveAddress, name }), "Contact saved")) setSaved(true);
            }}
          >
            <Field label="Save this address as" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} />
            <Btn type="submit" variant="plain" disabled={!name.trim()} loading={busy}>
              Save contact
            </Btn>
          </form>
        )}
      </div>
      <footer className="bar">{outcome.status === "error" ? <Btn onClick={onBack}>Back</Btn> : <Btn onClick={onDone}>Done</Btn>}</footer>
    </div>
  );
}
