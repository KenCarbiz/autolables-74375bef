// Markup for the approved nine-page AutoLabels.io marketing site. Ported from
// the owner-approved prototype (app.js, showroom.js, addendum.js,
// connected-story.js) so the rendered DOM and the scoped stylesheet stay in
// lockstep with the acceptance captures. Every string here is static, authored
// copy; the only runtime input is the validated plan/interest query value.
import { LEGAL_LINKS } from "@/components/legal/legalLinks";

export type MarketingPage =
  | "home"
  | "documents"
  | "installation"
  | "choices"
  | "records"
  | "marketpass"
  | "recon"
  | "pricing"
  | "access"
  | "acquisition";

export const MARKETING_PATHS: Record<MarketingPage, string> = {
  home: "/",
  documents: "/documents",
  installation: "/installation",
  choices: "/choices",
  records: "/records",
  marketpass: "/marketpass",
  recon: "/used-inventory",
  pricing: "/pricing",
  access: "/dealer-inquiry",
  acquisition: "/acquisition-intelligence",
};

export const MARKETING_TITLES: Record<MarketingPage, string> = {
  home: "Home",
  documents: "Documents & Stickers",
  installation: "Installation Verification",
  choices: "Customer Choices & Pricing",
  records: "Records & FTC Alignment",
  marketpass: "MarketPASS",
  recon: "Used Inventory & Reconditioning",
  pricing: "Pricing",
  access: "Dealer Inquiry",
  acquisition: "Acquisition Intelligence",
};

export const MARKETING_DESCRIPTIONS: Record<MarketingPage, string> = {
  home: "Window stickers and addendums, proof of installed accessories and clear customer choices, all connected to the vehicle.",
  documents: "Used-car window stickers, the FTC Buyers Guide, and new- and used-car dealer addendums, connected to the vehicle record.",
  installation: "Connect the accessory, the installer and the supporting evidence to the right vehicle.",
  choices: "Make the price clear, keep included equipment visible, and record each genuine optional decision.",
  records: "Bring the reviewed documents, price evidence, installation records and customer choices together.",
  marketpass: "Connect the sticker on the vehicle to a clear shopper experience with documents and next steps.",
  recon: "Connect estimates, manager decisions and preparation work to the same vehicle record. Rolling out.",
  pricing: "Compare the AutoLabels platform areas. Final prices, allocations and module availability are confirmed with your store.",
  access: "Tell us where your store wants to start. We will help define the appropriate scope and rollout.",
  acquisition: "Market data, reconditioning history and estimates brought to the appraisal, with the source behind every number. Planned.",
};

export const PLAN_KEYS = ["essential", "unlimited", "pro"] as const;
export type PlanKey = (typeof PLAN_KEYS)[number];
export const INTEREST_KEYS = ["documents", "evidence", "recon", "acquisition"] as const;

const A = "/marketing";
const path = (p: MarketingPage) => MARKETING_PATHS[p];

const symbol: Record<string, string> = {
  check: '<path d="m5 12 4 4L19 6"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8Zm-10 9 10 5 10-5M2 16l10 5 10-5"/>',
  pen: '<path d="m4 17-1 4 4-1L20 7l-3-3ZM14 7l3 3M12 21h9"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  qr: '<path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h2v2h-2zM19 15h2v6h-6v-2"/>',
  camera: '<path d="M3 7h4l2-3h6l2 3h4v14H3Z"/><circle cx="12" cy="13" r="4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1 1M18 18l1 1M5 19l1-1M18 6l1-1"/>',
  moon: '<path d="M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z"/>',
};

const icon = (n: string) =>
  symbol[n]
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${symbol[n]}</svg>`
    : `<img src="${A}/icons/${n}.svg" width="24" height="24" alt="">`;
const word = () => '<span class="wordmark">auto<span>LABELS</span></span>';
const link = (to: MarketingPage, query = "") => `${path(to)}${query}`;
const btn = (text: string, to: MarketingPage = "access", secondary = false, query = "") =>
  `<a class="button ${secondary ? "secondary" : ""}" href="${link(to, query)}" data-link>${text}</a>`;
const demoBtn = () => `<a class="button" href="${link("access")}" data-link data-demo>Request a Demo</a>`;
const DEMO_ICONS: Record<string, string> = {
  mark: '<path d="M20.4 3.5h-7.2L3.6 13a1.9 1.9 0 0 0 0 2.7l4.8 4.7a1.9 1.9 0 0 0 2.7 0l9.3-9.4Z"/><circle cx="16.6" cy="7.4" r="1"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  external: '<path d="M14 4h6v6m0-6-9 9m7 0v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16.2v.1"/>',
};
const demoIcon = (n: string, size: number) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DEMO_ICONS[n]}</svg>`;
const tag = (text: string, type = "") => `<span class="tag ${type}">${text}</span>`;
const money = (label: string, value: string, cls = "") =>
  `<div class="money-row ${cls}"><span>${label}</span><b>${value}</b></div>`;
const row = (i: string, title: string, sub: string, status = "", type = "") =>
  `<div class="evidence-row">${icon(i)}<div><b>${title}</b><small>${sub}</small></div>${status ? tag(status, type) : ""}</div>`;
const note = (text: string) => `<p class="fineprint">${text}</p>`;
const features = (arr: [string, string, string][]) =>
  `<div class="benefits">${arr.map(([i, t, s]) => `<article>${icon(i)}<div><h3>${t}</h3><p>${s}</p></div></article>`).join("")}</div>`;
