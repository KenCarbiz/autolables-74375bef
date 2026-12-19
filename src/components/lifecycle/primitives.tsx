import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import showroomPhoto from "@/assets/lifecycle/dealer_showroom.jpg";
import installPhoto from "@/assets/lifecycle/installation_bay.jpg";
import type {
  FactView,
  GlyphName,
  HandoffView,
  PhaseView,
  PhotoHeaderView,
  StatusView,
} from "./types";

const GLYPHS: Record<GlyphName, ReactNode> = {
  car: (
    <>
      <path d="M5 16 6.5 10a2 2 0 0 1 1.9-1.5h7.2a2 2 0 0 1 1.9 1.5L19 16" />
      <rect x="4" y="14" width="16" height="5" rx="2" />
      <circle cx="7" cy="18" r="1" />
      <circle cx="17" cy="18" r="1" />
      <line x1="8" y1="12" x2="16" y2="12" />
    </>
  ),
  checkCircle: (
    <>
      <circle cx="12" cy="12" r="9" />
      <line x1="8.7" y1="12" x2="10.9" y2="14.2" />
      <line x1="10.9" y1="14.2" x2="16.4" y2="8.7" />
    </>
  ),
  fork: (
    <>
      <circle cx="5" cy="6" r="2" />
      <circle cx="19" cy="6" r="2" />
      <circle cx="12" cy="18" r="2" />
      <path d="M7 6h7a5 5 0 0 1 5 5v0" />
      <path d="M5 8v3a7 7 0 0 0 7 7" />
      <path d="M17 8v3a7 7 0 0 1-5 7" />
    </>
  ),
  list: (
    <>
      <line x1="9" y1="6" x2="21" y2="6" />
      <line x1="9" y1="12" x2="21" y2="12" />
      <line x1="9" y1="18" x2="21" y2="18" />
      <circle cx="4" cy="6" r="1" />
      <circle cx="4" cy="12" r="1" />
      <circle cx="4" cy="18" r="1" />
    </>
  ),
  cameraCheck: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M8 7l2-3h4l2 3" />
      <circle cx="12" cy="13" r="4" />
      <line x1="16.05" y1="18" x2="17.35" y2="19.3" />
      <line x1="17.35" y1="19.3" x2="20.6" y2="16.05" />
    </>
  ),
  dollar: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M15 8.5c-.8-.7-1.8-1-3-1-2 0-3 1-3 2.2 0 3.3 6 1.8 6 5 0 1.4-1.2 2.3-3 2.3-1.2 0-2.4-.3-3.3-1" />
      <line x1="12" y1="5" x2="12" y2="19" />
    </>
  ),
  signature: (
    <>
      <path d="M4 16c2-5 4-7 5-4 1 4 2 6 4 1 2-5 3-4 4 0 1 2 2 2 3 0" />
      <line x1="4" y1="20" x2="20" y2="20" />
    </>
  ),
  tag: (
    <>
      <path d="M3 12V5a2 2 0 0 1 2-2h7l9 9-9 9z" />
      <circle cx="8" cy="8" r="1.3" />
    </>
  ),
  printer: (
    <>
      <path d="M6 8V3h12v5" />
      <rect x="4" y="9" width="16" height="8" rx="2" />
      <rect x="7" y="14" width="10" height="7" rx="1" />
      <circle cx="17" cy="12" r="0.5" />
    </>
  ),
  labelSign: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M7 16c3-5 5 2 8-3 1 3 2 3 3 1" />
      <line x1="7" y1="8" x2="16" y2="8" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <line x1="15" y1="15" x2="21" y2="21" />
    </>
  ),
  warning: (
    <>
      <polygon points="12,3 22,20 2,20" />
      <line x1="12" y1="9" x2="12" y2="14" />
      <circle cx="12" cy="17" r="0.7" />
    </>
  ),
  check: <path d="m5 12 4 4 10-10" />,
  home: <path d="M3.5 10.5 12 3.5l8.5 7v9a1 1 0 0 1-1 1h-5v-6h-5v6h-5a1 1 0 0 1-1-1z" />,
};

