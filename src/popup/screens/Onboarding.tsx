import { useMemo, useState } from "react";
import { newMnemonic } from "../../lib/keyring";
import type { Snapshot } from "../../lib/types";
import { bg } from "../bg";
import { Btn, Check, Note, Sheet, SubHeader } from "../components";
import { ImportForm, NewPassword, Phrase, type Secret } from "../secrets";
import { useStore } from "../store";
import { Sunrise } from "../sunrise";

const inTab = () => document.documentElement.classList.contains("window");

export function Onboarding({ route, nav }: { route: string; nav: (r: string) => void }) {
  // The toolbar popup closes as soon as you click elsewhere, for example to write
  // the phrase down, and would lose it. So setup runs in its own tab.
  const start = (path: "/create" | "/import") => {
    if (inTab() || !chrome.tabs?.create) return nav(path);
    void chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html?tab=1#${path}`) });
    window.close();
  };
  if (route === "/create") return <Create onBack={() => nav("/")} />;
  if (route === "/import") return <Import onBack={() => nav("/")} />;
  return <Welcome onStart={start} />;
}

function Welcome({ onStart }: { onStart: (p: "/create" | "/import") => void }) {
  const [terms, setTerms] = useState(false);
  return (
    <div className="screen gate">
      <Sunrise />
      <div className="content">
        <h1>A Solana wallet that stays on your computer</h1>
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

function Create({ onBack }: { onBack: () => void }) {
  const [mnemonic] = useState(() => newMnemonic(12));
  const [step, setStep] = useState<"phrase" | "check" | "password">("phrase");
  const [seen, setSeen] = useState(false);
  const [saved, setSaved] = useState(false);

  if (step === "phrase") {
    return (
      <div className="screen">
        <SubHeader title="Write down your recovery phrase" onBack={onBack} />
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
  return <PasswordStep secret={{ mnemonic, scheme: "bip44-change" }} onBack={() => setStep("phrase")} />;
}

function Quiz({ mnemonic, onBack, onDone }: { mnemonic: string; onBack: () => void; onDone: () => void }) {
  const words = mnemonic.split(" ");
  const questions = useMemo(() => {
    const picks = shuffle(words.map((_, i) => i)).slice(0, 3).sort((a, b) => a - b);
    return picks.map((i) => ({ i, options: shuffle([words[i], ...shuffle([...new Set(words)].filter((w) => w !== words[i])).slice(0, 3)]) }));
  }, [mnemonic]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const wrong = questions.some((q) => answers[q.i] && answers[q.i] !== words[q.i]);
  const right = questions.every((q) => answers[q.i] === words[q.i]);
  return (
    <div className="screen">
      <SubHeader title="Check your notes" onBack={onBack} />
      <div className="content">
        {questions.map((q) => (
          <fieldset key={q.i} className="choices pairs">
            <legend>Word {q.i + 1}</legend>
            {q.options.map((o) => (
              <label key={o} className="mono">
                <input type="radio" name={`w${q.i}`} checked={answers[q.i] === o} onChange={() => setAnswers((a) => ({ ...a, [q.i]: o }))} />
                {o}
              </label>
            ))}
          </fieldset>
        ))}
        {wrong && <Note tone="warn">At least one word doesn't match. Compare with your notes, or go back and look at the phrase again.</Note>}
      </div>
      <footer className="bar">
        <Btn disabled={!right} onClick={onDone}>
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

function Import({ onBack }: { onBack: () => void }) {
  const [secret, setSecret] = useState<Secret | null>(null);
  if (secret) return <PasswordStep secret={secret} onBack={() => setSecret(null)} />;
  return (
    <div className="screen">
      <SubHeader title="Import a wallet" onBack={onBack} />
      <div className="content">
        <ImportForm action="Continue" onSubmit={setSecret} />
        <p className="muted">Only enter it here. No support person, website or giveaway ever needs your phrase.</p>
      </div>
    </div>
  );
}

function PasswordStep({ secret, onBack }: { secret: Secret; onBack: () => void }) {
  const { refresh, toast } = useStore();
  return (
    <div className="screen">
      <SubHeader title="Choose a password" onBack={onBack} />
      <div className="content">
        <p>It unlocks the wallet in this browser and encrypts your keys. If you forget it, you need your recovery phrase or key.</p>
        <NewPassword
          action={secret.secretKey || !secret.scheme ? "Import wallet" : "Create wallet"}
          onSubmit={async (password) => {
            await bg<Snapshot>({ type: "createVault", password, walletName: "Wallet 1", ...secret });
            location.hash = "/";
            await refresh();
            toast(inTab() ? "Wallet ready. Open it from the toolbar next time." : "Wallet ready", "success");
          }}
        />
      </div>
    </div>
  );
}
