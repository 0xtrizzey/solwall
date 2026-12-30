import { useState } from "react";
import { newMnemonic } from "../../lib/keyring";
import { truncateAddress } from "../../lib/format";
import type { AccountMeta, Snapshot, WalletMeta } from "../../lib/types";
import { bg } from "../bg";
import { Avatar, Btn, Check, Field, FullAddress, Note, Sheet, SubHeader, useAction } from "../components";
import { IconCheck, IconCopy, IconKey, IconMore, IconPencil, IconPhrase, IconPlus, IconTrash } from "../icons";
import { ImportForm, Phrase } from "../secrets";
import { useCopy } from "../store";

type Panel =
  | { id: "add" | "create" | "import" }
  | { id: "account" | "rename-account" | "key"; wallet: WalletMeta; account: AccountMeta }
  | { id: "wallet" | "rename-wallet" | "phrase" | "remove"; wallet: WalletMeta };

export function Accounts({ snap, nav }: { snap: Snapshot; nav: (r: string) => void }) {
  const { busy, run } = useAction();
  const [panel, setPanel] = useState<Panel | null>(null);
  const close = () => setPanel(null);
  const active = snap.pub.active!.pubkey;

  return (
    <div className="screen">
      <SubHeader title="Accounts" onBack={() => nav("/")} />
      <div className="main">
        {snap.pub.wallets.map((w) => (
          <section key={w.id} className="group">
            <header>
              <h2>{w.name}</h2>
              <button type="button" className="icon-btn" aria-label={`Options for ${w.name}`} onClick={() => setPanel({ id: "wallet", wallet: w })}>
                <IconMore />
              </button>
            </header>
            <div className="card">
            {w.accounts.map((a) => (
              <div key={a.pubkey} className={`row split ${a.pubkey === active ? "current" : ""}`}>
                <button
                  type="button"
                  className="row-main"
                  aria-current={a.pubkey === active || undefined}
                  disabled={busy}
                  onClick={async () => {
                    if (a.pubkey === active || (await run(() => bg({ type: "setActive", walletId: w.id, pubkey: a.pubkey })))) nav("/");
                  }}
                >
                  <Avatar pubkey={a.pubkey} />
                  <span className="row-mid">
                    <span className="row-title">{a.name}</span>
                    <span className="row-sub">{truncateAddress(a.pubkey, 6)}</span>
                  </span>
                  {a.pubkey === active && <IconCheck />}
                </button>
                <button type="button" className="icon-btn" aria-label={`Options for ${a.name}`} onClick={() => setPanel({ id: "account", wallet: w, account: a })}>
                  <IconMore />
                </button>
              </div>
            ))}
            </div>
          </section>
        ))}
      </div>
      <footer className="bar">
        <Btn variant="plain" onClick={() => setPanel({ id: "add" })}>
          <IconPlus /> Add account or wallet
        </Btn>
      </footer>

      {panel?.id === "add" && (
        <Sheet title="Add" onClose={close}>
          {snap.pub.wallets
            .filter((w) => w.type === "mnemonic")
            .map((w) => (
              <MenuItem
                key={w.id}
                icon={<IconPlus />}
                title={`New account in ${w.name}`}
                sub="Covered by the backup you already have"
                onClick={async () => {
                  if (await run(() => bg({ type: "addAccount", walletId: w.id }), "Account added")) close();
                }}
              />
            ))}
          <MenuItem icon={<IconPhrase />} title="New wallet" sub="With its own recovery phrase" onClick={() => setPanel({ id: "create" })} />
          <MenuItem icon={<IconKey />} title="Import a wallet" sub="Recovery phrase or private key" onClick={() => setPanel({ id: "import" })} />
        </Sheet>
      )}
      {panel?.id === "create" && <CreateSheet name={`Wallet ${snap.pub.wallets.length + 1}`} onClose={close} />}
      {panel?.id === "import" && (
        <Sheet title="Import a wallet" onClose={close}>
          <ImportForm
            action="Import wallet"
            busy={busy}
            onSubmit={async (s) => {
              const name = s.secretKey ? "Imported key" : `Wallet ${snap.pub.wallets.length + 1}`;
              const ok = await run(
                () => bg(s.secretKey ? { type: "importPrivateKey", secretKey: s.secretKey, name } : { type: "addMnemonicWallet", mnemonic: s.mnemonic!, name, scheme: s.scheme }),
                "Wallet imported",
              );
              if (ok) close();
            }}
          />
        </Sheet>
      )}

      {panel?.id === "account" && <AccountMenu {...panel} setPanel={setPanel} onClose={close} />}
      {panel?.id === "wallet" && (
        <Sheet title={panel.wallet.name} onClose={close}>
          {panel.wallet.type === "mnemonic" && (
            <MenuItem icon={<IconPhrase />} title="Show recovery phrase" sub="To write down a backup" onClick={() => setPanel({ ...panel, id: "phrase" })} />
          )}
          <MenuItem icon={<IconPencil />} title="Rename" onClick={() => setPanel({ ...panel, id: "rename-wallet" })} />
          {snap.pub.wallets.length > 1 && <MenuItem icon={<IconTrash />} title="Remove from this browser" danger onClick={() => setPanel({ ...panel, id: "remove" })} />}
        </Sheet>
      )}
      {(panel?.id === "rename-account" || panel?.id === "rename-wallet") && <RenameSheet panel={panel} onClose={close} />}
      {(panel?.id === "key" || panel?.id === "phrase") && <RevealSheet panel={panel} onClose={close} />}
      {panel?.id === "remove" && <RemoveSheet wallet={panel.wallet} onClose={close} />}
    </div>
  );
}

