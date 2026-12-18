import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import todayShowroom from "@/assets/lifecycle/today_showroom.jpg";
import installPhoto from "@/assets/lifecycle/installation_bay.jpg";
import { Glyph } from "./primitives";
import type {
  GlyphName,
  PolishLine,
  PolishOverviewView,
  PolishPill,
  PolishPrintBlockedView,
  PolishPrintReadyView,
  PolishStockView,
  PolishTodayView,
} from "./types";

const INK_LINK = "text-[#1d46ae]";

function Icon({ name, size }: { name: GlyphName; size: number }) {
  return (
    <span className="inline-grid place-items-center">
      <Glyph name={name} width={size} />
    </span>
  );
}

function Tile({ glyph, size = 46, glyphSize = 24, className, style }: { glyph: GlyphName; size?: number; glyphSize?: number; className?: string; style?: CSSProperties }) {
  return (
    <span
      className={cn("inline-grid shrink-0 place-items-center rounded-[11px] border border-[#d6dfeb] bg-[#eaf0ff]", INK_LINK, className)}
      style={{ width: size, height: size, flexBasis: size, ...style }}
    >
      <Icon name={glyph} size={glyphSize} />
    </span>
  );
}

const PILL_TONE: Record<PolishPill["tone"], string> = {
  warn: "bg-[#fff4d8] text-[#795000]",
  ok: "bg-[#e8f5ee] text-[#167347]",
  info: "bg-[#eaf0ff] text-[#1d46ae]",
};

function Pill({ pill }: { pill: PolishPill }) {
  return (
    <span className={cn("inline-block whitespace-nowrap rounded-[20px] px-[8px] py-[4px] text-[12px] font-[750]", PILL_TONE[pill.tone])}>
      {pill.label}
    </span>
  );
}

const SMALL = "block text-[12px] text-[#596a80]";

function Page({ children }: { children: ReactNode }) {
  return <div className="px-[27px] py-[22px] tracking-normal">{children}</div>;
}

function Title({ glyph, title, subtitle, action }: { glyph: GlyphName; title: string; subtitle: string; action?: { glyph: GlyphName; label: string } }) {
  return (
    <div className="mb-[16px] flex items-center gap-[11px]">
      <Tile glyph={glyph} />
      <div>
        <h1 className="m-0 text-[32px] font-bold tracking-[-0.025em]">{title}</h1>
        <p className="m-0 mt-[2px] text-[#596a80]">{subtitle}</p>
      </div>
      {action && (
        <Btn glyph={action.glyph} className="ml-auto">
          {action.label}
        </Btn>
      )}
    </div>
  );
}

function Btn({ glyph, children, className, flex }: { glyph: GlyphName; children: ReactNode; className?: string; flex?: boolean }) {
  return (
    <button
      type="button"
      className={cn(
        "items-center justify-center gap-[8px] whitespace-nowrap rounded-[8px] bg-[#2457d6] px-[12px] py-[8px] text-[14px] font-[750] text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2457d6]",
        flex ? "flex w-full" : "inline-flex",
        className,
      )}
    >
      <Icon name={glyph} size={19} />
      {children}
    </button>
  );
}

