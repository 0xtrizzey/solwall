import { Component, useEffect, type ReactNode } from "react";
import { truncateAddress } from "../lib/format";
import type { Snapshot } from "../lib/types";
import { bg } from "./bg";
import { Avatar, Btn, Empty, ToastHost } from "./components";
import { IconChevronD, IconCopy, IconHistory, IconImage, IconSettings, IconWallet, Logo } from "./icons";
import { useCopy, useRoute, useStore } from "./store";
import { Accounts } from "./screens/Accounts";
import { Activity } from "./screens/Activity";
import { Approval } from "./screens/Approval";
import { Collectibles } from "./screens/Collectibles";
import { Home } from "./screens/Home";
import { Onboarding } from "./screens/Onboarding";
import { Receive } from "./screens/Receive";
import { Send } from "./screens/Send";
import { Settings } from "./screens/Settings";
import { Swap } from "./screens/Swap";
import { Unlock } from "./screens/Unlock";

const TABS = [
  { path: "/", label: "Wallet", Icon: IconWallet },
  { path: "/activity", label: "Activity", Icon: IconHistory },
  { path: "/collectibles", label: "Collectibles", Icon: IconImage },
  { path: "/settings", label: "Settings", Icon: IconSettings },
];

export function App() {
  // Real input keeps the wallet unlocked; background traffic does not.
  useEffect(() => {
    let last = 0;
    const ping = () => {
      if (Date.now() - last < 30_000) return;
      last = Date.now();
      bg({ type: "heartbeat" }).catch(() => {});
    };
    window.addEventListener("pointermove", ping);
    window.addEventListener("keydown", ping);
    return () => {
      window.removeEventListener("pointermove", ping);
      window.removeEventListener("keydown", ping);
    };
  }, []);

  return (
    <>
      <Rescue>
        <Screen />
      </Rescue>
      <ToastHost />
    </>
  );
}

/** A bug in one screen must not leave a blank wallet, least of all after sending. */
class Rescue extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="screen">
        <Empty
          title="This screen stopped working"
          action={
            <Btn
              onClick={() => {
                location.hash = "/";
                location.reload();
              }}
            >
              Reload wallet
            </Btn>
          }
        >
          Your funds and keys are not affected. If you were sending something, check Activity before you send it again.
        </Empty>
      </div>
    );
  }
}

function Screen() {
  const { snap } = useStore();
  const [route, nav] = useRoute();
  const [path, search] = route.split("?");
  const query = new URLSearchParams(search ?? "");

  if (!snap) {
    return (
      <div className="screen splash">
        <Logo size={48} />
      </div>
    );
  }
  const approval = path.startsWith("/approve/") ? path.slice("/approve/".length) : null;
  if (!snap.hasVault) return <Onboarding route={path} nav={nav} />;
  if (snap.locked || !snap.pub.active) return <Unlock reason={approval ? "Unlock to see what the website is asking for." : undefined} />;
  if (approval) return <Approval key={approval} snap={snap} id={approval} />;

  // Remount on account change so no screen keeps the previous account's state.
  const key = `${snap.pub.active.pubkey}|${snap.pub.network}`;
  if (path === "/send") return <Send key={key} snap={snap} nav={nav} query={query} />;
  if (path === "/receive") return <Receive snap={snap} nav={nav} />;
  if (path === "/swap") return <Swap key={key} snap={snap} nav={nav} query={query} />;
  if (path === "/accounts") return <Accounts snap={snap} nav={nav} />;

  const tab = TABS.find((t) => t.path === path) ?? TABS[0];
  const account = (network: string | null) => <AccountButton snap={snap} nav={nav} network={network} />;
  return (
    <div className="screen">
      <main className="main">
        {tab.path === "/" && <Home key={key} snap={snap} nav={nav} header={account} />}
        {tab.path === "/activity" && <Activity key={key} snap={snap} nav={nav} />}
        {tab.path === "/collectibles" && <Collectibles key={key} snap={snap} />}
        {tab.path === "/settings" && <Settings snap={snap} nav={nav} open={query.get("open")} />}
      </main>
      <nav className="tabs" aria-label="Main">
        {TABS.map(({ path: p, label, Icon }) => (
          <button type="button" key={p} aria-current={p === tab.path ? "page" : undefined} onClick={() => nav(p)}>
            <Icon size={22} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function AccountButton({ snap, nav, network }: { snap: Snapshot; nav: (r: string) => void; network: string | null }) {
  const copy = useCopy();
  const active = snap.pub.active!;
  const account = snap.pub.wallets.find((w) => w.id === active.walletId)?.accounts.find((a) => a.pubkey === active.pubkey);
  return (
    <div className="account-bar">
      <button type="button" onClick={() => nav("/accounts")} aria-label={`${account?.name}, switch account`}>
        <Avatar pubkey={active.pubkey} size={32} />
        <strong>{account?.name}</strong>
        <IconChevronD size={16} />
      </button>
      {network && <span className="network">{network}</span>}
      <button type="button" className="chip address-chip" onClick={() => void copy(active.pubkey, "Address copied")} aria-label="Copy address">
        {truncateAddress(active.pubkey)} <IconCopy size={14} />
      </button>
    </div>
  );
}
