import type { StickerLineItem, StickerTemplateConfig, StudioTemplate, TemplateRenderProps } from "./templates";
import { PrintQr } from "@/components/qr/PrintQr";

export const MARKETPASS_QR_PRINT_INCHES = 1.1;

export type MarketPassAddendumStyle = {
  id: string;
  name: string;
  band: string;
  label: string;
  useCase: string;
};

const INK = "#10243e";
const HAIR = "#dce3ea";
const PANEL = "#eef3f8";
const MARKETPASS_BLUE = "#007fc5";

export const MARKETPASS_ADDENDUM_STYLES: MarketPassAddendumStyle[] = [
  { id: "addendum-factory-clean", name: "Factory Clean", band: "#35465a", label: "#35465a", useCase: "Default addendum for new and used vehicles" },
  { id: "addendum-refined", name: "Refined", band: "#005ea8", label: "#005ea8", useCase: "Brand-blue addendum" },
  { id: "addendum-premium-luxury", name: "Premium Luxury", band: "#142b3e", label: "#142b3e", useCase: "Deep navy addendum for high-line inventory" },
  { id: "addendum-modern-retail", name: "Modern Retail", band: "#a52335", label: "#a52335", useCase: "Retail red addendum" },
];

export const DEFAULT_MARKETPASS_ADDENDUM_ID = "addendum-factory-clean";

const named = (items: StickerLineItem[] | undefined) => (items || []).filter((i) => i.name.trim());

const money = (v?: string) => {
  if (!v) return "";
  const n = Number(String(v).replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "";
};

function styleFor(config: StickerTemplateConfig): MarketPassAddendumStyle {
  const id = config.copyOfTemplateId || config.id;
  return MARKETPASS_ADDENDUM_STYLES.find((s) => s.id === id) || MARKETPASS_ADDENDUM_STYLES[0];
}

function Rows({ items, max, value }: { items: StickerLineItem[]; max: number; value: (i: StickerLineItem) => string }) {
  const shown = items.slice(0, max);
  const more = items.length - shown.length;
  return (
    <div>
      {shown.map((i, idx) => (
        <div key={`${i.name}-${idx}`} className="flex items-baseline justify-between gap-3 border-b py-[7px]" style={{ borderColor: HAIR }}>
          <span className="min-w-0 text-[15px] leading-tight" style={{ color: INK }}>{i.name}</span>
          <span className="shrink-0 text-[14px] tabular-nums" style={{ color: INK }}>{value(i)}</span>
        </div>
      ))}
      {more > 0 && <p className="pt-1 text-[10px]" style={{ color: INK }}>{more} more listed on MarketPASS</p>}
    </div>
  );
}

export function MarketPassAddendum({ config, data, branding }: TemplateRenderProps) {
  const style = styleFor(config);
  const installed = named(data.installed);
  const optional = named(data.upgrades);
  const benefits = named(data.benefits);
  const price = money(data.price);
  const msrp = money(data.msrp);
  const identity = [data.vin && `VIN ${data.vin}`, data.stock && `Stock ${data.stock}`].filter(Boolean).join(" · ");
  const logo = config.supportsLogo && branding.showLogo ? (branding.tenantLogoUrl || branding.logoUrl) : undefined;
  const dealer = branding.tenantName || branding.dealerName;
  return (
    <div data-marketpass-addendum={style.id} className="flex h-full flex-col bg-white" style={{ color: INK, fontFamily: "Arial, Helvetica, sans-serif" }}>
      <div style={{ height: "0.15in", backgroundColor: style.band }} />
      <div className="px-[0.3in] pt-[0.22in] pb-[0.16in]">
        {logo ? (
          <img src={logo} alt={dealer} className="h-[0.8in] max-w-full object-contain object-left" />
        ) : (
          <p className="text-[26px] font-bold uppercase leading-tight">{dealer}</p>
        )}
        {(branding.phone || branding.website) && (
          <p className="mt-1 text-[11px]">{[branding.phone, branding.website].filter(Boolean).join(" · ")}</p>
        )}
      </div>
      <div className="px-[0.3in] py-[0.12in]" style={{ backgroundColor: style.band }}>
        <p className="text-[21px] font-bold uppercase leading-none text-white">Vehicle Addendum</p>
      </div>

      <div className="px-[0.3in] pt-[0.2in]">
        <p className="text-[22px] font-bold leading-tight">{data.vehicleTitle}</p>
        {identity && <p className="mt-1 text-[13px] uppercase">{identity}</p>}
        {data.mileage && <p className="text-[12px]">{data.mileage} miles</p>}
      </div>

      <div className="px-[0.3in] pt-[0.2in]">
        <p className="text-[19px] font-bold">Equipment and pricing</p>
        {installed.length > 0 && (
          <div className="mt-2">
            <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: style.label }}>Installed. Included in the price shown</p>
            <Rows items={installed} max={config.maxItems.installed} value={(i) => money(i.price) || "Included"} />
          </div>
        )}
        {optional.length > 0 && (
          <div className="mt-3">
            <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: style.label }}>Optional. Not included in the price shown</p>
            <Rows items={optional} max={config.maxItems.upgrades} value={(i) => (money(i.price) ? `${money(i.price)} if chosen` : "If chosen")} />
          </div>
        )}
        {installed.length === 0 && optional.length === 0 && (
          <p className="mt-2 text-[12px]">No dealer-installed equipment or optional products on this vehicle.</p>
        )}
        {(price || msrp) && (
          <div className="mt-3 space-y-0.5">
            {msrp && <div className="flex justify-between text-[12px]"><span>MSRP</span><span className="tabular-nums">{msrp}</span></div>}
            {price && <div className="flex items-baseline justify-between text-[18px] font-bold"><span>{data.priceLabel || "Our Price"}</span><span className="tabular-nums">{price}</span></div>}
          </div>
        )}
      </div>

      {benefits.length > 0 && (
        <div className="mx-[0.3in] mt-[0.2in] rounded-[8px] px-[0.16in] py-[0.14in]" style={{ backgroundColor: PANEL }}>
          <p className="text-[11px] font-bold uppercase tracking-wide" style={{ color: style.label }}>Dealer benefit</p>
          {benefits.slice(0, config.maxItems.benefits).map((b, idx) => (
            <div key={`${b.name}-${idx}`} className="mt-1.5">
              <p className="text-[20px] font-bold leading-tight">{b.name}</p>
              <p className="text-[14px]">{b.note || "Eligibility and terms apply. Ask for details."}</p>
            </div>
          ))}
        </div>
      )}

      <div className="px-[0.3in] pt-[0.2in]">
        <p className="text-[15px] font-bold">Optional items are not required.</p>
        <p className="text-[14px]">Actual price and choices are confirmed in writing at sale.</p>
      </div>

      <div className="mt-auto px-[0.3in] pb-[0.2in]">
        {config.supportsQr && (
          <div className="flex items-center gap-[0.18in]">
            <PrintQr value={data.qrUrl} printInches={MARKETPASS_QR_PRINT_INCHES} size={106} level="M" title="MarketPASS vehicle profile" style={{ flexShrink: 0 }} />
            <div className="min-w-0">
              <p className="text-[12px] font-bold uppercase tracking-wide" style={{ color: MARKETPASS_BLUE }}>Powered by MarketPASS</p>
              <p className="text-[14px] leading-snug">Scan for vehicle details and approved documentation.</p>
            </div>
          </div>
        )}
        {branding.disclaimer && <p className="mt-2 text-[10px] leading-snug">{branding.disclaimer}</p>}
      </div>
      <div style={{ height: "0.15in", backgroundColor: style.band }} />
    </div>
  );
}