interface GlyphProps {
  name: GlyphName;
  width: number;
  height?: number;
  strokeWidth?: number;
  className?: string;
}

export function Glyph({ name, width, height = width, strokeWidth, className }: GlyphProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      xmlns="http://www.w3.org/2000/svg"
      width={width}
      height={height}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth ?? (name === "check" ? 2 : 1.8)}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("block shrink-0", className)}
      style={{ width, height } as CSSProperties}
    >
      {GLYPHS[name]}
    </svg>
  );
}

const TONE_CLASS: Record<StatusView["tone"], string> = {
  ready: "bg-[#e8f5ee] text-[#167347]",
  hold: "bg-[#fff4d8] text-[#946000]",
  info: "bg-[#eaf0ff] text-[#1d46ae]",
};

export function StatusPill({ status, className }: { status: StatusView; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-[6px] whitespace-nowrap rounded-[18px] px-[7px] py-[4px] text-[11px] font-[760] leading-[1.42]",
        TONE_CLASS[status.tone],
        className,
      )}
    >
      {status.glyph && <Glyph name={status.glyph} width={status.glyph === "check" ? 11 : 14} />}
      {status.label}
    </span>
  );
}

export function SelectCheck({
  width,
  height,
  checked = true,
  onChange,
  label,
}: {
  width: number;
  height: number;
  checked?: boolean;
  onChange?: (next: boolean) => void;
  label?: string;
}) {
  const box = (
    <span
      className={cn(
        "inline-grid h-[17px] w-[17px] shrink-0 place-items-center rounded-[4px]",
        checked ? "bg-[#2457d6] text-white" : "border border-[#9aa6b6] bg-white",
      )}
    >
      {checked && <Glyph name="check" width={width} height={height} />}
    </span>
  );
  if (!onChange) {
    return (
      <span className="inline-grid">
        {box}
        <span className="sr-only">{checked ? "Selected" : "Not selected"}</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className="inline-grid place-items-center rounded-[4px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457d6] max-lg:h-11 max-lg:w-11"
    >
      {box}
    </button>
  );
}

export function TileIcon({
  glyph,
  size = 50,
  glyphSize = 27,
  tone = "light",
  className,
}: {
  glyph: GlyphName;
  size?: number;
  glyphSize?: number;
  tone?: "light" | "photo" | "bare";
  className?: string;
}) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-[12px] border",
        tone === "photo"
          ? "border-[#eaf0ff48] bg-[#eaf0ff24] text-[#eaf0ff]"
          : "border-[#d6dfea] bg-[#eaf0ff] text-[#1d46ae]",
        className,
      )}
      style={{ width: size, height: size, flexBasis: size }}
    >
      <Glyph name={glyph} width={glyphSize} />
    </span>
  );
}

export function SquareIcon({
  glyph,
  size,
  glyphSize,
  className,
}: {
  glyph: GlyphName;
  size: number;
  glyphSize: number;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-[8px] border border-[#d6dfea] bg-[#eaf0ff] text-[#1d46ae]",
        className,
      )}
      style={{ width: size, height: size, flexBasis: size }}
    >
      <Glyph name={glyph} width={glyphSize} />
    </span>
  );
}

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section
      {...rest}
      className={cn(
        "overflow-hidden rounded-[12px] border border-[#d3dad4] bg-white shadow-[0_5px_15px_#1b2b3b0b]",
        className,
      )}
    >
      {children}
    </section>
  );
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary";
  glyph?: GlyphName;
};

export function ActionButton({ variant = "default", glyph, className, children, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      {...rest}
      className={cn(
        "inline-flex items-center justify-center whitespace-nowrap rounded-[8px] border px-[13px] py-[8px] text-[15px] font-bold leading-[1.42] max-lg:min-h-11",
        "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457d6]",
        variant === "primary"
          ? "border-[#2457d6] bg-[#2457d6] text-white shadow-[0_2px_5px_#1d46ae35]"
          : "border-[#d3dad4] bg-white text-[#1b2b3b]",
        className,
      )}
    >
      {glyph && <Glyph name={glyph} width={19} className="mr-[8px]" />}
      {children}
    </button>
  );
}

