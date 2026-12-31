import { useEffect, useMemo, useState } from "react";
import { truncateAddress } from "../../lib/format";
import { newMnemonic } from "../../lib/keyring";
import type { Snapshot } from "../../lib/types";
import { bg } from "../bg";
import { Avatar, Btn, Check, Note, Sheet, SubHeader } from "../components";
import { IconCheck, IconCopy, IconPuzzle, IconReceive } from "../icons";
import { ImportForm, NewPassword, Phrase, type Secret } from "../secrets";
import { useCopy, useStore } from "../store";
import { Dawn, Sunrise } from "../sunrise";

const inTab = () => document.documentElement.classList.contains("window");

export function Onboarding({ route, nav }: { route: string; nav: (r: string) => void }) {
  // The toolbar popup closes as soon as you click elsewhere, for example to write
  // the phrase down, and would lose it. So setup runs in its own tab.
  const start = (path: "/create" | "/import") => {
    if (inTab() || !chrome.tabs?.create) return nav(path);
    void chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html?tab=1#${path}`) });
    window.close();
  };
  // Showing the last screen from here unmounts the steps and the phrase they hold.
  const [ready, setReady] = useState<{ address: string; imported: boolean } | null>(null);
  if (ready) return <Ready {...ready} />;
  if (route === "/create") return <Create onBack={() => nav("/")} onReady={(address) => setReady({ address, imported: false })} />;
  if (route === "/import") return <Import onBack={() => nav("/")} onReady={(address) => setReady({ address, imported: true })} />;
  return <Welcome onStart={start} />;
}