const themebar = () =>
  `<div class="themebar"><span>Explore the preview</span><div role="group" aria-label="Preview appearance"><button type="button" data-theme="light" aria-pressed="true">${icon("sun")}Light</button><button type="button" data-theme="dark" aria-pressed="false">${icon("moon")}Dark</button></div></div>`;
const productHeader = (title: string, extra = "") => `<div class="product-top">${word()}<span>${title}</span>${extra}</div>`;
const vehicle = () =>
  `<div class="vehicle-banner"><img src="${A}/sample-vehicle.webp" alt="Illustrative silver SUV" width="1672" height="941" loading="lazy"><div><span class="micro">DEMONSTRATION VEHICLE · AL001</span><h3>Sample Silver SUV</h3></div></div>`;
const frame = (content: string, cls = "") => `<div class="device ${cls}"><div class="device-screen">${content}</div></div>`;
const preview = (content: string, cls = "") =>
  `<div class="preview-column">${themebar()}<div class="preview-stage ${cls}" tabindex="0" data-hover-theme role="group" aria-label="Illustrative product preview; focus or hover for opposite appearance">${frame(content)}</div>${note("Illustrative product interface · sample data")}</div>`;
const cta = (title: string, sub = "A connected workflow for your dealership.") =>
  `<section class="cta-band"><div><h2>${title}</h2><p>${sub}</p></div>${demoBtn()}</section>`;
const intro = (k: string, t: string, s: string) =>
  `<div class="intro"><span class="eyebrow">${k}</span><h1>${t}</h1><p>${s}</p></div>`;
const split = (copy: string, ui: string, cls = "") =>
  `<section class="split ${cls}"><div class="copy">${copy}</div>${preview(ui)}</section>`;
const callout = (title: string, text: string) => `<div class="callout"><b>${title}</b><p>${text}</p></div>`;
const amounts = () =>
  `${money("Base vehicle", "$42,000")}${money("Installed equipment included", "$2,344")}${money("Dealer doc fee included", "$895")}${money("Total advertised price", "$45,239", "total")}`;

// One shared record for the Harte INFINITI QX60 sample across the addendum,
// MarketPASS and Customer Choices presentations.
export const qx60Demo = Object.freeze({
  name: "2027 INFINITI QX60 LUXE",
  dealer: "Harte INFINITI",
  vin: "5N1AL1F86VC331178",
  msrp: 62335,
  equipment: Object.freeze([
    { name: "Ceramic Protection Package", price: 1495 },
    { name: "Door Edge Guard & Handle Cup Protection Package", price: 500 },
    { name: "Street Smart VIN Etch", price: 349 },
  ]),
  optional: Object.freeze({ name: "ValueShield", price: 494 }),
});
export const qx60EquipmentTotal = qx60Demo.equipment.reduce((sum, item) => sum + item.price, 0);
export const qx60Adjusted = qx60Demo.msrp + qx60EquipmentTotal;
export const usd = (amount: number) =>
  amount.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

const qx60ModelPhoto = () =>
  `<span class="qx60-model-photo" role="img" aria-label="Illustrative INFINITI QX60 model photo"></span>`;
const qx60PriceSummary = () =>
  `<span class="micro">SAMPLE ADDENDUM ADJUSTED SUBTOTAL</span><strong class="price">${usd(qx60Adjusted)}</strong>${note("Base vehicle and installed equipment. Taxes, fees and optional products are separate in this sample.")}`;
const qx60PriceRows = () =>
  `${money("Base MSRP", usd(qx60Demo.msrp))}${money("Installed equipment included", usd(qx60EquipmentTotal))}${money("Adjusted subtotal", usd(qx60Adjusted), "total")}`;

function qx60Phone(purpose: "home" | "choices" | "marketpass") {
  const disclosure = purpose === "choices";
  const target: MarketingPage = disclosure ? "documents" : purpose === "home" ? "marketpass" : "choices";
  const label = disclosure ? "See the addendum" : purpose === "home" ? "Explore MarketPASS" : "See customer choices";
  return `<article class="demo-phone" aria-label="${disclosure ? "Sample customer disclosure" : "Sample MarketPASS vehicle record"}">
    <div class="demo-phone-screen">
      <div class="demo-phone-brand">${word()}<span>SAMPLE</span></div>
      ${disclosure ? "" : qx60ModelPhoto()}
      <div class="demo-phone-body">
        <div class="demo-phone-kicker">${qx60Demo.dealer} · ${disclosure ? "Customer disclosure" : "MarketPASS"}</div>
        <h3>${qx60Demo.name}</h3>
        <p class="demo-vin">VIN ${qx60Demo.vin}</p>
        <div class="demo-phone-total"><span>Adjusted subtotal</span><strong>${usd(qx60Adjusted)}</strong></div>
        <div class="demo-phone-row"><span>Base MSRP</span><b>${usd(qx60Demo.msrp)}</b></div>
        <div class="demo-phone-row"><span>Installed equipment included</span><b>${usd(qx60EquipmentTotal)}</b></div>
        ${disclosure ? `<ul class="demo-phone-equipment">${qx60Demo.equipment.map((item) => `<li>${item.name}</li>`).join("")}</ul>` : ""}
        <div class="demo-phone-row demo-phone-option"><span>${qx60Demo.optional.name}<small>Optional · excluded</small></span><b>${usd(qx60Demo.optional.price)}</b></div>
        <p class="demo-phone-note">Sample. Taxes and fees separate.</p>
        <a class="demo-phone-link" href="${path(target)}" data-link>${label}</a>
      </div>
    </div>
  </article>`;
}