function CardShell({ glyph, title, children }: { glyph: GlyphName; title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-[12px] border border-[#d3dad4] bg-white shadow-[0_6px_16px_#17263c0c]">
      <div className="flex items-center gap-[10px] border-b border-[#e4e9e3] bg-[#f6f6f3] px-[13px] py-[10px]">
        <Tile glyph={glyph} size={38} glyphSize={21} />
        <h2 className="m-0 text-[18px] font-bold tracking-[-0.025em]">{title}</h2>
      </div>
      <div className="px-[13px] py-[12px]">{children}</div>
    </section>
  );
}

function Line({ line }: { line: PolishLine }) {
  return (
    <div className="flex justify-between gap-[8px] border-b border-[#e4e9e3] py-[9px] text-[13px]">
      <span className="text-[#596a80]">{line.label}</span>
      <strong className="font-bold">{line.pill ? <Pill pill={line.pill} /> : line.value}</strong>
    </div>
  );
}

function Note({ children, warn }: { children: ReactNode; warn?: boolean }) {
  return <div className={cn("my-[10px] rounded-[7px] px-[11px] py-[10px]", warn ? "bg-[#fff4d8] text-[#795000]" : "bg-[#eaf0ff] text-[#1d46ae]")}>{children}</div>;
}

function Link({ glyph, children }: { glyph: GlyphName; children: ReactNode }) {
  return (
    <span className={cn("inline-flex items-center gap-[6px] whitespace-nowrap font-bold", INK_LINK)}>
      <Icon name={glyph} size={17} />
      {children}
    </span>
  );
}

const TH = "border-b border-[#e4e9e3] bg-[#f6f6f3] px-[10px] py-[11px] text-left text-[11px] font-bold uppercase tracking-[0.5px] text-[#596a80]";
const TD = "border-b border-[#e4e9e3] px-[10px] py-[11px] text-[14px]";

function StockStrip({ stock }: { stock: PolishStockView }) {
  const items = [
    { label: "Stock", value: stock.stock },
    { label: "VIN ending", value: stock.vinEnding },
    { label: "Rooftop", value: stock.rooftop },
  ];
  return (
    <dl className="m-0 mb-[13px] grid grid-cols-3 gap-[10px] rounded-[12px] border border-[#d3dad4] bg-white px-[13px] py-[10px]">
      {items.map((item) => (
        <div key={item.label}>
          <dt className={SMALL}>{item.label}</dt>
          <dd className="m-0 font-bold">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function KeyStrip({ items }: { items: { label: string; value: string }[] }) {
  return (
    <dl className="m-0 mb-[13px] grid grid-cols-4 gap-[10px] rounded-[12px] border border-[#d3dad4] bg-white px-[13px] py-[10px]">
      {items.map((item) => (
        <div key={item.label}>
          <dt className={SMALL}>{item.label}</dt>
          <dd className="m-0 font-bold">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function PolishTodayScreen({ view }: { view: PolishTodayView }) {
  return (
    <Page>
      <section
        className="mb-[16px] flex h-[182px] items-center overflow-hidden rounded-[14px] px-[25px] py-[20px] text-white shadow-[0_8px_20px_#0b20411f]"
        style={{
          background: `linear-gradient(90deg,#0b2041 22%,#0b2041e2 40%,#0b204128 79%),url(${todayShowroom}) right 52%/cover`,
        }}
      >
        <div>
          <Tile glyph="home" className="border-[#ffffff35] bg-[#ffffff20] text-white" />
          <h1 className="m-0 mt-[7px] text-[35px] font-bold tracking-[-0.025em]">{view.title}</h1>
          <p className="m-0 mt-[4px] text-[#e4edf8]">{view.subtitle}</p>
        </div>
      </section>
      <div className="mb-[13px] grid grid-cols-3 gap-[10px]">
        {view.stats.map((stat) => (
          <div key={stat.label} className="flex items-center gap-[10px] rounded-[12px] border border-[#d3dad4] bg-white p-[12px]">
            <Tile glyph={stat.glyph} />
            <div>
              <span className="font-[750]">{stat.label}</span>
              <small className={SMALL}>{stat.caption}</small>
            </div>
            <strong className="ml-auto text-[25px] font-[750] text-[#1d46ae]">{stat.value}</strong>
          </div>
        ))}
      </div>
      <CardShell glyph="fork" title={view.queueTitle}>
        <table aria-label={view.queueTitle} className="w-full border-collapse">
          <thead>
            <tr>
              {view.columns.map((col, i) => (
                <th key={col} scope="col" className={cn(TH, i === 0 && "w-[36%]")}>
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row) => (
              <tr key={row.stock}>
                <td className={TD}>
                  <strong className="font-bold">{row.vehicle}</strong>
                  <small className={cn(SMALL, "mt-[2px]")}>{row.stock}</small>
                </td>
                <td className={TD}>
                  <Pill pill={row.work} />
                </td>
                <td className={TD}>{row.owner}</td>
                <td className={TD}>{row.waiting}</td>
                <td className={TD}>
                  <Link glyph={row.action.glyph}>{row.action.label}</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </CardShell>
    </Page>
  );
}

export function PolishOverviewScreen({ view }: { view: PolishOverviewView }) {
  return (
    <Page>
      <Title glyph="car" title={view.title} subtitle={view.subtitle} action={view.action} />
      <StockStrip stock={view.stock} />
      <ol aria-label="Vehicle journey" className="m-0 mb-[13px] grid list-none grid-cols-7 gap-[5px] p-0">
        {view.steps.map((step) => (
          <li
            key={step.label}
            aria-current={step.current ? "step" : undefined}
            className={cn(
              "whitespace-nowrap rounded-[7px] border bg-white px-[6px] py-[8px] text-center text-[12px]",
              step.current ? "border-[#608df0] bg-[#eaf0ff] font-[750] text-[#1d46ae]" : "border-[#d3dad4]",
            )}
          >
            {step.label}
          </li>
        ))}
      </ol>
      <KeyStrip items={view.key} />
      <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] items-start gap-[14px]">
        <CardShell glyph="tag" title={view.changed.title}>
          <Pill pill={view.changed.pill} />
          {view.changed.lines.map((line) => (
            <Line key={line.label} line={line} />
          ))}
          <Note>{view.changed.note}</Note>
        </CardShell>
        <CardShell glyph="cameraCheck" title={view.install.title}>
          <div
            role="img"
            aria-label={view.install.caption}
            className="h-[110px] rounded-[8px] bg-cover grayscale"
            style={{ backgroundImage: `url(${installPhoto})`, backgroundPosition: "center 42%" }}
          />
          <p className="m-0 mt-[3px] text-[11px] text-[#596a80]">{view.install.caption}</p>
          {view.install.lines.map((line) => (
            <Line key={line.label} line={line} />
          ))}
          <Link glyph="cameraCheck">{view.install.link}</Link>
        </CardShell>
      </div>
    </Page>
  );
}

export function PolishPrintReadyScreen({ view }: { view: PolishPrintReadyView }) {
  return (
    <Page>
      <Title glyph="printer" title={view.title} subtitle={view.subtitle} />
      <KeyStrip items={view.key} />
      <div className="grid grid-cols-[minmax(0,1.38fr)_minmax(0,1fr)] items-start gap-[14px]">
        <CardShell glyph="tag" title={view.listTitle}>
          <table aria-label={view.listTitle} className="w-full border-collapse">
            <thead>
              <tr>
                {view.columns.map((col, i) => (
                  <th key={col} scope="col" className={cn(TH, i === 0 && "w-[52%]")}>
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {view.rows.map((row) => (
                <tr key={row.name} className={cn(row.picked && "bg-[#eaf0ff]")}>
                  <td className={TD}>
                    <strong className="font-bold">{row.name}</strong>
                    {row.vehicle && <small className={cn(SMALL, "mt-[2px]")}>{row.vehicle}</small>}
                  </td>
                  <td className={TD}>{row.version}</td>
                  <td className={TD}>
                    <Pill pill={row.pill} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </CardShell>
        <CardShell glyph="printer" title={view.previewTitle}>
          <div className="rounded-[7px] border border-[#d6dfeb] border-t-[5px] border-t-[#0b2041] bg-white p-[14px] shadow-[0_4px_14px_#17263c12]">
            <strong>{view.paper.brand}</strong>
            <p className="m-0 mb-[9px] mt-[3px] text-[12px] text-[#596a80]">{view.paper.kind}</p>
            <h3 className="m-0 text-[16px] font-bold tracking-[-0.025em]">{view.paper.vehicle}</h3>
            {view.paper.lines.map((line) => (
              <Line key={line.label} line={line} />
            ))}
          </div>
          <Note warn>
            <strong>{view.queueNote.heading}</strong>
            <small className={SMALL}>{view.queueNote.body}</small>
          </Note>
          <Btn glyph="printer" flex>
            {view.printLabel}
          </Btn>
        </CardShell>
      </div>
    </Page>
  );
}

export function PolishPrintBlockedScreen({ view }: { view: PolishPrintBlockedView }) {
  return (
    <Page>
      <Title glyph="printer" title={view.title} subtitle={view.subtitle} />
      <StockStrip stock={view.stock} />
      <div className="grid grid-cols-[minmax(0,1.38fr)_minmax(0,1fr)] items-start gap-[14px]">
        <CardShell glyph="tag" title={view.listTitle}>
          <table aria-label={view.listTitle} className="w-full border-collapse">
            <thead>
              <tr>
                {view.columns.map((col, i) => (
                  <th key={col} scope="col" className={cn(TH, i === 0 && "w-[36%]")}>
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr className="bg-[#eaf0ff]">
                <td className={TD}>
                  <strong className="font-bold">{view.row.name}</strong>
                  <small className={cn(SMALL, "mt-[2px]")}>{view.row.visibility}</small>
                </td>
                <td className={TD}>{view.row.version}</td>
                <td className={TD}>
                  <Pill pill={view.row.pill} />
                </td>
              </tr>
            </tbody>
          </table>
          <Note>
            <strong>{view.note.heading}</strong>
            <small className={SMALL}>{view.note.body}</small>
          </Note>
        </CardShell>
        <CardShell glyph="tag" title={view.previewTitle}>
          <div className="grid min-h-[250px] content-center justify-items-center gap-[7px] rounded-[10px] border border-dashed border-[#d3dad4] bg-[#f6f6f3] p-[20px] text-center">
            <Tile glyph="tag" />
            <h3 className="m-0 text-[21px] font-bold tracking-[-0.025em]">{view.empty.heading}</h3>
            <p className="m-0 text-[13px] text-[#596a80]">{view.empty.document}</p>
            <p className="m-0 text-[13px] text-[#596a80]">{view.empty.body}</p>
            <Btn glyph="tag" className="mt-[8px]">
              {view.empty.actionLabel}
            </Btn>
          </div>
        </CardShell>
      </div>
    </Page>
  );
}
