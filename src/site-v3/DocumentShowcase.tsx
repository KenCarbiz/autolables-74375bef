import { useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon, MoneyRow, Wordmark, type IconName } from "./primitives";
import { siteV3Assets } from "./routes";

export type DocumentKind = "used" | "buyers" | "new" | "addendum";

export const documentDefs: readonly { id: DocumentKind; title: string; sub: string; icon: IconName }[] = [
  { id: "used", title: "Used-car window sticker", sub: "Vehicle details, equipment and price", icon: "vehicle" },
  { id: "buyers", title: "FTC Buyers Guide", sub: "The prescribed warranty disclosure", icon: "book" },
  { id: "new", title: "New-car dealer addendum", sub: "Dealer-added equipment and pricing", icon: "file" },
  { id: "addendum", title: "Used-car dealer addendum", sub: "Added equipment for used inventory", icon: "file" },
];

const paperTitles: Record<Exclude<DocumentKind, "buyers">, string> = {
  used: "USED-CAR WINDOW STICKER",
  new: "NEW-CAR DEALER ADDENDUM",
  addendum: "USED-CAR DEALER ADDENDUM",
};

export function OfficialBuyersGuide() {
  return (
    <div className="official-guide">
      <img
        src={siteV3Assets.buyersGuideFront}
        width={928}
        height={1200}
        alt="Official FTC English Buyers Guide front without added branding"
      />
      <p>
        Official FTC form · front shown
        <br />{" "}
        <a href={siteV3Assets.buyersGuidePdf} target="_blank" rel="noopener noreferrer">
          Original forms and reverse side
        </a>
      </p>
    </div>
  );
}

export function MarketingPaper({ kind }: { kind: Exclude<DocumentKind, "buyers"> }) {
  return (
    <article
      className="paper"
      aria-label={`Marketing preview of a ${paperTitles[kind].toLowerCase()}; not a production print master`}
    >
      <Wordmark />
      <span className="paper-dealer">DEMONSTRATION DEALERSHIP</span>
      <h3>{paperTitles[kind]}</h3>
      {kind === "used" ? (
        <img
          className="paper-vehicle"
          src={siteV3Assets.sampleVehicle}
          width={1672}
          height={941}
          alt="Illustrative SUV"
        />
      ) : null}
      <h4>Sample Silver SUV</h4>
      <p>Demonstration vehicle · AL001</p>
      <span className="paper-micro">TOTAL ADVERTISED PRICE</span>
      <strong>$45,239</strong>
      <MoneyRow label="Base vehicle" value="$42,000" />
      <MoneyRow label="Installed equipment included" value="$2,344" />
      <MoneyRow label="Dealer doc fee included" value="$895" />
      <MoneyRow label="Total advertised price" value="$45,239" total />
      <div className="paper-equipment">
        <b>INSTALLED EQUIPMENT INCLUDED ABOVE</b>
        <span>Ceramic protection · Door protection · VIN etch</span>
      </div>
      <div className="paper-qr">
        <Icon name="qr" />
        <div>
          <b>Explore MarketPASS</b>
          <span>DEMO QR · NOT SCANNABLE</span>
        </div>
      </div>
      <p className="paper-exclusion">
        Government-required tax, title and registration charges additional. Optional, unselected products not
        included.
      </p>
      <p className="paper-bottom">
        Supplemental dealer document · Marketing preview, not a print master.
        <br />{" "}
        {kind === "used" ? "Not a substitute for the FTC Buyers Guide." : "Separate from the original manufacturer sticker."}
      </p>
    </article>
  );
}

/** The four document selectors (a vertical tab list) and the paper preview they switch. */
export function DocumentSelector({ defaultKind = "used" }: { defaultKind?: DocumentKind }) {
  const [kind, setKind] = useState<DocumentKind>(defaultKind);
  const base = useId();
  const tabRefs = useRef<Partial<Record<DocumentKind, HTMLButtonElement | null>>>({});

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = documentDefs.findIndex((d) => d.id === kind);
    const last = documentDefs.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: index === last ? 0 : index + 1,
      ArrowRight: index === last ? 0 : index + 1,
      ArrowUp: index === 0 ? last : index - 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const next = documentDefs[moves[event.key]].id;
    setKind(next);
    tabRefs.current[next]?.focus();
  };

  return (
    <>
      <div className="document-tabs">
        <div
          className="document-tablist"
          role="tablist"
          aria-label="Document type"
          aria-orientation="vertical"
          onKeyDown={onKeyDown}
        >
          {documentDefs.map((d) => (
            <button
              key={d.id}
              ref={(el) => {
                tabRefs.current[d.id] = el;
              }}
              type="button"
              role="tab"
              id={`${base}-${d.id}`}
              data-document={d.id}
              aria-controls={`${base}-preview`}
              aria-selected={kind === d.id}
              tabIndex={kind === d.id ? 0 : -1}
              onClick={() => setKind(d.id)}
            >
              <Icon name={d.icon} />
              <span>
                <b>{d.title}</b>
                <small>{d.sub}</small>
              </span>
            </button>
          ))}
        </div>
        <div className="format-note">
          <b>Built for the vehicle and the workflow.</b>
          <p>
            8.5 × 11 in vehicle labels
            <br /> 4.5 × 11 in dealer addendums
            <br /> Separate prescribed Buyers Guide
          </p>
        </div>
      </div>
      <div
        className="paper-stage"
        id={`${base}-preview`}
        role="tabpanel"
        aria-labelledby={`${base}-${kind}`}
        data-preview={kind}
      >
        {kind === "buyers" ? <OfficialBuyersGuide /> : <MarketingPaper kind={kind} />}
      </div>
    </>
  );
}