function qx60ChoicesPanel() {
  return `${productHeader("Sample customer disclosure")}
    <div class="ui-pad"><div class="ui-title"><div>
    <span class="micro">${qx60Demo.dealer} · ${qx60Demo.name}</span>
    <h3>Included equipment and customer choices.</h3></div>${tag("Sample", "blue")}</div>
    <div class="choice-grid"><div class="ui-card price-card">
    ${qx60PriceSummary()}${qx60PriceRows()}
    <h4 class="included-title">Installed equipment · already included</h4>
    ${qx60Demo.equipment.map((item) => money(item.name, usd(item.price))).join("")}
    </div><div><h4>Optional upgrade</h4><p class="ui-description">Excluded from the adjusted subtotal.</p>
    <div class="optional-product"><div><b>${qx60Demo.optional.name}</b><strong>${usd(qx60Demo.optional.price)}</strong></div>
    <p>Market Value Protection Program.</p><div class="decisions">
    <button type="button" data-election="accept" data-item="valueshield" aria-pressed="false">Accept</button>
    <button type="button" data-election="decline" data-item="valueshield" aria-pressed="false">Decline</button>
    </div></div><div class="selection-total"><span>Selected optional additions</span><b id="added-total">$0</b></div>
    ${note("No optional items selected. Samples only.")}</div></div></div>`;
}

const ADDENDUM_SRC = `${A}/addendum/original-landing-page-capture.png`;
export function addendumArtifact(decorative = false) {
  const description = decorative
    ? ""
    : "Original Harte INFINITI 2027 QX60 LUXE dealer addendum, showing vehicle details, the QR panel, installed equipment, optional upgrades, warranty badge, and the sample price breakdown.";
  return `<span class="addendum-frame"><img src="${ADDENDUM_SRC}" width="1290" height="2796" alt="${description}"></span>`;
}
const originalAddendumPreview = () => `<figure class="original-addendum-preview">
    <button class="addendum-art-button" type="button" data-expand-addendum aria-label="Enlarge the original Harte INFINITI addendum">
      ${addendumArtifact(true)}
    </button>
    <figcaption>Original landing page sample</figcaption>
    <button class="addendum-open" type="button" data-expand-addendum>View full addendum</button>
  </figure>`;
export const addendumDialogMarkup = () => `<div class="addendum-modal-header">
      <div><h2 id="original-addendum-title">Harte INFINITI addendum</h2>
      <p>Original landing page sample</p><a href="${path("marketpass")}" data-link data-addendum-next>Open this QX60 in MarketPASS</a></div>
      <form method="dialog"><button type="submit" autofocus>Close</button></form>
    </div><div class="addendum-modal-paper">${addendumArtifact()}</div>`;

type ProofKey = "home" | "choices" | "records" | "marketpass";
const proofNames: Record<ProofKey, [string, string]> = {
  home: ["MarketPASS", "Connected record"],
  choices: ["Customer copy", "Interactive choices"],
  records: ["Vehicle checks", "Record packet"],
  marketpass: ["Customer view", "Document view"],
};
function proofPreview(key: ProofKey, ui: string) {
  const a = proofNames[key];
  const label =
    key === "home" || key === "marketpass" ? "MARKETPASS" : key === "choices" ? "CUSTOMER PRICE & DISCLOSURE RECORD" : "VEHICLE DATA RECORD";
  const art =
    key === "records"
      ? `<img src="${A}/current-site/records-iphone-transparent.png" alt="Illustrative vehicle verification preview" width="1000" height="1573">`
      : qx60Phone(key);
  return `<div class="proof-column" data-proof="${key}"><div class="proof-tabs" role="group" aria-label="Product view"><button type="button" data-proof-view="art" aria-pressed="true">${a[0]}</button><button type="button" data-proof-view="ui" aria-pressed="false">${a[1]}</button></div><div class="proof-art"><span class="proof-label">${label}</span>${art}<p>${key === "records" ? "Illustrative vehicle verification preview" : "Harte INFINITI · Connected QX60 sample"}</p></div><div class="proof-native" hidden>${preview(ui)}</div></div>`;
}
const proofSplit = (key: ProofKey, copy: string, ui: string) =>
  `<section class="split proof-split"><div class="copy">${copy}</div>${proofPreview(key, ui)}</section>`;

const homeUI = () =>
  `${productHeader("Connected vehicle record", tag("Sample"))}<div class="vehicle-banner qx60-native-vehicle">${qx60ModelPhoto()}<div><span class="micro">${qx60Demo.dealer}</span><h3>${qx60Demo.name}</h3></div></div><div class="ui-pad home-record"><div class="ui-title"><div><span class="micro">ONE VEHICLE · SUPPORTING RECORD</span><h3>From the lot to the customer.</h3></div>${tag("In review", "blue")}</div><div class="home-proof-grid"><section class="ui-card"><h4>${icon("file")}Documents</h4><p>Window sticker · Buyers Guide<br> New + used dealer addendums</p><div class="card-foot">Version history ${tag("On file")}</div></section><section class="ui-card"><h4>${icon("camera")}Installation evidence</h4><p>Photo, installer and signature<br> linked to the vehicle.</p><div class="card-foot">Ceramic protection ${tag("Reviewed", "green")}</div></section><section class="ui-card"><h4>${icon("pen")}Customer choices</h4><p>Included equipment shown.<br> Optional decisions recorded.</p><div class="card-foot">ValueShield ${tag("Optional")}</div></section></div><div class="home-record-footer"><div><span class="micro">SAMPLE ADJUSTED SUBTOTAL</span><strong>${usd(qx60Adjusted)}</strong></div><p>Installed equipment included.<br> Taxes and fees separate in this sample.</p><a href="${path("records")}" data-link>Explore the vehicle record</a></div></div>`;

