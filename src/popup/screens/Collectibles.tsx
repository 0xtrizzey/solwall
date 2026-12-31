import { useEffect, useState } from "react";
import { truncateAddress } from "../../lib/format";
import { makeConnection } from "../../lib/rpc";
import { cleanLabel } from "../../lib/text";
import { fetchOnchainMeta } from "../../lib/tokens";
import type { Snapshot } from "../../lib/types";
import { usePortfolio } from "../balances";
import { Btn, Empty, SkeletonRows } from "../components";
import { IconImage } from "../icons";

/** https only. ipfs:// and ar:// go through a public gateway. */
function webUrl(uri: unknown): string | null {
  if (typeof uri !== "string" || uri.length > 512) return null;
  const s = uri.replace(/^ipfs:\/\/(ipfs\/)?/, "https://ipfs.io/ipfs/").replace(/^ar:\/\//, "https://arweave.net/");
  try {
    return new URL(s).protocol === "https:" ? s : null;
  } catch {
    return null;
  }
}

export function Collectibles({ snap }: { snap: Snapshot }) {
  const { portfolio } = usePortfolio(snap.pub.active!.pubkey, snap.pub.network, snap.pub.customRpcUrl);
  const limited = portfolio.status === "ready" && portfolio.tokens !== "all";
  return (
    <>
      <header className="page-head">
        <h1>Collectibles</h1>
      </header>
      {portfolio.status === "loading" && <SkeletonRows count={2} />}
      {portfolio.status !== "loading" && portfolio.nfts.length === 0 && (
        <Empty title={limited || portfolio.status === "error" ? "Collectibles not available" : "No collectibles"}>
          {limited || portfolio.status === "error"
            ? "The free network server doesn't list them. Add your own server under Settings, Network."
            : "NFTs in this account show up here."}
        </Empty>
      )}
      {portfolio.nfts.length > 0 && (
        <>
          <div className="nfts">
            {portfolio.nfts.slice(0, 48).map((n) => (
              <Nft key={n.ata} mint={n.mint} snap={snap} />
            ))}
          </div>
          <p className="footnote">Pictures load only when you ask for them, because the server behind a picture sees your IP address. Anyone can send you an NFT, so don't follow links in them.</p>
        </>
      )}
    </>
  );
}

function Nft({ mint, snap }: { mint: string; snap: Snapshot }) {
  const [meta, setMeta] = useState<{ name: string; uri: string } | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  useEffect(() => {
    let live = true;
    // Name and link come from the Solana server already in use; no new party.
    void fetchOnchainMeta(makeConnection(snap.pub.network, snap.pub.customRpcUrl), mint).then((m) => live && setMeta(m));
    return () => {
      live = false;
    };
  }, [mint]);

  const load = async () => {
    setState("loading");
    try {
      const url = webUrl(meta?.uri);
      if (!url) throw new Error("no link");
      const res = await fetch(url, { signal: AbortSignal.timeout(8000), referrerPolicy: "no-referrer", credentials: "omit" });
      const src = webUrl((await res.json())?.image);
      if (!src) throw new Error("no image");
      setImage(src);
    } catch {
      setState("failed");
    }
  };
  const name = cleanLabel(meta?.name) || truncateAddress(mint);
  return (
    <figure>
      {image ? (
        <img src={image} alt={name} referrerPolicy="no-referrer" onError={() => (setImage(null), setState("failed"))} />
      ) : (
        <div className="nft-blank">
          {state === "failed" ? (
            <span className="muted">No picture</span>
          ) : meta?.uri ? (
            <Btn small variant="plain" loading={state === "loading"} onClick={() => void load()}>
              Load picture
            </Btn>
          ) : (
            <IconImage />
          )}
        </div>
      )}
      <figcaption>{name}</figcaption>
    </figure>
  );
}
