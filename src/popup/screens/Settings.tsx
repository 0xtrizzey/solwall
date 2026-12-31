import { useState } from "react";
import { FIAT_CURRENCIES } from "../../lib/prices";
import { AUTO_LOCK_MINUTES, NETWORKS, type NetworkId, type Snapshot } from "../../lib/types";
import { parseRpcUrl } from "../../lib/rpc";
import { parseAddress } from "../../lib/recipient";
import { truncateAddress } from "../../lib/format";
import { bg } from "../bg";
import { Btn, Field, FullAddress, Group, Sheet, useAction } from "../components";
import { IconChevronR, IconCoins, IconContacts, IconGlobe, IconHeart, IconKey, IconLink, IconLock, IconTimer, IconTrash } from "../icons";
import { QrCode } from "../qr";
import { NewPassword } from "../secrets";
import { useStore } from "../store";
import { ResetSheet } from "./Unlock";

type Panel = "network" | "currency" | "lock" | "sites" | "contacts" | "password" | "donate" | "reset";

const DONATE = [
  { coin: "Solana (SOL)", address: "gAJ9YBNnNrevtKDi2aFw2WiPWR93KhftCvJWV2Q8qEQ" },
  { coin: "Monero (XMR)", address: "88YUhLmDGqgJbFBHVaSsywVZ6B5HBHUKuhx2tvx8iQWyLJ3EgtRXkxCjVV8M5t64akf6HAGUzhuCGBgtBqDjQwMjM4FFPon" },
];
const minutes = (m: number) => (m < 60 ? `${m} minutes` : m === 60 ? "1 hour" : `${m / 60} hours`);

export function Settings({ snap, nav, open }: { snap: Snapshot; nav: (r: string) => void; open: string | null }) {
  const { refresh } = useStore();
  const { run } = useAction();
  const [panel, setPanel] = useState<Panel | null>(open === "network" ? "network" : null);
  const close = () => setPanel(null);
  const { pub } = snap;
  const sites = Object.entries(snap.connectedSites ?? {});
  const contacts = snap.addressBook ?? [];

  return (
    <>
      <header className="page-head">
        <h1>Settings</h1>
        <Btn
          small
          variant="plain"
          onClick={async () => {
            await bg({ type: "lock" });
            nav("/");
            await refresh();
          }}
        >
          <IconLock size={16} /> Lock now
        </Btn>
      </header>
      <Group title="Security">
        <Item icon={<IconTimer />} title="Lock when idle" value={minutes(pub.autoLockMinutes)} onClick={() => setPanel("lock")} />
        <Item icon={<IconLink />} title="Connected sites" value={sites.length ? String(sites.length) : "None"} onClick={() => setPanel("sites")} />
        <Item icon={<IconKey />} title="Change password" onClick={() => setPanel("password")} />
      </Group>
      <Group title="Wallet">
        <Item icon={<IconContacts />} title="Contacts" value={contacts.length ? String(contacts.length) : "None"} onClick={() => setPanel("contacts")} />
        <Item icon={<IconGlobe />} title="Network" value={pub.network === "custom" ? "Own server" : NETWORKS[pub.network].label} onClick={() => setPanel("network")} />
        <Item icon={<IconCoins />} title="Currency" value={pub.fiat} onClick={() => setPanel("currency")} />
      </Group>
      <Group>
        <Item icon={<IconHeart />} title="Donate" onClick={() => setPanel("donate")} />
        <Item icon={<IconTrash />} title="Erase this wallet" danger onClick={() => setPanel("reset")} />
      </Group>
      <p className="footnote">Version {__VERSION__}, open source under the MIT license</p>

      {panel === "network" && <NetworkSheet snap={snap} onClose={close} />}
      {panel === "currency" && (
        <Sheet title="Show values in" onClose={close}>
          <Options
            name="currency"
            grid
            value={pub.fiat}
            options={FIAT_CURRENCIES.map((c) => [c, c])}
            onPick={async (fiat) => {
              if (await run(() => bg({ type: "setFiat", fiat }))) close();
            }}
          />
        </Sheet>
      )}
      {panel === "lock" && (
        <Sheet title="Lock when idle for" onClose={close}>
          <Options
            name="lock"
            value={String(pub.autoLockMinutes)}
            options={AUTO_LOCK_MINUTES.map((m) => [String(m), minutes(m)])}
            onPick={async (m) => {
              if (await run(() => bg({ type: "setAutoLock", minutes: Number(m) }))) close();
            }}
          />
          <p className="muted">Closing the browser locks the wallet too.</p>
        </Sheet>
      )}
      {panel === "sites" && (
        <Sheet title="Connected sites" onClose={close}>
          {sites.length === 0 && <p className="muted">Sites you connect to appear here, and you can disconnect them again.</p>}
          {sites.map(([origin, site]) => (
            <div key={origin} className="row">
              <span className="row-mid">
                <span className="row-title">{new URL(origin).host}</span>
                <span className="row-sub">
                  Sees {pub.wallets.flatMap((w) => w.accounts).find((a) => a.pubkey === site.pubkey)?.name ?? truncateAddress(site.pubkey)}
                </span>
              </span>
              <Btn small variant="plain" onClick={() => void run(() => bg({ type: "revokeSite", origin }), "Disconnected")}>
                Disconnect
              </Btn>
            </div>
          ))}
        </Sheet>
      )}
      {panel === "contacts" && <ContactsSheet snap={snap} onClose={close} />}
      {panel === "password" && <PasswordSheet onClose={close} />}
      {panel === "donate" && (
        <Sheet title="Donate" onClose={close}>
          <p className="muted">SOLWALL is free and earns nothing on swaps. Donations pay for its development.</p>
          {DONATE.map((d) => (
            <section key={d.coin} className="donate">
              <h3>{d.coin}</h3>
              <div className="qr-card">
                <QrCode value={d.address} size={152} />
              </div>
              <FullAddress address={d.address} />
            </section>
          ))}
        </Sheet>
      )}
      {panel === "reset" && <ResetSheet onClose={close} />}
    </>
  );
}