export function MenuItem({ icon, title, sub, danger, onClick }: { icon: React.ReactNode; title: string; sub?: string; danger?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`row menu ${danger ? "error" : ""}`} onClick={onClick}>
      {icon}
      <span className="row-mid">
        <span className="row-title">{title}</span>
        {sub && <span className="row-sub">{sub}</span>}
      </span>
    </button>
  );
}

function AccountMenu({ wallet, account, setPanel, onClose }: { wallet: WalletMeta; account: AccountMeta; setPanel: (p: Panel) => void; onClose: () => void }) {
  return (
    <Sheet title={account.name} onClose={onClose}>
      <FullAddress address={account.pubkey} />
      <MenuItem icon={<IconPencil />} title="Rename" onClick={() => setPanel({ id: "rename-account", wallet, account })} />
      <MenuItem icon={<IconKey />} title="Show private key" sub="Gives full control over this account" onClick={() => setPanel({ id: "key", wallet, account })} />
    </Sheet>
  );
}

function CreateSheet({ name, onClose }: { name: string; onClose: () => void }) {
  const [mnemonic] = useState(() => newMnemonic(12));
  const [seen, setSeen] = useState(false);
  const [saved, setSaved] = useState(false);
  const { busy, run } = useAction();
  return (
    <Sheet title="New recovery phrase" onClose={onClose}>
      <p className="muted">Have paper ready. If this window closes before you finish, start again with a new phrase.</p>
      <Phrase mnemonic={mnemonic} onReveal={() => setSeen(true)} />
      <Check checked={saved} onChange={setSaved}>
        I wrote down all 12 words in order
      </Check>
      <Btn
        disabled={!seen || !saved}
        loading={busy}
        onClick={async () => {
          if (await run(() => bg({ type: "addMnemonicWallet", mnemonic, name, scheme: "bip44-change" }), "Wallet created")) onClose();
        }}
      >
        Create wallet
      </Btn>
    </Sheet>
  );
}

function RenameSheet({ panel, onClose }: { panel: Extract<Panel, { id: "rename-account" | "rename-wallet" | "account" | "wallet" | "key" | "phrase" | "remove" }>; onClose: () => void }) {
  const account = "account" in panel ? panel.account : null;
  const [name, setName] = useState(account?.name ?? panel.wallet.name);
  const { busy, run } = useAction();
  return (
    <Sheet title={account ? "Rename account" : "Rename wallet"} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const walletId = panel.wallet.id;
          const ok = await run(() => bg(account ? { type: "renameAccount", walletId, pubkey: account.pubkey, name } : { type: "renameWallet", walletId, name }), "Name saved");
          if (ok) onClose();
        }}
      >
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} autoFocus />
        <Btn type="submit" disabled={!name.trim()} loading={busy}>
          Save name
        </Btn>
      </form>
    </Sheet>
  );
}

function RevealSheet({ panel, onClose }: { panel: Extract<Panel, { wallet: WalletMeta }>; onClose: () => void }) {
  const account = "account" in panel ? panel.account : null;
  const what = account ? "private key" : "recovery phrase";
  const [pw, setPw] = useState("");
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const copy = useCopy();

  const reveal = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const walletId = panel.wallet.id;
      setSecret(
        account
          ? (await bg<{ secretKey: string }>({ type: "revealPrivateKey", walletId, pubkey: account.pubkey, password: pw })).secretKey
          : (await bg<{ mnemonic: string }>({ type: "revealMnemonic", walletId, password: pw })).mnemonic,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setPw("");
    }
  };

  return (
    <Sheet title={account ? `Private key of ${account.name}` : `Recovery phrase of ${panel.wallet.name}`} onClose={onClose}>
      {secret == null ? (
        <form onSubmit={reveal}>
          <Note tone="danger">
            Whoever sees the {what} can take everything. If someone asked you to open this page, they are trying to rob you.
          </Note>
          <Field label="Password" type="password" value={pw} onChange={(e) => setPw(e.target.value)} error={error} autoFocus autoComplete="current-password" />
          <Btn type="submit" loading={busy} disabled={!pw}>
            Show {what}
          </Btn>
        </form>
      ) : account ? (
        <>
          <pre className="message">{secret}</pre>
          <Btn variant="plain" onClick={() => void copy(secret, "Copied. Clear the clipboard after pasting.", true)}>
            <IconCopy /> Copy private key
          </Btn>
        </>
      ) : (
        <Phrase mnemonic={secret} />
      )}
    </Sheet>
  );
}

function RemoveSheet({ wallet, onClose }: { wallet: WalletMeta; onClose: () => void }) {
  const [pw, setPw] = useState("");
  const { busy, run } = useAction();
  return (
    <Sheet title={`Remove ${wallet.name}`} onClose={onClose}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => bg({ type: "removeWallet", walletId: wallet.id, password: pw }), "Wallet removed")) onClose();
        }}
      >
        <Note tone="danger">
          You can only get {wallet.name} back with its {wallet.type === "mnemonic" ? "recovery phrase" : "private key"}. Make sure you have it before you go on.
        </Note>
        <Field label="Password" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus autoComplete="current-password" />
        <Btn type="submit" variant="danger" disabled={!pw} loading={busy}>
          Remove wallet
        </Btn>
      </form>
    </Sheet>
  );
}