const capabilities: [string, string, MarketingPage][] = [
  ["file", "Four document types", "documents"],
  ["camera", "Installation evidence", "installation"],
  ["pen", "Customer choices", "choices"],
  ["shield", "Connected records", "records"],
  ["vehicle", "MarketPASS", "marketpass"],
  ["service", "Inventory & recon", "recon"],
];

const home = () =>
  `<main class="page home v3-home"><section class="home-hero"><div class="hero-copy"><span class="eyebrow">VEHICLE DOCUMENTS. EVIDENCE. CUSTOMER CHOICES.</span><h1>Every vehicle.<br>Clearly documented.</h1><p>Window stickers and addendums. Proof of installed accessories. Clear customer choices—all connected to the vehicle.</p><div class="actions">${demoBtn()}${btn("See the addendum", "documents", true)}</div><div class="home-paths">${capabilities.map(([i, t, r]) => `<a href="${path(r)}" data-link>${icon(i)}<span>${t}</span></a>`).join("")}</div><span class="quiet">Designed to support FTC-aligned disclosure workflows.</span></div>${proofPreview("home", homeUI())}</section>${cta("The documents. The proof. The customer’s choice.", "Used inventory & reconditioning is rolling out.")}</main>`;

export type DocumentKind = "used" | "buyers" | "new" | "addendum";
const docDefs: [DocumentKind, string, string, string][] = [
  ["used", "Used-car window sticker", "Vehicle details, equipment and price", "vehicle"],
  ["buyers", "FTC Buyers Guide", "The prescribed warranty disclosure", "book"],
  ["new", "New-car dealer addendum", "Dealer-added equipment and pricing", "file"],
  ["addendum", "Used-car dealer addendum", "Added equipment for used inventory", "file"],
];

export function paper(kind: DocumentKind) {
  if (kind === "new") return originalAddendumPreview();
  if (kind === "buyers")
    return `<div class="official-guide"><img src="${A}/ftc-buyers-guide-front.png" width="928" height="1200" alt="Official FTC English Buyers Guide front without added branding"><p>Official FTC form · front shown<br> <a href="${A}/ftc-buyers-guide-english.pdf" target="_blank" rel="noopener">Original forms and reverse side</a></p></div>`;
  return `<article class="paper">${word()}<span class="paper-dealer">DEMONSTRATION DEALERSHIP</span><h3>${kind === "used" ? "USED-CAR WINDOW STICKER" : "USED-CAR DEALER ADDENDUM"}</h3>${kind === "used" ? `<img class="paper-vehicle" src="${A}/sample-vehicle.webp" width="1672" height="941" alt="Illustrative SUV">` : ""}<h4>Sample Silver SUV</h4><p>Demonstration vehicle · AL001</p><span class="paper-micro">TOTAL ADVERTISED PRICE</span><strong>$45,239</strong>${amounts()}<div class="paper-equipment"><b>INSTALLED EQUIPMENT INCLUDED ABOVE</b><span>Ceramic protection · Door protection · VIN etch</span></div><div class="paper-qr">${icon("qr")}<div><b>Explore MarketPASS</b><span>DEMO QR · NOT SCANNABLE</span></div></div><p class="paper-exclusion">Government-required tax, title and registration charges additional. Optional, unselected products not included.</p><p class="paper-bottom">Supplemental dealer document · Demonstration only.<br> ${kind === "used" ? "Not a substitute for the FTC Buyers Guide." : "Separate from the original manufacturer sticker."}</p></article>`;
}

const documents = () =>
  `<main class="page detail documents">${intro("DOCUMENTS & STICKERS", "The right document. For every vehicle.", "Four distinct document types, connected to the vehicle record and customer workflow.")}<section class="document-layout"><div class="document-tabs" role="group" aria-label="Document type">${docDefs.map(([id, t, s, i]) => `<button type="button" data-document="${id}" aria-pressed="${id === "new"}">${icon(i)}<span><b>${t}</b><small>${s}</small></span></button>`).join("")}<div class="format-note"><b>Built for the vehicle and the workflow.</b><p>8.5 × 11 in vehicle labels<br> 4.5 × 11 in dealer addendums<br> Separate prescribed Buyers Guide</p></div></div><div class="paper-stage" id="paper-preview" aria-live="polite">${paper("new")}</div><div class="document-story"><span class="eyebrow">CLEARLY DEFINED</span><h2>One record.<br> The correct forms.</h2>${features([["vehicle", "Merchandise the vehicle", "A professional used-car equipment and price summary."], ["file", "Present added equipment", "New- and used-car addendums with clear price treatment."], ["book", "Keep the Buyers Guide distinct", "Use the prescribed form and applicable warranty version."]])}<button type="button" class="text-button" data-modal="documents">Document and print safeguards</button></div></section>${cta("Start with the right document.", "Connect the supporting evidence and customer record.")}</main>`;

