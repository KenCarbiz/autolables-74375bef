import { useId, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import Seo from "@/components/Seo";
import { siteV3Assets, siteV3Routes } from "./routes";

const inlineSymbols = {
  check: <path d="m5 12 4 4L19 6" />,
  layers: <path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5" />,
  pen: <path d="m4 17-1 4 4-1L20 7l-3-3ZM14 7l3 3M12 21h9" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  qr: <path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h2v2h-2zM19 15h2v6h-6v-2" />,
  camera: (
    <>
      <path d="M3 7h4l2-3h6l2 3h4v14H3Z" />
      <circle cx="12" cy="13" r="4" />
    </>
  ),
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1" />
    </>
  ),
  moon: <path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z" />,
} as const;

type InlineIconName = keyof typeof inlineSymbols;

export type FileIconName =
  | "arrow"
  | "book"
  | "calendar"
  | "chevron"
  | "close"
  | "connect"
  | "file"
  | "intelligence"
  | "laptop"
  | "menu"
  | "message"
  | "payment"
  | "play"
  | "service"
  | "shield"
  | "support"
  | "trade"
  | "users"
  | "vehicle"
  | "video";

export type IconName = InlineIconName | FileIconName;

export function Icon({ name }: { name: IconName }) {
  if (name in inlineSymbols) {
    return (
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.7}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        {inlineSymbols[name as InlineIconName]}
      </svg>
    );
  }
  return <img src={siteV3Assets.icon(name)} width={24} height={24} alt="" />;
}

export function Wordmark() {
  return (
    <span className="wordmark">
      auto<span>LABELS</span>
    </span>
  );
}

export function Button({
  to = siteV3Routes.inquiry,
  secondary = false,
  children,
}: {
  to?: string;
  secondary?: boolean;
  children: ReactNode;
}) {
  return (
    <Link className={secondary ? "button secondary" : "button"} to={to}>
      {children}
    </Link>
  );
}

export type TagTone = "green" | "blue" | "amber";

export function Tag({ tone, children }: { tone?: TagTone; children: ReactNode }) {
  return <span className={tone ? `tag ${tone}` : "tag"}>{children}</span>;
}

export function MoneyRow({ label, value, total = false }: { label: string; value: string; total?: boolean }) {
  return (
    <div className={total ? "money-row total" : "money-row"}>
      <span>{label}</span>
      <b>{value}</b>
    </div>
  );
}

export function EvidenceRow({
  icon,
  title,
  sub,
  status,
  tone,
}: {
  icon: IconName;
  title: string;
  sub: string;
  status?: string;
  tone?: TagTone;
}) {
  return (
    <div className="evidence-row">
      <Icon name={icon} />
      <div>
        <b>{title}</b>
        <small>{sub}</small>
      </div>
      {status ? <Tag tone={tone}>{status}</Tag> : null}
    </div>
  );
}

export function FinePrint({ children }: { children: ReactNode }) {
  return <p className="fineprint">{children}</p>;
}

export type Benefit = readonly [icon: IconName, title: string, text: string];

export function Benefits({ items }: { items: readonly Benefit[] }) {
  return (
    <div className="benefits">
      {items.map(([icon, title, text]) => (
        <article key={title}>
          <Icon name={icon} />
          <div>
            <h3>{title}</h3>
            <p>{text}</p>
          </div>
        </article>
      ))}
    </div>
  );
}

export function Callout({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="callout">
      <b>{title}</b>
      <p>{children}</p>
    </div>
  );
}

export function Intro({ eyebrow, title, children }: { eyebrow: string; title: ReactNode; children: ReactNode }) {
  return (
    <div className="intro">
      <span className="eyebrow">{eyebrow}</span>
      <h1>{title}</h1>
      <p>{children}</p>
    </div>
  );
}

export function CtaBand({
  title,
  sub = "A connected workflow for your dealership.",
}: {
  title: string;
  sub?: string;
}) {
  return (
    <section className="cta-band">
      <div>
        <h2>{title}</h2>
        <p>{sub}</p>
      </div>
      <Button>Request a Demo</Button>
    </section>
  );
}

export function Split({ copy, children, className }: { copy: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={className ? `split ${className}` : "split"}>
      <div className="copy">{copy}</div>
      {children}
    </section>
  );
}

export function ProductTop({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="product-top">
      <Wordmark />
      <span>{title}</span>
      {children}
    </div>
  );
}

export function VehicleBanner() {
  return (
    <div className="vehicle-banner">
      <img src={siteV3Assets.sampleVehicle} alt="Illustrative silver SUV" width={1672} height={941} />
      <div>
        <span className="micro">DEMONSTRATION VEHICLE · AL001</span>
        <h3>Sample Silver SUV</h3>
      </div>
    </div>
  );
}

export function InfoDialogButton({ label, title, children }: { label: string; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const open = () => {
    const dialog = ref.current;
    if (!dialog) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  };
  const close = () => {
    const dialog = ref.current;
    if (!dialog) return;
    if (typeof dialog.close === "function") dialog.close();
    else dialog.removeAttribute("open");
  };
  return (
    <>
      <button type="button" className="text-button" onClick={open}>
        {label}
      </button>
      <dialog ref={ref} aria-labelledby={titleId}>
        <div>
          <h2 id={titleId}>{title}</h2>
          <button type="button" aria-label="Close dialog" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <p>{children}</p>
      </dialog>
    </>
  );
}

export function SiteV3Seo({ title, description, path }: { title: string; description: string; path: string }) {
  return <Seo title={title} description={description} path={path} noindex />;
}
