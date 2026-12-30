import type { Snapshot } from "../../lib/types";
import { Btn, FullAddress, SubHeader } from "../components";
import { IconCopy } from "../icons";
import { QrCode } from "../qr";
import { useCopy } from "../store";

export function Receive({ snap, nav }: { snap: Snapshot; nav: (r: string) => void }) {
  const copy = useCopy();
  const { pubkey } = snap.pub.active!;
  const account = snap.pub.wallets.flatMap((w) => w.accounts).find((a) => a.pubkey === pubkey);
  return (
    <div className="screen">
      <SubHeader title={`Receive to ${account?.name ?? "this account"}`} onBack={() => nav("/")} />
      <div className="content receive">
        <div className="qr-card">
          <QrCode value={pubkey} size={208} />
        </div>
        <FullAddress address={pubkey} />
        <p className="muted">
          For SOL and tokens on Solana{["devnet", "testnet"].includes(snap.pub.network) ? ` (${snap.pub.network})` : ""} only. Coins sent from another chain, such as Ethereum, are lost.
        </p>
      </div>
      <footer className="bar">
        <Btn onClick={() => void copy(pubkey, "Address copied")}>
          <IconCopy /> Copy address
        </Btn>
      </footer>
    </div>
  );
}