const installUI = () =>
  `${productHeader("Installation record")}${vehicle()}<div class="ui-pad"><div class="ui-title"><div><span class="micro">CERAMIC PROTECTION · SAMPLE RECORD</span><h3>The evidence behind the installed claim.</h3></div>${tag("Reviewed", "green")}</div><div class="install-grid"><div class="evidence-photo"><img src="${A}/sample-vehicle.webp" width="1672" height="941" alt="Illustrative vehicle image, not actual installation proof" loading="lazy"><span>${icon("camera")}Illustrative evidence image</span></div><div><div class="data-pair"><span>Installer / company</span><b>Alex Morgan · Demo Detail</b></div><div class="data-pair"><span>Installation recorded</span><b>Nov 27, 2026 · 10:42 AM</b></div><div class="data-pair"><span>Vehicle / product</span><b>AL001 · Ceramic protection</b></div><div class="signature"><span>Installer signature</span><b>Alex Morgan</b><small>Demonstration signature</small></div></div></div><div class="record-bottom">${icon("shield")}Photo + installer record + signature ${tag("Linked to vehicle", "blue")}</div></div>`;
const installation = () =>
  `<main class="page detail installation">${intro("INSTALLATION VERIFICATION", "Show the work behind the claim.", "Connect the accessory, the installer and the supporting evidence to the right vehicle.")} ${split('<h2>Capture the work.</h2><p>One record for the photo, installer and sign-off.</p><button type="button" class="text-button" data-modal="installation">Explore evidence fields</button>', installUI())}${cta("A stronger record starts with the work.", "From installer evidence to the customer’s reviewed document.")}</main>`;

const choices = () =>
  `<main class="page detail choices">${intro("CUSTOMER CHOICES & PRICING", "What’s included. What they choose.", "Make the price clear, keep included equipment visible, and record each genuine optional decision.")} ${proofSplit("choices", features([["payment", "Show the price breakdown", "See how the base price and installed equipment make up the sample subtotal."], ["check", "Acknowledge included equipment", "Show the items already in that total without adding them twice."], ["pen", "Record optional acceptance", "Present each additional product, price and accepted or declined choice."]]) + callout("Clarity before the signature.", "The customer’s record should reflect the actual price and choices presented.") + '<button type="button" class="text-button" data-modal="pricing">Read the pricing safeguards</button>', qx60ChoicesPanel())}${cta("The price is clear. The choice is recorded.", "Keep reviewed documents and customer decisions together.")}</main>`;

const recordsUI = () =>
  `${productHeader("Vehicle evidence record")}<div class="ui-pad"><div class="ui-title"><div><span class="micro">SAMPLE SILVER SUV · AL001</span><h3>The record behind the transaction.</h3></div>${tag("Sample packet")}</div><div class="record-summary"><div><b>4</b><span>Document versions</span></div><div><b>3</b><span>Install records</span></div><div><b>2</b><span>Product decisions</span></div></div><div class="record-lines">${row("file", "Reviewed document set", "Version 03 · presented with the customer price", "On file")}${row("camera", "Installer evidence", "Photos, installer identity and sign-off", "Linked", "green")}${row("pen", "Customer decisions", "Included items acknowledged · optional elections retained", "Recorded", "blue")}${row("payment", "Advertised-price evidence", "Dealer page observation · source and time retained", "Observed")}${row("shield", "Export manifest", "Content hashes for comparison with retained originals", "SHA-256")}</div><div class="record-bottom">${icon("clock")}Changes and document versions stay attributable.</div></div>`;
const records = () =>
  `<main class="page detail records">${intro("RECORDS & FTC ALIGNMENT", "The record behind the transaction.", "Bring the reviewed documents, price evidence, installation records and customer choices together.")} ${proofSplit("records", features([["layers", "Retain the reviewed version", "Connect the signature and choices to the actual document."], ["camera", "Keep supporting evidence close", "Installation records and observed price evidence stay with the vehicle."], ["shield", "Retrieve a reviewable packet", "Organize evidence and a content-hash manifest for later review."]]) + callout("Designed to support FTC-aligned workflows.", "A documented record supports review; it does not guarantee compliance or a legal outcome.") + '<button type="button" class="text-button" data-modal="records">Explore the record safeguards</button>', recordsUI())}${cta("Be ready to show the supporting record.", "The document. The evidence. The actual customer decision.")}</main>`;

const marketUI = () =>
  `${productHeader("MarketPASS")}<div class="vehicle-banner qx60-native-vehicle">${qx60ModelPhoto()}<div><span class="micro">${qx60Demo.dealer} · VIN ${qx60Demo.vin}</span><h3>${qx60Demo.name}</h3></div></div><div class="ui-pad market-grid"><div>${qx60PriceSummary()}${qx60PriceRows()}${note("ValueShield is optional and excluded from this subtotal.")}</div><div><h3>Your vehicle documents.</h3>${row("file", "Harte INFINITI addendum", "Installed items and optional upgrade")}${row("shield", "Source checks", "Unavailable in this demonstration")}<a href="${path("documents")}" data-link class="mock-button">View the addendum</a> <a href="${path("choices")}" data-link class="mock-button">See customer choices</a></div></div>`;
const marketpass = () =>
  `<main class="page detail marketpass">${intro("MARKETPASS", "The vehicle story. In their hands.", "Connect the sticker on the vehicle to a clear shopper experience with documents and next steps.")} ${proofSplit("marketpass", features([["qr", "Connect print to digital", "Help shoppers move from the vehicle label to MarketPASS."], ["file", "Put the documents within reach", "Present the vehicle information and available supporting documents."], ["message", "Keep the next step clear", "Give shoppers a way to ask a question or request a visit."]]) + callout("The shopper experience within AutoLabels.", "Private recon costs, margins and internal notes stay outside the customer view.") + btn("Explore documents", "documents", true), marketUI())}${cta("A connected experience on every vehicle.", "Clear vehicle information. A useful next step.")}</main>`;

