import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import { formatChange } from "../lib/format";
import { KNOWN_TOKENS } from "../lib/tokens";
import type { Asset } from "./balances";
import { IconBack, IconCheck, IconChevronD, IconClose, IconCopy, IconInfo, IconWarning } from "./icons";
import { useCopy, useStore } from "./store";
import jup from "./tokens/jup.svg";
import msol from "./tokens/msol.svg";
import pyth from "./tokens/pyth.svg";
import ray from "./tokens/ray.svg";
import sol from "./tokens/sol.svg";
import usdc from "./tokens/usdc.svg";
import usdt from "./tokens/usdt.svg";

interface BtnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "plain" | "danger";
  small?: boolean;
  loading?: boolean;
}

export function Btn({ variant = "primary", small, loading, children, disabled, ...rest }: BtnProps) {
  return (
    <button type="button" className={`btn btn-${variant} ${small ? "btn-small" : ""}`} disabled={disabled || loading} aria-busy={loading} {...rest}>
      {loading && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string | null;
  trailing?: ReactNode;
  mono?: boolean;
}

export function Field({ label, hint, error, trailing, mono, ...rest }: FieldProps) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className={`field-box ${error ? "invalid" : ""} ${mono ? "mono" : ""}`}>
        <input id={id} aria-invalid={!!error} aria-describedby={`${id}-msg`} spellCheck={false} autoComplete="off" {...rest} />
        {trailing}
      </div>
      <p id={`${id}-msg`} className={`field-msg ${error ? "error" : ""}`} aria-live="polite">
        {error ?? hint}
      </p>
    </div>
  );
}

/**
 * Bottom sheet on the native <dialog>: focus stays inside, Escape closes, the
 * page behind is inert. The browser does it, so no focus-trap code.
 */
export function Sheet({ onClose, title, children }: { onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
    >
      <div className="sheet-inner">
        <header className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <IconClose />
          </button>
        </header>
        <div className="sheet-body">{children}</div>
      </div>
    </dialog>
  );
}

export function ToastHost() {
  const { toasts } = useStore();
  const ref = useRef<HTMLDivElement>(null);
  // An open dialog sits in the top layer; a popover opened later sits above it.
  useEffect(() => {
    const el = ref.current!;
    if (el.matches(":popover-open")) el.hidePopover();
    if (toasts.length) el.showPopover();
  }, [toasts]);
  return (
    <div ref={ref} popover="manual" className="toasts" role="status">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === "error" ? <IconWarning size={16} /> : <IconCheck size={16} />}
          {t.message}
        </div>
      ))}
    </div>
  );
}

export function Note({ tone = "info", children }: { tone?: "info" | "warn" | "danger"; children: ReactNode }) {
  return (
    <div className={`note ${tone}`} role={tone === "danger" ? "alert" : undefined}>
      {tone === "info" ? <IconInfo size={16} /> : <IconWarning size={16} />}
      <div>{children}</div>
    </div>
  );
}

/** The whole address in groups of four, so two addresses can really be compared. */
export function FullAddress({ address }: { address: string }) {
  const copy = useCopy();
  const groups = address.match(/.{1,4}/g) ?? [];
  return (
    <button type="button" className="full-address mono" onClick={() => void copy(address, "Address copied")} aria-label={`Copy address ${address}`}>
      <span>
        {groups.map((g, i) => (
          <span key={i} className={i === 0 || i === groups.length - 1 ? "end" : ""}>
            {g}
          </span>
        ))}
      </span>
      <IconCopy size={16} />
    </button>
  );
}

const LOGOS: Record<string, string> = { SOL: sol, wSOL: sol, USDC: usdc, USDT: usdt, mSOL: msol, JUP: jup, RAY: ray, PYTH: pyth };

/** Logos ship with the wallet: loading one would tell its host which tokens you hold.
 *  They are looked up by mint, so a stranger's token can't borrow one. */
export function Coin({ asset, size = 40 }: { asset: Pick<Asset, "symbol" | "mint"> & { isNative?: boolean }; size?: number }) {
  const known = KNOWN_TOKENS[asset.mint];
  const logo = known && LOGOS[known.symbol];
  if (logo) return <img className="coin" src={logo} width={size} height={size} alt="" />;
  return (
    <span className={`coin ${known ? `coin-${known.symbol.toLowerCase()}` : ""}`} style={{ width: size, height: size, fontSize: size * 0.4 }} aria-hidden>
      {known ? known.symbol[0].toUpperCase() : "?"}
    </span>
  );
}

const SKIES = [
  ["#3a2350", "#ff9a5a"],
  ["#17355e", "#ffd07a"],
  ["#0f4a4a", "#ffe6a8"],
  ["#5a2036", "#ffb45e"],
  ["#24452a", "#f5e08a"],
  ["#2b2f6b", "#ff8f8f"],
  ["#5b3a17", "#ffe0b0"],
  ["#1f4f73", "#ffffff"],
];