export function RowAction({ glyph, children, onClick }: { glyph: GlyphName; children: ReactNode; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-[7px] whitespace-nowrap text-left text-[15px] font-bold leading-[1.42] text-[#1d46ae] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457d6] max-lg:min-h-11"
    >
      <span className="grid h-[27px] w-[27px] shrink-0 place-items-center rounded-[7px] border border-[#d6dfea] bg-[#eaf0ff] text-[#1d46ae]">
        <Glyph name={glyph} width={16} />
      </span>
      {children}
    </button>
  );
}

export function SearchField({ placeholder, value, onChange }: { placeholder: string; value?: string; onChange?: (next: string) => void }) {
  return (
    <div className="flex min-h-[39px] flex-1 items-center gap-[10px] rounded-[8px] border border-[#d3dad4] px-[11px] py-[8px] text-[#596a80] focus-within:border-[#2457d6]">
      <Glyph name="search" width={18} className="text-[#1d46ae]" />
      {onChange ? (
        <input
          type="search"
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="min-w-0 flex-1 bg-transparent text-[#1b2b3b] outline-none placeholder:text-[#596a80]"
        />
      ) : (
        <span>{placeholder}</span>
      )}
    </div>
  );
}

const PHOTO_ART: Record<PhotoHeaderView["photo"], { src: string; left: string; position: string; opacity: number; gradient: string }> = {
  showroom: {
    src: showroomPhoto,
    left: "33%",
    position: "right 53%",
    opacity: 0.84,
    gradient: "linear-gradient(90deg,#0b2041 28%,#0b2041e6 42%,#0b204154 68%,#0b20411f 88%)",
  },
  install: {
    src: installPhoto,
    left: "47%",
    position: "center 43%",
    opacity: 0.86,
    gradient: "linear-gradient(90deg,#0b2041 41%,#0b2041dc 55%,#0b204130 81%)",
  },
};

export function PageTitle({
  title,
  subtitle,
  glyph,
  glyphSize = 27,
  photo,
  compact = false,
}: {
  title: string;
  subtitle: string;
  glyph: GlyphName;
  glyphSize?: number;
  photo?: PhotoHeaderView;
  compact?: boolean;
}) {
  const art = photo ? PHOTO_ART[photo.photo] : null;
  const wide = compact && photo?.photo === "install";
  return (
    <div
      className={cn(
        "relative isolate flex items-center gap-[13px]",
        compact ? "mb-[13px]" : "mb-[19px]",
        photo && "overflow-hidden rounded-[12px] bg-[#0b2041] px-[20px] text-white shadow-[0_9px_22px_#16263827]",
      )}
      style={photo ? { height: photo.height } : undefined}
    >
      {art && (
        <>
          <div
            aria-hidden="true"
            className="absolute inset-y-0 right-0 -z-20 bg-cover grayscale"
            style={{
              left: wide ? "45%" : art.left,
              backgroundImage: `url(${art.src})`,
              backgroundPosition: compact && photo?.photo === "install" ? "center 48%" : art.position,
              opacity: art.opacity,
            }}
          />
          <div aria-hidden="true" className="absolute inset-0 -z-10" style={{ backgroundImage: art.gradient }} />
        </>
      )}
      <TileIcon
        glyph={glyph}
        size={50}
        glyphSize={glyphSize}
        tone={photo ? "photo" : "light"}
      />
      <div>
        <h1 className={cn("m-0 font-bold tracking-[-0.8px]", compact ? "text-[31px]" : "text-[35px]", "leading-[1.08]")}>{title}</h1>
        <p className={cn("m-0 mt-[4px]", photo ? "text-[#e0ebf8]" : "text-[#596a80]")}>{subtitle}</p>
      </div>
    </div>
  );
}

function PhaseMark({ number, done, active }: { number: number; done: boolean; active: boolean }) {
  return (
    <span
      className={cn(
        "grid h-[19px] w-[19px] shrink-0 place-items-center rounded-full text-[11px]",
        active ? "bg-[#2457d6] text-white" : done ? "bg-[#eaf0ff]" : "bg-[#f6f6f3]",
      )}
    >
      {done ? "\u2713" : number}
      {done && <span className="sr-only">Completed</span>}
    </span>
  );
}

export function PhaseStepper({ phases, onSelect }: { phases: PhaseView[]; onSelect?: (phase: PhaseView) => void }) {
  return (
    <ol aria-label="Vehicle journey" className="m-0 mb-[12px] grid list-none grid-cols-7 gap-[5px] p-0">
      {phases.map((phase) => {
        const done = phase.state === "done";
        const active = phase.state === "active";
        return (
          <li
            key={phase.number}
            aria-current={active ? "step" : undefined}
            className={cn(
              "flex items-center gap-[5px] whitespace-nowrap rounded-[8px] border px-[6px] py-[8px] text-[11px]",
              active ? "border-[#608df0] bg-[#eaf0ff] text-[#1d46ae]" : "border-[#e4e9e3] bg-white",
              done ? "text-[#1d46ae]" : !active && "text-[#596a80]",
            )}
          >
            {onSelect ? (
              <button
                type="button"
                onClick={() => onSelect(phase)}
                className="flex min-w-0 flex-1 items-center gap-[5px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457d6] max-lg:min-h-11"
              >
                <PhaseMark number={phase.number} done={done} active={active} />
                <strong>{phase.label}</strong>
              </button>
            ) : (
              <>
                <PhaseMark number={phase.number} done={done} active={active} />
                <strong>{phase.label}</strong>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function FactStrip({ facts }: { facts: FactView[] }) {
  return (
    <dl className="m-0 mb-[13px] grid grid-cols-4 rounded-[10px] border border-[#d3dad4] bg-white">
      {facts.map((fact, index) => (
        <div key={fact.label} className={cn("px-[14px] py-[8px]", index < facts.length - 1 && "border-r border-[#e4e9e3]")}>
          <dt className="text-[12px] text-[#596a80]">{fact.label}</dt>
          <dd className="m-0 text-[15px] font-bold">{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function BlockHead({ glyph, title }: { glyph: GlyphName; title: string }) {
  return (
    <div className="flex items-center gap-[9px] border-b border-[#e4e9e3] bg-[#f6f6f3] px-[13px] py-[9px]">
      <SquareIcon glyph={glyph} size={34} glyphSize={19} />
      <h2 className="m-0 text-[17px] font-bold leading-[1.42]">{title}</h2>
    </div>
  );
}

export function NextHandoff({ handoff, onNavigate }: { handoff: HandoffView; onNavigate?: (to: string) => void }) {
  const blocked = !!handoff.blockedReason;
  return (
    <div className="mt-[12px] flex items-center justify-between rounded-[10px] bg-[#0b2041] py-[8px] pl-[13px] pr-[11px] text-white">
      <span>
        <small className="block text-[12px] text-[#d6e2fd]">Next handoff</small>
        <strong>{handoff.next}</strong>
        {blocked && <small className="block text-[12px] text-[#ffd98a]" role="status">{handoff.blockedReason}</small>}
      </span>
      <button
        type="button"
        disabled={blocked || undefined}
        aria-disabled={blocked || undefined}
        onClick={onNavigate && handoff.to && !blocked ? () => onNavigate(handoff.to as string) : undefined}
        className="flex items-center gap-[7px] rounded-[8px] bg-[#2457d6] px-[11px] py-[6px] text-[15px] font-bold leading-[1.42] text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-60 max-lg:min-h-11"
      >
        <span className="grid h-[24px] w-[24px] shrink-0 place-items-center">
          <Glyph name={handoff.ctaGlyph} width={19} />
        </span>
        {handoff.ctaLabel}
      </button>
    </div>
  );
}
