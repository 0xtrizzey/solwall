import { useState } from "react";
import type { Snapshot } from "../../lib/types";
import { bg } from "../bg";
import { Btn, Field, Note, Sheet } from "../components";
import { useStore } from "../store";
import { Sunrise } from "../sunrise";

export function Unlock({ reason }: { reason?: string }) {
  const { refresh } = useStore();
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reset, setReset] = useState(false);

  const unlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pw || busy) return;
    setBusy(true);
    setError(null);
    try {
      await bg<Snapshot>({ type: "unlock", password: pw });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <form className="screen gate" onSubmit={unlock}>
      <Sunrise />
      <div className="content">
        <h1>Unlock SOLWALL</h1>
        {reason && <p className="muted center">{reason}</p>}
        <Field label="Password" type="password" value={pw} onChange={(e) => setPw(e.target.value)} error={error} autoFocus autoComplete="current-password" />
        <Btn type="submit" loading={busy} disabled={!pw}>
          Unlock
        </Btn>
        <button type="button" className="link center" onClick={() => setReset(true)}>
          Forgot password
        </button>
      </div>
      {reset && <ResetSheet onClose={() => setReset(false)} />}
    </form>
  );
}

/** Also used by Settings: one wording and one confirmation for erasing everything. */
export function ResetSheet({ onClose }: { onClose: () => void }) {
  const { refresh } = useStore();
  const [text, setText] = useState("");
  return (
    <Sheet onClose={onClose} title="Erase this wallet">
      <Note tone="danger">
        Removes every wallet and setting from this browser. The password can't be recovered. You get your funds back only with the recovery phrase or private
        key of each wallet.
      </Note>
      <Field label="Type ERASE to confirm" value={text} onChange={(e) => setText(e.target.value)} />
      <Btn
        variant="danger"
        disabled={text.trim().toUpperCase() !== "ERASE"}
        onClick={async () => {
          await bg({ type: "resetWallet" });
          location.hash = "/";
          await refresh();
        }}
      >
        Erase wallet
      </Btn>
    </Sheet>
  );
}