/** A small sunrise per account, to tell your own accounts apart at a glance.
 *  Shown for own accounts only: it proves nothing about somebody else's address. */
export function Avatar({ pubkey, size = 40 }: { pubkey: string; size?: number }) {
  let h = 7;
  for (const c of pubkey) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const [sky, sun] = SKIES[h % SKIES.length];
  const x = 11 + ((h >>> 4) % 11);
  const y = 13 + ((h >>> 9) % 6);
  return (
    <svg className="avatar" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <rect width="32" height="32" fill={sky} />
      <circle cx={x} cy={y} r="7" fill={sun} />
      <path d="M0 21h32v11H0z" fill="#000" opacity=".42" />
      <path d={(h >>> 13) % 2 ? "M0 26.2h32M10 21v5M23 21v5M16 26.4V32" : "M0 26.2h32M16 21v5M8 26.4V32M25 26.4V32"} stroke={sky} strokeWidth="1.2" />
    </svg>
  );
}

/** Money with the cents set back, so the part that matters reads first. */
export function Money({ children }: { children: string }) {
  const m = /^(.*\d)([.]\d+)(\D*)$/.exec(children);
  return m ? (
    <>
      {m[1]}
      <span className="cents">{m[2]}</span>
      {m[3]}
    </>
  ) : (
    <>{children}</>
  );
}

export function Change({ percent }: { percent: number }) {
  return <span className={percent >= 0.005 ? "up" : percent <= -0.005 ? "down" : ""}>{formatChange(percent)}</span>;
}

/** Amount and token in one card, the same on Send and Swap. */
export function AmountCard({
  label,
  asset,
  onAsset,
  children,
  below,
  balance,
  onMax,
  error,
}: {
  label: string;
  asset?: Pick<Asset, "symbol" | "mint"> & { isNative?: boolean };
  onAsset: () => void;
  children: (id: string) => ReactNode;
  below?: ReactNode;
  balance?: ReactNode;
  onMax?: () => void;
  error?: string | null;
}) {
  const id = useId();
  return (
    <div className={`amount-card ${error ? "invalid" : ""}`}>
      <label htmlFor={id}>{label}</label>
      <div className="amount-line">
        {children(id)}
        {asset && <AssetSelect asset={asset} onClick={onAsset} />}
      </div>
      <div className="amount-foot">
        <span className={error ? "error" : ""} aria-live="polite">
          {error ?? below}
        </span>
        <span className="amount-balance">
          {balance}
          {onMax && (
            <button type="button" className="chip" onClick={onMax}>
              Max
            </button>
          )}
        </span>
      </div>
    </div>
  );
}

export function Unverified({ asset }: { asset: Asset }) {
  if (asset.isNative || !asset.holding?.unverified) return null;
  return asset.holding.imitates ? <span className="tag danger">Fake {asset.holding.imitates}</span> : <span className="tag">Unverified</span>;
}

export function AssetSelect({ asset, onClick }: { asset: Pick<Asset, "symbol" | "mint"> & { isNative?: boolean }; onClick: () => void }) {
  return (
    <button type="button" className="asset-select" onClick={onClick} aria-label={`${asset.symbol}, change`}>
      <Coin asset={asset} size={24} />
      {asset.symbol}
      <IconChevronD size={16} />
    </button>
  );
}

/** Rows that belong together on one card. */
export function Group({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="group">
      {title && <h2>{title}</h2>}
      <div className="card">{children}</div>
    </section>
  );
}

export function SubHeader({ title, step, onBack }: { title: string; step?: [number, number]; onBack?: () => void }) {
  return (
    <header className="sub-header">
      {onBack && (
        <button type="button" className="icon-btn" onClick={onBack} aria-label="Back">
          <IconBack />
        </button>
      )}
      <h1>{title}</h1>
      {step ? (
        <span className="step" aria-label={`Step ${step[0]} of ${step[1]}`} role="note">
          {step[0]}/{step[1]}
        </span>
      ) : (
        <span aria-hidden />
      )}
    </header>
  );
}

export function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="kv">
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{children}</span>
    </label>
  );
}

export function SkeletonRows({ count = 4 }: { count?: number }) {
  return (
    <div className="tokens" aria-busy="true" aria-label="Loading">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="row token">
          <span className="sk sk-coin" />
          <span className="row-mid">
            <span className="sk sk-line" />
            <span className="sk sk-line short" />
          </span>
        </div>
      ))}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}

/** Runs an async action with a busy flag; errors become a toast. */
export function useAction() {
  const { refresh, toast } = useStore();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, done?: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      await refresh();
      if (done) toast(done, "success");
      return true;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}