function Item({ icon, title, value, danger, onClick }: { icon: React.ReactNode; title: string; value?: string; danger?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`row menu ${danger ? "error" : ""}`} onClick={onClick}>
      {icon}
      <span className="row-mid row-title">{title}</span>
      {value && <span className="row-sub">{value}</span>}
      <IconChevronR size={16} />
    </button>
  );
}

function Options({ name, value, options, grid, onPick }: { name: string; value: string; options: [string, string][]; grid?: boolean; onPick: (v: string) => void }) {
  return (
    <div className={`choices ${grid ? "" : "stacked"}`} role="radiogroup">
      {options.map(([v, label]) => (
        <label key={v}>
          <input type="radio" name={name} checked={v === value} onChange={() => onPick(v)} />
          {label}
        </label>
      ))}
    </div>
  );
}

function NetworkSheet({ snap, onClose }: { snap: Snapshot; onClose: () => void }) {
  const { pub } = snap;
  const [choice, setChoice] = useState<NetworkId>(pub.network);
  const [url, setUrl] = useState(pub.customRpcUrl);
  const [error, setError] = useState<string | null>(null);
  const { busy, run } = useAction();
  const pick = async (network: NetworkId, customRpcUrl?: string) => {
    if (await run(() => bg({ type: "setNetwork", network, customRpcUrl }), "Network changed")) onClose();
  };
  return (
    <Sheet title="Network" onClose={onClose}>
      <Options
        name="network"
        value={choice}
        options={[
          ["mainnet-beta", "Mainnet, free server"],
          ["custom", "My own server address"],
          ["devnet", "Devnet, for testing"],
          ["testnet", "Testnet, for testing"],
        ]}
        onPick={(v) => {
          setChoice(v as NetworkId);
          if (v !== "custom") void pick(v as NetworkId);
        }}
      />
      {choice === "custom" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!parseRpcUrl(url)) return setError("Enter an https:// address. http:// works only for localhost.");
            void pick("custom", url);
          }}
        >
          <Field
            label="Server address (RPC URL)"
            mono
            placeholder="https://"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setError(null);
            }}
            error={error}
            hint="Services like Helius or QuickNode give you one. It then also lists unknown tokens, collectibles and full history."
            autoFocus
          />
          <Btn type="submit" loading={busy} disabled={!url.trim()}>
            Use this server
          </Btn>
        </form>
      )}
      <p className="muted">The server sees your IP address and which addresses you look up.</p>
    </Sheet>
  );
}

function ContactsSheet({ snap, onClose }: { snap: Snapshot; onClose: () => void }) {
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const { busy, run } = useAction();
  const valid = parseAddress(address) !== null;
  return (
    <Sheet title="Contacts" onClose={onClose}>
      {(snap.addressBook ?? []).map((c) => (
        <div key={c.address} className="row">
          <span className="row-mid">
            <span className="row-title">{c.name}</span>
            <span className="row-sub">{truncateAddress(c.address, 8)}</span>
          </span>
          <button type="button" className="icon-btn" aria-label={`Delete ${c.name}`} onClick={() => void run(() => bg({ type: "removeAddress", address: c.address }), `${c.name} deleted`)}>
            <IconTrash />
          </button>
        </div>
      ))}
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (await run(() => bg({ type: "addAddress", address, name }), "Contact saved")) {
            setName("");
            setAddress("");
          }
        }}
      >
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={32} />
        <Field label="Solana address" mono value={address} onChange={(e) => setAddress(e.target.value)} error={address.trim() && !valid ? "That's not a Solana address." : null} />
        <Btn type="submit" disabled={!valid || !name.trim()} loading={busy}>
          Save contact
        </Btn>
      </form>
    </Sheet>
  );
}

function PasswordSheet({ onClose }: { onClose: () => void }) {
  const { refresh, toast } = useStore();
  const [old, setOld] = useState("");
  return (
    <Sheet title="Change password" onClose={onClose}>
      <NewPassword
        action="Change password"
        before={<Field label="Current password" type="password" autoComplete="current-password" value={old} onChange={(e) => setOld(e.target.value)} autoFocus />}
        onSubmit={async (newPassword) => {
          await bg({ type: "changePassword", oldPassword: old, newPassword });
          await refresh();
          toast("Password changed", "success");
          onClose();
        }}
      />
    </Sheet>
  );
}
