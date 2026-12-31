// Recovery phrase and private key input/output, shared by setup and Accounts.

import { useEffect, useState } from "react";
import { isValidMnemonic, normalizeMnemonic, type SchemeId } from "../lib/keyring";
import { assessPassword, MIN_PASSWORD_LENGTH } from "../lib/password";
import { Btn, Field, Note } from "./components";
import { IconCopy, IconEye, LockState } from "./icons";
import { useCopy } from "./store";

export interface Secret {
  mnemonic?: string;
  secretKey?: string;
  scheme?: SchemeId;
}

export function Phrase({ mnemonic, onReveal }: { mnemonic: string; onReveal?: () => void }) {
  const [shown, setShown] = useState(!onReveal);
  const copy = useCopy();
  return (
    <>
      <div className="phrase">
        <ol className={`mono ${shown && onReveal ? "reveal" : ""}`} aria-hidden={!shown}>
          {/* Hidden words are not in the page at all, so nothing can be read through the cover. */}
          {mnemonic.split(" ").map((w, i) => (
            <li key={i} style={{ animationDelay: `${i * 35}ms` }}>{shown ? w : "••••••"}</li>
          ))}
        </ol>
        {!shown && (
          <Btn
            variant="plain"
            onClick={() => {
              setShown(true);
              onReveal?.();
            }}
          >
            <IconEye /> Show the words
          </Btn>
        )}
      </div>
      {shown && (
        <button type="button" className="link" onClick={() => void copy(mnemonic, "Copied. Other programs can read the clipboard, so clear it soon.", true)}>
          <IconCopy size={14} /> Copy instead of writing down
        </button>
      )}
    </>
  );
}

export function ImportForm({ action, busy, onSubmit, onProgress }: { action: string; busy?: boolean; onSubmit: (s: Secret) => void; onProgress?: (filled: number) => void }) {
  const [text, setText] = useState("");
  const [scheme, setScheme] = useState("");
  const [error, setError] = useState<string | null>(null);
  const value = text.trim();
  const words = value ? value.split(/\s+/).length : 0;
  const isKey = words === 1 && (value.length >= 40 || value.startsWith("["));
  const filled = isKey ? 1 : Math.min(1, words / (words > 12 ? 24 : 12));
  useEffect(() => onProgress?.(filled), [filled]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (isKey || value.startsWith("[")) return onSubmit({ secretKey: value });
        if (words !== 12 && words !== 24) return setError(`A recovery phrase has 12 or 24 words, this has ${words}.`);
        if (!isValidMnemonic(value)) return setError("One of the words is wrong or in the wrong place. Compare it with your backup.");
        onSubmit({ mnemonic: normalizeMnemonic(value), scheme: (scheme || undefined) as SchemeId | undefined });
      }}
    >
      <div className="field">
        <label htmlFor="secret">Recovery phrase or private key</label>
        <textarea
          id="secret"
          className="mono"
          rows={4}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus
        />
        <p className={`field-msg ${error ? "error" : ""}`} aria-live="polite">
          {error ?? (isKey ? "Private key: imports this one account." : words > 0 ? `${words} ${words === 1 ? "word" : "words"}` : "12 or 24 words with spaces between them")}
        </p>
      </div>
      {!isKey && (
        <details className="more">
          <summary>My accounts don't show up after importing</summary>
          <div className="field">
            <label htmlFor="scheme">Wallet the phrase comes from</label>
            <select id="scheme" value={scheme} onChange={(e) => setScheme(e.target.value)}>
              <option value="">Find automatically</option>
              <option value="bip44-change">Phantom, Solflare or Backpack</option>
              <option value="bip44">Ledger</option>
              <option value="bip44-root">Old single-account wallet</option>
            </select>
          </div>
        </details>
      )}
      <Btn type="submit" disabled={!value} loading={busy}>
        {action}
      </Btn>
    </form>
  );
}

/** New password twice. `onSubmit` may throw; its message is shown at the fields. */
export function NewPassword({
  action,
  before,
  onSubmit,
  onStrength,
}: {
  action: string;
  before?: React.ReactNode;
  onSubmit: (pw: string) => Promise<void>;
  /** 0 to 1, full once the password is good and repeated */
  onStrength?: (n: number) => void;
}) {
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const a = assessPassword(pw);
  const strength = !pw ? 0 : !a.ok ? 0.25 : pw === again ? 1 : 0.6;
  useEffect(() => onStrength?.(strength), [strength]);
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!a.ok) return setError(a.issues[0] ?? "Make it longer.");
        if (pw !== again) return setError("The two passwords are different.");
        setBusy(true);
        setError(null);
        try {
          await onSubmit(pw);
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
          setBusy(false);
        }
      }}
    >
      {before}
      <Field
        label="New password"
        trailing={<LockState closed={a.ok} />}
        type="password"
        autoComplete="new-password"
        value={pw}
        onChange={(e) => {
          setPw(e.target.value);
          setError(null);
        }}
        hint={!pw ? `At least ${MIN_PASSWORD_LENGTH} characters. Four random words work well.` : a.ok ? (a.score >= 3 ? "Strong password" : "Good enough. Longer is better.") : a.issues[0]}
      />
      <Field label="Repeat password" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
      {error && <Note tone="danger">{error}</Note>}
      <Btn type="submit" loading={busy} disabled={!pw || !again}>
        {action}
      </Btn>
    </form>
  );
}