function Welcome({ onStart }: { onStart: (p: "/create" | "/import") => void }) {
  const [terms, setTerms] = useState(false);
  const [gm, setGm] = useState(false);
  useEffect(() => {
    let last = "";
    const onKey = (e: KeyboardEvent) => {
      if (last === "g" && e.key === "m") setGm(true);
      last = e.key;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => {
    if (!gm) return;
    const t = setTimeout(() => setGm(false), 2600);
    return () => clearTimeout(t);
  }, [gm]);
  return (
    <div className="screen gate">
      <Sunrise rise={gm ? 2 : 1} from={0.3} />
      <div className="content">
        <h1>{gm ? "gm" : "A Solana wallet that stays on your computer"}</h1>
        <p className="muted center">Your keys are encrypted in this browser. There is no account and no one who could reset it for you.</p>
        <Btn onClick={() => onStart("/create")}>Create a wallet</Btn>
        <Btn variant="plain" onClick={() => onStart("/import")}>
          I have a recovery phrase or key
        </Btn>
        <p className="muted center">
          By continuing you accept the{" "}
          <button type="button" className="link" onClick={() => setTerms(true)}>
            terms
          </button>
          .
        </p>
      </div>
      {terms && (
        <Sheet onClose={() => setTerms(false)} title="Terms">
          <div className="prose">
            <p>SOLWALL is an experimental, non-commercial open source project.</p>
            <h3>No liability</h3>
            <p>
              The developer is not liable for any direct or indirect damage, or for lost funds, data or keys that result from using this software. You use it at
              your own risk.
            </p>
            <h3>No warranty</h3>
            <p>The software is provided “as is”, without warranty of any kind. It may contain errors and has not been audited by an outside firm.</p>
            <h3>Your data</h3>
            <p>The developer never has access to your keys or funds and collects nothing. Your wallet is encrypted and stored in this browser.</p>
            <h3>Other services</h3>
            <p>
              To show balances and send transactions, the wallet contacts a Solana network server, which sees your IP address and your wallet addresses. Prices
              come from Jupiter, CoinGecko and ExchangeRate-API, swaps from Jupiter. The developer does not control these services.
            </p>
          </div>
        </Sheet>
      )}
    </div>
  );
}

function Create({ onBack, onReady }: { onBack: () => void; onReady: (address: string) => void }) {
  const [mnemonic] = useState(() => newMnemonic(12));
  const [step, setStep] = useState<"phrase" | "check" | "password">("phrase");
  const [seen, setSeen] = useState(false);
  const [saved, setSaved] = useState(false);

  if (step === "phrase") {
    return (
      <div className="screen">
        <SubHeader title="Write down your recovery phrase" onBack={onBack} step={[1, 3]} />
        <Dawn rise={saved ? 0.35 : seen ? 0.2 : 0.05} from={0} />
        <div className="content">
          <p>
            These 12 words are your wallet. If this computer breaks, they bring everything back. If someone else gets them, they can take everything. Keep them on
            paper, not in a photo or a cloud note.
          </p>
          <Phrase mnemonic={mnemonic} onReveal={() => setSeen(true)} />
          <Check checked={saved} onChange={setSaved}>
            I wrote down all 12 words in order
          </Check>
        </div>
        <footer className="bar">
          <Btn disabled={!seen || !saved} onClick={() => setStep("check")}>
            Continue
          </Btn>
        </footer>
      </div>
    );
  }
  if (step === "check") return <Quiz mnemonic={mnemonic} onBack={() => setStep("phrase")} onDone={() => setStep("password")} />;
  return <PasswordStep step={[3, 3]} secret={{ mnemonic, scheme: "bip44-change" }} onBack={() => setStep("phrase")} onReady={onReady} />;
}

function Quiz({ mnemonic, onBack, onDone }: { mnemonic: string; onBack: () => void; onDone: () => void }) {
  const words = mnemonic.split(" ");
  const questions = useMemo(() => {
    const picks = shuffle(words.map((_, i) => i)).slice(0, 3).sort((a, b) => a - b);
    return picks.map((i) => ({ i, options: shuffle([words[i], ...shuffle([...new Set(words)].filter((w) => w !== words[i])).slice(0, 3)]) }));
  }, [mnemonic]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const wrong = questions.some((q) => answers[q.i] && answers[q.i] !== words[q.i]);
  const correct = questions.filter((q) => answers[q.i] === words[q.i]).length;
  return (
    <div className="screen">
      <SubHeader title="Check your notes" onBack={onBack} step={[2, 3]} />
      <Dawn rise={0.35 + correct * 0.1} from={0.35} />
      <div className="content">
        {questions.map((q) => (
          <fieldset key={q.i} className="choices pairs">
            <legend>Word {q.i + 1}</legend>
            {q.options.map((o) => (
              <label key={o} className={`mono ${answers[q.i] !== o ? "" : o === words[q.i] ? "right" : "wrong"}`}>
                <input type="radio" name={`w${q.i}`} checked={answers[q.i] === o} onChange={() => setAnswers((a) => ({ ...a, [q.i]: o }))} />
                {o}
                {answers[q.i] === o && o === words[q.i] && <IconCheck size={18} />}
              </label>
            ))}
          </fieldset>
        ))}
        {wrong && <Note tone="warn">At least one word doesn't match. Compare with your notes, or go back and look at the phrase again.</Note>}
      </div>
      <footer className="bar">
        <Btn disabled={correct < questions.length} onClick={onDone}>
          Continue
        </Btn>
      </footer>
    </div>
  );
}

/** Only orders the quiz. Nothing secret depends on it, so Math.random is fine. */
function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function Import({ onBack, onReady }: { onBack: () => void; onReady: (address: string) => void }) {
  const [secret, setSecret] = useState<Secret | null>(null);
  const [filled, setFilled] = useState(0);
  if (secret) return <PasswordStep step={[2, 2]} secret={secret} onBack={() => setSecret(null)} onReady={onReady} />;
  return (
    <div className="screen">
      <SubHeader title="Import a wallet" onBack={onBack} step={[1, 2]} />
      <Dawn rise={0.05 + filled * 0.6} from={0} />
      <div className="content">
        <ImportForm action="Continue" onSubmit={setSecret} onProgress={setFilled} />
        <p className="muted">Only enter it here. No support person, website or giveaway ever needs your phrase.</p>
      </div>
    </div>
  );
}

function PasswordStep({ step, secret, onBack, onReady }: { step: [number, number]; secret: Secret; onBack: () => void; onReady: (address: string) => void }) {
  const [strength, setStrength] = useState(0);
  return (
    <div className="screen">
      <SubHeader title="Choose a password" onBack={onBack} step={step} />
      <Dawn rise={0.65 + strength * 0.35} from={0.65} />
      <div className="content">
        <p>It unlocks the wallet in this browser and encrypts your keys. If you forget it, you need your recovery phrase or key.</p>
        <NewPassword
          action={secret.secretKey || !secret.scheme ? "Import wallet" : "Create wallet"}
          onStrength={setStrength}
          onSubmit={async (password) => {
            const snap = await bg<Snapshot>({ type: "createVault", password, walletName: "Wallet 1", ...secret });
            onReady(snap.pub.active!.pubkey);
          }}
        />
      </div>
    </div>
  );
}

function Ready({ address, imported }: { address: string; imported: boolean }) {
  const { refresh } = useStore();
  const copy = useCopy();
  const open = async (route: string) => {
    location.hash = route;
    await refresh();
  };
  return (
    <div className="screen gate ready">
      <Sunrise rise={2} from={1} />
      <div className="content">
        <h1>{imported ? "Your wallet is back" : "Your wallet is ready"}</h1>
        <button type="button" className="ready-account" onClick={() => void copy(address, "Address copied")} aria-label="Copy your address">
          <Avatar pubkey={address} size={40} />
          <span>
            <strong>Account 1</strong>
            <span className="mono">{truncateAddress(address)}</span>
          </span>
          <IconCopy size={16} />
        </button>
        <ul className="ready-next">
          {inTab() && (
            <li>
              <IconPuzzle />
              <span>Click the puzzle piece in the toolbar and pin SOLWALL, so it is one click away.</span>
            </li>
          )}
          {!imported && (
            <li>
              <IconReceive />
              <span>Send a little SOL to this address first. Every transaction costs a small fee in SOL.</span>
            </li>
          )}
        </ul>
        <Btn onClick={() => void open("/")}>Open wallet</Btn>
        {!imported && (
          <Btn variant="plain" onClick={() => void open("/receive")}>
            Show address and QR code
          </Btn>
        )}
      </div>
    </div>
  );
}