const reconUI = () =>
  `${productHeader("Used inventory & reconditioning", tag("Rolling out", "blue"))}<div class="ui-pad"><div class="ui-title"><div><span class="micro">SAMPLE WORKFLOW · INTERNAL DEALER VIEW</span><h3>From intake to retail readiness.</h3></div>${tag("In preparation")}</div><div class="recon-metrics"><div><span>Stock</span><b>AL001</b></div><div><span>Estimate</span><b>$1,280</b></div><div><span>Approved</span><b>$980</b></div><div><span>Preparation</span><b>In progress</b></div></div><div class="recon-steps">${["Intake", "Estimate", "Approval", "Work", "Ready review"].map((t, i) => `<span class="${i < 3 ? "complete" : i === 3 ? "current" : ""}">${i < 3 ? icon("check") : icon("clock")}<b>${t}</b></span>`).join("")}</div><div class="recon-table"><div class="table-header"><span>Work item / owner</span><span>Amount</span><span>State</span></div><div><span><b>Brake service</b><small>Service department</small></span><span>$640</span>${tag("In progress", "blue")}</div><div><span><b>Detail & finish</b><small>Demo Detail</small></span><span>$340</span>${tag("Scheduled")}</div><div><span><b>Wheel refinish</b><small>Manager decision required</small></span><span>$300</span>${tag("Deferred", "amber")}</div></div><div class="record-bottom">${icon("clock")}Retail readiness ${tag("Awaiting final review", "amber")}</div>${note("Internal preparation costs are not customer charges. Sample workflow only.")}</div>`;
const recon = () =>
  `<main class="page detail recon">${intro("USED INVENTORY & RECONDITIONING · ROLLING OUT", "From intake to retail readiness.", "Connect estimates, manager decisions and preparation work to the same vehicle record.")} ${split("<h2>See what’s ready for retail.</h2><p>Follow the vehicle from intake through final review.</p>" + btn("Register rollout interest", "access", false, "?interest=recon"), reconUI())}${cta("Know what needs work. See what’s ready.", "Keep preparation status separate from availability and publication.")}</main>`;

const acquisitionUI = () =>
  `${productHeader("Acquisition intelligence", tag("Planned", "amber"))}<div class="ui-pad"><div class="ui-title"><div><span class="micro">PLANNED WORKFLOW · INTERNAL DEALER VIEW</span><h3>The appraisal, with its sources.</h3></div>${tag("Not available yet")}</div><div class="record-lines">${row("vehicle", "Market data", "Each value shows its source, date, mileage and trim", "Planned", "amber")}${row("service", "Reconditioning estimate", "Drawn from the vehicle's own Get Ready history", "Planned", "amber")}${row("layers", "Confidence range", "A range with its assumptions, never a single guaranteed number", "Planned", "amber")}${row("pen", "Appraiser decision", "The manager's number stays the decision and is recorded", "Planned", "amber")}</div>${note("Planned capability. No values are shown because none are produced yet.")}</div>`;
const acquisition = () =>
  `<main class="page detail recon acquisition">${intro("ACQUISITION INTELLIGENCE · PLANNED", "Better information. Better acquisition decisions.", "Bring market data, reconditioning history and estimates to the appraisal, with the source behind every number.")} ${split("<h2>Know what you are buying.</h2><p>Connected to AutoCurb so the appraisal and the vehicle record share one history. In testing; not yet available to dealers.</p>" + btn("Register interest", "access", false, "?interest=acquisition"), acquisitionUI())}${cta("From acquisition to delivery, one vehicle record.", "Acquisition intelligence is planned. Documents, stickers and MarketPASS are available today.")}</main>`;

const plans: [string, string, string[], PlanKey][] = [
  ["Essential", "Documents for your inventory.", ["Four core document types", "Branded vehicle labels and addendums", "Buyers Guide workflow", "Connected MarketPASS"], "essential"],
  ["Unlimited", "Scale the everyday workflow.", ["Everything in Essential", "Expanded inventory workflow", "Document rules and configuration", "Team onboarding"], "unlimited"],
  ["Compliance Pro", "Connect choices and evidence.", ["Installation evidence workflow", "Advertised-price review", "Customer decisions and records", "Record packet and review tools"], "pro"],
];
export const PLAN_NAMES: Record<PlanKey, string> = { essential: "Essential", unlimited: "Unlimited", pro: "Compliance Pro" };

const pricing = () =>
  `<main class="page detail pricing">${intro("PLANS & PLATFORM SCOPE", "The right workflow for your rooftop.", "Compare the platform areas. Final prices, allocations and module availability are confirmed with your store.")}<section class="plans">${plans.map(([n, s, l, k], i) => `<article class="plan ${i === 1 ? "featured" : ""}"><span class="eyebrow">${i === 1 ? "GROWING INVENTORY" : i === 2 ? "EVIDENCE & RECORDS" : "DOCUMENT WORKFLOW"}</span><h2>${n}</h2><p>${s}</p>${k === "pro" ? `<div class="price-pending">$899 / month<span>Per rooftop · scope and limits apply</span></div>` : `<div class="price-pending">Confirm current pricing<span>Per rooftop · scope and limits apply</span></div>`}<ul>${l.map((t) => `<li>${icon("check")}${t}</li>`).join("")}</ul>${btn("Discuss " + n, "access", i !== 1, "?plan=" + k)}</article>`).join("")}</section><div class="pricing-note">${icon("service")}<p><b>Used inventory & reconditioning is rolling out.</b> Confirm availability and plan inclusion separately.</p><button type="button" class="text-button" data-modal="plans">About this pricing preview</button></div>${cta("Let’s configure the right platform for your store.", "Documents, evidence and customer workflows—clearly scoped.")}</main>`;