export const MARKETPASS_ADDENDUM_CONFIGS: Record<string, StickerTemplateConfig> = Object.fromEntries(
  MARKETPASS_ADDENDUM_STYLES.map((s) => [s.id, {
    id: s.id, name: s.name, type: "addendum", size: "4.5x11", widthIn: 4.5, heightIn: 11,
    styleTags: s.id === "addendum-premium-luxury" ? ["Luxury", "Passport"] : ["Modern", "Passport"],
    supportsLogo: true, supportsQr: true, supportsAccent: false, defaultAccent: s.band,
    sections: ["installed", "upgrades", "benefits", "totals", "qr"],
    maxItems: { installed: 10, upgrades: 6, benefits: 2 },
    requiredFields: ["vehicleTitle", "vin"], optionalFields: ["stock", "msrp", "price", "mileage"], marginsIn: 0.3,
    useCase: s.useCase,
  } satisfies StickerTemplateConfig]),
);

export const STUDIO_MARKETPASS_ADDENDUMS: StudioTemplate[] = MARKETPASS_ADDENDUM_STYLES.map((s) => ({
  config: MARKETPASS_ADDENDUM_CONFIGS[s.id], Render: MarketPassAddendum,
}));

export function marketPassTemplateFromConfig(config: StickerTemplateConfig): StudioTemplate | undefined {
  const sourceId = config.copyOfTemplateId || config.id;
  const base = MARKETPASS_ADDENDUM_CONFIGS[config.id] || MARKETPASS_ADDENDUM_CONFIGS[sourceId];
  if (!base) return undefined;
  return { config: { ...base, ...config, widthIn: 4.5, heightIn: 11, size: "4.5x11", type: "addendum" }, Render: MarketPassAddendum };
}