const inquiryFields = (plan: string, interest: string | null, planLine: string) =>
  `<label>Full name<input name="name" required autocomplete="name" placeholder="Your name" maxlength="120"></label><label>Work email<input name="email" required type="email" autocomplete="email" placeholder="you@dealership.com" maxlength="200"></label><label>Dealership<input name="dealership" required autocomplete="organization" placeholder="Dealership or group" maxlength="160"></label><div class="form-pair"><label>Phone <small>Optional</small><input name="phone" type="tel" autocomplete="tel" placeholder="Phone number" maxlength="40"></label><label>Workflow interest<select name="interest"><option value="">Help me choose</option><option value="documents" ${interest === "documents" ? "selected" : ""}>Documents & stickers</option><option value="evidence" ${interest === "evidence" ? "selected" : ""}>Evidence & customer choices</option><option value="recon" ${interest === "recon" ? "selected" : ""}>Used inventory & recon</option><option value="acquisition" ${interest === "acquisition" ? "selected" : ""}>Acquisition intelligence (planned)</option></select></label></div><input name="plan" type="hidden" value="${plan}"><div class="alm-hp" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>${planLine}<p class="fineprint">Sent to the AutoLabels team. We use these details only to reply to your inquiry.</p><div class="form-status" role="status" aria-live="polite"></div><button class="button" type="submit">Request a demo</button><p class="fineprint">Review our <a href="/privacy" data-link>Privacy Policy</a>, <a href="/terms" data-link>Terms</a>, <a href="/sms-terms" data-link>SMS Terms</a> and <a href="/privacy-choices" data-link>Your Privacy Choices</a>. This request does not enroll you in marketing texts.</p>`;

export const DEMO_CALENDAR_URL = "https://cal.com/ken-criscione";

function demoDialogMarkup() {
  const sep = '<span aria-hidden="true">· </span>';
  const calendar = (cls: string) => `<a class="${cls}" href="${DEMO_CALENDAR_URL}" target="_blank" rel="noopener noreferrer">Open calendar in a new tab<span class="sr-only"> (opens Cal.com)</span>${demoIcon("external", 14)}</a>`;
  return `<dialog class="alm-demo" id="alm-demo" data-state="loading" aria-labelledby="alm-demo-title" aria-describedby="alm-demo-subtitle"><header class="demo-head"><span class="demo-badge">${demoIcon("mark", 22)}</span><div class="demo-head-copy"><h2 id="alm-demo-title">Schedule an auto(LABELS) demo</h2><p id="alm-demo-subtitle">Choose an available time on Cal.com</p></div><button type="button" class="demo-close" data-demo-close aria-label="Close scheduler" autofocus>${demoIcon("close", 22)}</button></header><div class="demo-body"><div class="demo-scroll"><div class="demo-embed" data-cal-embed></div></div><div class="demo-loading" role="status"><span class="demo-spinner" aria-hidden="true"></span><p>Loading the scheduler…</p></div><div class="demo-blocked" role="alert"><span class="demo-alert">${demoIcon("alert", 22)}</span><h3>The scheduler didn’t load.</h3><p>It is embedded from Cal.com, and some networks and browser extensions block that. Nothing is wrong with your booking. The routes below reach the same place.</p><div class="demo-actions">${calendar("demo-action primary")}<a class="demo-action" href="${link("access")}" data-link>Send a demo request</a></div><p class="demo-note">The request form is served from this site, so it reaches us even when the scheduler is blocked.</p></div></div><footer class="demo-footer"><span>Scheduling by Cal.com, which receives your IP address</span><span class="demo-sep">${sep}<a class="demo-utility" href="/privacy#booking-privacy" target="_blank" rel="noopener">Booking privacy<span class="sr-only"> (opens in a new tab)</span></a></span><span class="demo-sep demo-recovery">${sep}${calendar("demo-utility")}</span><span class="demo-sep demo-recovery">${sep}<a class="demo-utility" href="${link("access")}" data-link>Send a request</a></span></footer></dialog>`;
}

function access(search: string) {
  const p = new URLSearchParams(search);
  const plan = (PLAN_KEYS as readonly string[]).includes(p.get("plan") ?? "") ? (p.get("plan") as PlanKey) : "";
  const interest = p.get("interest");
  const planLine = plan ? `<p class="fineprint" data-plan-intent>Plan of interest: <b>${PLAN_NAMES[plan]}</b></p>` : "";
  return `<main class="page detail access">${intro("DEALER INQUIRY", "Let’s connect your vehicle workflow.", "Tell us where your store wants to start. We’ll help define the appropriate scope and rollout.")}<section class="inquiry-layout"><div class="copy"><h2>From vehicle documents<br> to a connected record.</h2>${features([["file", "Start with the documents", "Window stickers, Buyers Guides and new + used addendums."], ["camera", "Connect proof and customer choices", "Installation records, price presentation and product elections."], ["service", "Plan for reconditioning", "Register interest in the upcoming used-inventory workflow."]])}${callout("A clear first conversation.", "Confirm inventory setup, plan scope and module availability for your rooftop.")}</div><form id="inquiry" data-inquiry novalidate><span class="eyebrow">REQUEST A DEMO</span><h2>Tell us about your store.</h2>${inquiryFields(plan, interest, planLine)}</form></section></main>`;
}

const pageMarkup: Record<MarketingPage, (search: string) => string> = {
  home, documents, installation, choices, records, marketpass, recon, pricing, access, acquisition,
};

const productMenu: MarketingPage[] = ["documents", "installation", "choices", "records", "marketpass", "acquisition"];

export function renderMarketingPage(page: MarketingPage, search: string) {
  const current = (r: MarketingPage) => (page === r ? 'aria-current="page"' : "");
  return `<header class="site-header"><a class="logo" href="/" data-link aria-label="AutoLabels home">${word()}</a><button type="button" class="menu-toggle" aria-label="Menu" aria-expanded="false" aria-controls="alm-nav">${icon("menu")}</button><nav id="alm-nav" aria-label="Main navigation"><div class="product-menu"><button type="button" id="product-toggle" aria-expanded="false" aria-controls="product-links">Product ${icon("chevron")}</button><div id="product-links">${productMenu.map((x) => `<a href="${path(x)}" data-link ${current(x)}>${MARKETING_TITLES[x]}</a>`).join("")}</div></div><a href="${path("documents")}" data-link ${current("documents")}>Documents & Stickers</a><a href="${path("recon")}" data-link ${current("recon")}>Inventory & Recon ${tag("Rolling out")}</a><a href="${path("pricing")}" data-link ${current("pricing")}>Pricing</a><a class="nav-login" href="/login" data-link>Login</a>${demoBtn()}</nav></header>${pageMarkup[page](search)}<footer class="site-footer"><span>© 2026 AutoLabels.io <span class="divider">|</span> Demo people, vehicles and data are illustrative</span><div><a href="${path("records")}" data-link>FTC alignment</a>${LEGAL_LINKS.map((l) => `<a href="${l.path}" data-link>${l.label}</a>`).join("")}</div></footer><dialog id="alm-dialog" aria-labelledby="alm-dialog-title"><div><h2 id="alm-dialog-title"></h2><button type="button" id="alm-dialog-close" aria-label="Close dialog">${icon("close")}</button></div><p id="alm-dialog-body"></p></dialog><dialog id="original-addendum-dialog" aria-labelledby="original-addendum-title">${addendumDialogMarkup()}</dialog>${page === "access" ? "" : demoDialogMarkup()}`;
}

export const MODAL_COPY: Record<string, [string, string]> = {
  documents: ["The documents stay distinct.", "Used-car window stickers and dealer addendums are supplemental documents. The official Buyers Guide has prescribed formatting, warranty, display and final-copy requirements. Use applicable state alternatives. Supplemental marketing documents do not replace it."],
  installation: ["Evidence supports the installed claim.", "The sample shows an installer, vehicle/product, installation time, photo and signature. Submitted evidence and reviewed verification stay distinct. A demonstration image is not actual proof of an installation."],
  pricing: ["A clear price and a genuine choice.", "Include mandatory dealer charges in the actual advertised total. Show included equipment without charging again. Separate genuinely optional additions and record affirmative customer decisions. Installation alone does not make an extra charge mandatory."],
  records: ["A reviewable record, not a guaranteed outcome.", "Retain the reviewed document, customer decisions and supporting evidence. Content hashes support comparison against retained originals. Hashes alone do not establish immutable storage or guarantee legal defensibility."],
  plans: ["Plan scope is confirmed with your store.", "Prices, inclusions, fees, limits and rollout availability are confirmed for each rooftop before an agreement. This page compares platform areas only and is not an offer."],
};

export const SCENES: Record<MarketingPage, { alt: string; position: string }> = {
  home: { alt: "A glass-front dealership at blue hour, with vehicles outside the illuminated showroom", position: "center center" },
  documents: { alt: "A showroom SUV with an illustrative dealer addendum on its side glass", position: "72% center" },
  installation: { alt: "Installer photographing a fitted accessory in the dealership bay", position: "center 57%" },
  choices: { alt: "Smiling customer and finance manager reviewing and signing a disclosure", position: "77% center" },
  records: { alt: "Dealership staff reviewing documents and the digital vehicle record", position: "center center" },
  marketpass: { alt: "Shopper using a phone to scan a dealership window label", position: "center center" },
  recon: { alt: "Dealership reconditioning staff reviewing a vehicle in a prep bay", position: "center 51%" },
  pricing: { alt: "Dealership leaders reviewing their operations in a showroom meeting area", position: "center 36%" },
  access: { alt: "Dealership team meeting for a product walkthrough", position: "center 33%" },
  acquisition: { alt: "Dealership leaders reviewing their operations in a showroom meeting area", position: "center 36%" },
};

export const SCENE_SELECTOR: Record<MarketingPage, string> = {
  home: ".home-hero",
  documents: ".document-story",
  installation: ".split > .copy",
  choices: ".proof-art",
  records: ".proof-art",
  marketpass: ".proof-art",
  recon: ".split > .copy",
  pricing: ".intro",
  access: ".inquiry-layout > .copy",
  acquisition: ".split > .copy",
};
