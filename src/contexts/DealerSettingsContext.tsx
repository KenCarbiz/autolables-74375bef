import type { MarketPassPilot } from "../../supabase/functions/public-listing-view/marketpassPilot";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, ReactNode } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTenant } from "@/contexts/TenantContext";
import { mapAutocurbProfile } from "@/lib/autocurbProfile";
import { isPlatformLogoAsset } from "@/lib/dealerIdentity";
import type { DealerProgram } from "@/lib/dealerPrograms";
import type { OemFactoryWarranty, CpoProgram } from "@/lib/oemWarranty";
import type { DocumentRules } from "@/lib/documentRules";
import { DEFAULT_STICKY_BUTTONS, type StickyBottomButtons } from "@/lib/stickyButtons";
import { DEFAULT_CONTACT_ROUTING, type CustomerPassportContactSettings, type PassportAgent } from "@/lib/passportRouting";
import type { IihsAward } from "@/lib/iihsAwards";
import { DEFAULT_TODAYS_PRICE_CUSTOM, type TodaysPriceMode, type TodaysPriceCustom } from "@/lib/todaysPrice";
import type { LabelDefaults } from "@/lib/labelDefaults";
import type { MarketDemandCompSettings } from "@/lib/compStrategy";
import { DEFAULT_PRICE_LABEL, type PriceLabelSetting } from "@/lib/priceModel";

// A configurable internal recon/service the dealer routes to a responsible
// party. Non-customer charge — tracked as the store's own cost.
export interface GetReadyService {
  name: string;
  responsible_name: string;
  responsible_email: string;
  cost: string;
}

// A preprinted recon line the service team can one-tap into an estimate, so
// common work isn't re-typed every time. `uses` lets the system surface the
// most-used ones first (self-aware common services).
export interface ReconCannedService {
  label: string;
  category: string;   // mechanical | safety | tires | glass | cosmetic | interior | detail | keys | sublet
  severity: string;   // required | recommended
  labor_cost: number;
  parts_cost: number;
  uses?: number;
}

// ── Window-sticker PRINT templates ──────────────────────────────
// Each dealer stores how they physically print a given document onto
// label stock. Two modes:
//   - "blank": AutoLabels prints the FULL designed sticker onto blank
//     stock. Only the label SIZE matters.
//   - "preprinted": the dealer feeds their own pre-printed label stock
//     (branding/header/footer already printed, e.g. AutoExperts USA
//     stock) and AutoLabels fills ONLY the empty content area with the
//     vehicle data block + QR. Needs the artwork image (for on-screen
//     alignment) plus the content-area rectangle that data flows into.
export type StickerDocType = "new_window" | "used_window" | "new_addendum" | "used_addendum";

// The empty region on pre-printed stock that AutoLabels fills with the
// vehicle data block. All values are a percentage of the label (0–100).
export interface StickerContentArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StickerPrintTemplate {
  mode: "blank" | "preprinted";
  width: string;        // label width, inches
  height: string;       // label height, inches
  artwork_url: string;  // pre-printed stock artwork (preprinted mode only)
  content_area: StickerContentArea;
  // What the dealer wants printed into the pre-printed fill area. Vehicle ID
  // and the QR always print; equipment + pricing are dealer's choice so the
  // same engine can drive sparse (AutoExperts-style) or full-data stock.
  fill_equipment: boolean;
  fill_pricing: boolean;
}

// Default content area roughly matches the open white region on common
// pre-printed dealer stock (header band on top, footer band on bottom).
export const DEFAULT_CONTENT_AREA: StickerContentArea = { x: 6, y: 24, width: 88, height: 54 };

export const DEFAULT_STICKER_TEMPLATE: StickerPrintTemplate = {
  mode: "blank",
  width: "8.5",
  height: "11",
  artwork_url: "",
  content_area: { ...DEFAULT_CONTENT_AREA },
  fill_equipment: true,
  fill_pricing: true,
};

export const STICKER_DOC_LABELS: Record<StickerDocType, string> = {
  new_window: "New-car window sticker",
  used_window: "Used-car window sticker",
  new_addendum: "New-car addendum",
  used_addendum: "Used-car addendum",
};

const defaultStickerTemplates = (): Record<StickerDocType, StickerPrintTemplate> => ({
  new_window: { ...DEFAULT_STICKER_TEMPLATE, content_area: { ...DEFAULT_CONTENT_AREA } },
  used_window: { ...DEFAULT_STICKER_TEMPLATE, content_area: { ...DEFAULT_CONTENT_AREA } },
  new_addendum: { ...DEFAULT_STICKER_TEMPLATE, content_area: { ...DEFAULT_CONTENT_AREA } },
  used_addendum: { ...DEFAULT_STICKER_TEMPLATE, content_area: { ...DEFAULT_CONTENT_AREA } },
});

// Factory Build Record pipeline controls, read by the sticker orchestrator and
// the passport surfaces. Auto-publish stays per-condition: used/CPO records
// default to auto-publish, new-car records default to manager review.
export interface FactoryStickerSettings {
  enabled: boolean;
  /** Manufacturer-style reproductions for used/CPO inventory. Supplemental
   *  original-equipment history: on by default, always disclosed as a
   *  reproduction, and never a substitute for the FTC Buyers Guide or the
   *  Used Car Sticker. */
  used_reproduction: boolean;
  auto_publish_used: boolean;
  auto_publish_new: boolean;
  show_on_passport: boolean;
  show_qr: boolean;
}

export const DEFAULT_FACTORY_STICKER_SETTINGS: FactoryStickerSettings = {
  enabled: true,
  used_reproduction: true,
  auto_publish_used: true,
  auto_publish_new: false,
  show_on_passport: true,
  show_qr: true,
};

export interface DealerSettings {
  // Branding
  dealer_name: string;
  dealer_tagline: string;
  dealer_logo_url: string;
  primary_color: string;
  // Dealership legal + contact details (appear on the addendum / Buyers
  // Guide and identify the licensed seller). dealer_state is the state the
  // dealer legally operates in and drives state compliance rules.
  dealer_address: string;
  dealer_city: string;
  dealer_state: string;   // 2-letter operating state
  dealer_zip: string;
  dealer_phone: string;
  // IANA timezone for the dealership. Proof deadlines and internal due dates
  // render in the dealership's own time, not the viewer's.
  dealer_timezone: string;
  // Public web presence shown on customer documents. dealer_website_url is the
  // dealership's front door; public_landing_url is an intentionally configured
  // landing page that overrides it and keeps its path.
  dealer_website_url: string;
  public_landing_url: string;
  dealer_principal: string;        // dealer principal / owner of record
  dealer_license_number: string;   // DMV dealer license / ID number
  dealer_oem_brands: string;       // franchised OEM brands (comma-separated)
  // Inventory feed / website verification (Wave 36). The DMS is the
  // authoritative source for inventory + pricing; the new/used inventory
  // website URLs feed the advertised-price-vs-sticker crawl.
  dms_provider: string;            // e.g. CDK, Reynolds, Dealertrack, Tekion
  new_inventory_url: string;       // dealer's New inventory listing page
  used_inventory_url: string;      // dealer's Used inventory listing page
  // Marketplace listing URLs the price-integrity crawler verifies against,
  // so the dealer's website AND the marketplaces match the window sticker.
  cargurus_url: string;
  cars_com_url: string;
  autotrader_url: string;
  capital_one_url: string;
  carfax_url: string;
  // Per-dealer VDP advertised-price extraction. Dealers label their selling
  // price differently (Harte Infiniti = "Harte Deal", others = "Internet
  // Price" / "ePrice" / "Your Price" / "Selling Price"), so the scraper
  // takes a comma-separated, priority-ordered list of label strings to
  // search for next to a dollar amount on the VDP. The strip toggle removes
  // ?type=finance / ?type=lease style params before fetching so the page
  // shows the standard advertised price, not the incentive-conditional one.
  vdp_price_labels: string;
  vdp_strip_finance_params: boolean;
  // Marketing assets shown to shoppers (packet / stickers / portal).
  why_buy_here: string;            // dealership value prop / why buy here
  warranty_programs: string;       // warranty programs offered (free text)
  // Admin 96 Why Buy metadata (rating dates and sources, item ids, award issuers). The flat dealer_* strings stay
  // the values the Passport reads; this key only carries what they cannot.
  why_buy_profile: unknown;
  // Structured dealer value-proposition programs (10yr/100k powertrain,
  // lifetime powertrain, free maintenance, …) with FTC-style value/offer/
  // benefit/disclosure, optional finance requirement, and placement toggles.
  dealer_programs: DealerProgram[];
  // OEM factory-warranty terms per franchised brand, dealer-verified. New cars'
  // passport pulls the matching brand's terms (no in-service date needed — the
  // full term carries forward from sale). Only verified entries feed the
  // passport. CPO programs (OEM-certified + dealer-certified) carry their own
  // coverage/eligibility and surface on CPO listings.
  oem_factory_warranties: OemFactoryWarranty[];
  cpo_programs: CpoProgram[];
  // Dealer-configurable condition terms (comma-separated). The dealer can use
  // their own labels (e.g. "OEM CPO", "Dealer CPO"); each maps to a canonical
  // new/used/cpo value under the hood for storage + compliance gating.
  vehicle_conditions: string;
  // Configurable internal recon/service catalog (non-customer charge). Each
  // service routes to a responsible party (name + email) and carries a default
  // dealer cost; picked when starting a Get-Ready.
  get_ready_services: GetReadyService[];
  // Per-dealer document defaults the sticker/addendum generators pull when a
  // new or used vehicle is started.
  default_new_addendum: string;     // layout id for the new-car addendum sticker
  default_used_window: string;      // layout id for the used-car window sticker
  default_used_addendum: string;    // layout id for the used-car addendum sticker
  default_ftc_warranty: string;     // FTC Buyers Guide warranty designation
  // Per-dealer physical PRINT templates, keyed by document type. Stores the
  // label stock size and (for pre-printed stock) the artwork + the X/Y
  // positions the vehicle data is overlaid into when printing.
  sticker_print_templates: Record<StickerDocType, StickerPrintTemplate>;
  // Feature toggles — what shows on the employee-facing addendum
  feature_vin_decode: boolean;
  feature_buyers_guide: boolean;
  feature_product_rules: boolean;
  feature_product_icons: boolean;
  feature_vin_barcode: boolean;
  feature_lead_capture: boolean;
  feature_cobuyer_signature: boolean;
  feature_custom_branding: boolean;
  feature_ink_saving: boolean;
  feature_spanish_buyers_guide: boolean;
  // Wave 28 — VI / KO / ZH for the CA market. Defaults OFF
  // because the dealer should verify each translation reads
  // correctly for their customer base before enabling.
  feature_multilang_buyers_guide: boolean;
  feature_url_scrape: boolean;
  // Extended feature toggles
  feature_inventory: boolean;
  feature_invoicing: boolean;
  feature_warranty: boolean;
  feature_payroll: boolean;
  feature_analytics: boolean;
  feature_sms: boolean;
  feature_ai_descriptions: boolean;
  feature_blackbook: boolean;
  // Compliance Pro premium stack (gated by tier). When off, the addendum flow
  // runs without the price-integrity gate / scrape verification.
  feature_price_verification: boolean;
  feature_marketcheck_sync: boolean;
  // Addendum sizing & product defaults
  addendum_paper_size: "letter" | "legal" | "half-sheet" | "addendum-strip" | "addendum-half" | "monroney" | "custom";
  addendum_custom_width: string;   // inches
  addendum_custom_height: string;  // inches
  product_default_mode: "all_installed" | "all_optional" | "selective";
  allow_type_override_at_signing: boolean;
  // Dealer documentation fee
  doc_fee_enabled: boolean;
  doc_fee_amount: number;
  doc_fee_state: string;  // 2-letter state code
  // Illustrative APR for the financing-impact disclosure block on the
  // addendum. Null keeps the built-in market-typical scenarios.
  financing_disclosure_apr: number | null;
  // Customer-facing price on the Passport: show the advertised price (before
  // the doc fee) and disclose the fee separately, or show the final website
  // sale price (fee included). Default: advertised_before_doc.
  price_display_mode: "advertised_before_doc" | "website_sale_price";
  // When the nightly check finds the website price disagreeing with ours:
  // "show" keeps the price (labelled unverified), "withhold" shows Contact
  // Dealer for Price until it is reconciled. Read server-side by
  // public-listing-view and autofilm-feed (_shared/priceProof.ts).
  price_mismatch_policy: "show" | "withhold";
  // Customer-facing price LABEL — what the dealer calls their price on the
  // passport (e.g. "Our Price", "Best Price", "Harte Price"). Display text only;
  // it never changes the price value or the doc-fee inclusion above.
  price_label: PriceLabelSetting;
  // Today's Price page — dealer-selected wording mode plus custom copy and
  // calculator toggles. Default is the compliance-safe Payment Estimate; the
  // out-the-door mode is explicit opt-in, never the default.
  todays_price_mode: TodaysPriceMode;
  todays_price_custom: TodaysPriceCustom;
  // Tenant label template defaults — which window sticker / addendum
  // template is in effect per vehicle condition (see lib/labelDefaults).
  label_defaults: LabelDefaults;
  // Customer-facing comp strategy overrides (see lib/compStrategy) — merged
  // over DEFAULT_COMP_SETTINGS; null means pure value-building defaults.
  comp_settings: Partial<MarketDemandCompSettings> | null;
  // Saved configuration for the classic Used Car Sticker builder so every
  // vehicle opens with the store's preferred layout and graphics style.
  used_sticker_options: { mode: string; icon_style: string } | null;
  // Office title/MCO upload. One or more clerk emails (comma/newline separated)
  // get the per-vehicle upload link + QR. Reminders re-send every N days until
  // the title/MCO is on file.
  title_clerk_email: string;
  title_reminders_enabled: boolean;
  title_reminder_days: number;
  title_email_on_intake: boolean;
  // Packet engagement loop. "Packet viewed" alert emails the salesperson/BDC
  // when a shopper opens a vehicle packet (deduped per shopper session). The
  // price-drop watch lets shoppers ask to be notified, and re-engages them by
  // email when the advertised price falls.
  view_notify_enabled: boolean;
  view_notify_email: string;          // comma/newline-separated recipients
  price_drop_watch_enabled: boolean;  // show the "notify me on price drop" opt-in
  price_drop_emails_enabled: boolean; // actually send the re-engagement emails
  // Recon approval gate. Service submits a recon estimate; lines whose total is
  // at/under recon_auto_approve_amount clear automatically, the rest route to
  // the used-car manager (recon_approval_email recipients) to approve/decline.
  recon_auto_approve_amount: number;
  recon_approval_email: string;       // comma/newline-separated UCM recipients
  // ── Nightly-ingest automation spine ──────────────────────────────────────
  // For each downstream flow the dealer chooses "manual" (a person sends/OKs)
  // or "auto" (fires automatically on ingest). The orchestrator reads these.
  ingest_auto_publish: boolean;                // publish the passport on intake (no prep gate)
  require_safety_inspection: boolean;          // finalize gate: signed K-208 required before signing
  require_k208_licensee_certification: boolean;// finalize gate: signed K-208 must also be licensee-certified
  install_safety_net_days: number;             // days after dispatch before an un-proven installed add-on flips to optional
  k208_authority_roles: string[];              // roles whose signed K-208 satisfies the gate ([]=any)
  // ── Service Desk / K-208 policy (read by k208_signer_allowed server-side) ──
  k208_authorized_users: string[];             // explicit per-user signer grants (auth user ids)
  service_overdue_hours: number;               // queue Overdue threshold, hours since intake
  service_pass_all_enabled: boolean;           // allow Pass All Eligible Items in the inspection workspace
  service_failure_photo_required: boolean;     // a failed item needs a photo before the inspection submits
  service_reinspection_managers_only: boolean; // restrict passed-on-reinspection to approve-authority roles
  service_auto_assign: "off" | "round_robin"; // route pending K-208s at release: round-robin to the least-loaded inspector, or manual
  require_install_verification: boolean;       // finalize gate: all preinstalls verified before signing
  ingest_recon_dispatch: "manual" | "auto";   // recon estimate → UCM queue
  ingest_detail_dispatch: "manual" | "auto";  // get-ready → detail shop
  detail_email: string;                        // detail-dept recipient(s) for get-ready dispatch
  detail_default_instructions: string;        // instructions sent with detail get-ready
  service_email: string;                       // service-dept recipient(s) for the K-208 work order
  service_default_instructions: string;       // instructions sent with the service work order
  thirdparty_auto_notify: boolean;             // auto-notify the installer on a preinstall
  getready_drives_addendum: boolean;           // opt-in: a Get-Ready install (photo+signature) marks the product Installed on the addendum and moves the rest to Optional
  title_round_robin: boolean;                  // rotate title requests person-to-person vs all at once
  // Preprinted recon choices service can pick to document faster. Self-aware:
  // frequently-added items can be promoted into this list.
  recon_canned_services: ReconCannedService[];
  // Mobile prep sign-off (/prep/:vin) rules. RO number on Service Install,
  // whether Initial Inventory Detail needs photos, and which service tasks
  // require photo proof (comma-separated task labels).
  prep_require_ro: boolean;
  packet_module_defaults: Record<string, boolean>; // store-wide passport module template
  // Tenant-wide default passport experience version served on /v/:slug.
  // Per-vehicle `passport_version` overrides this when non-"current".
  passport_version?: "current" | "v3" | "experiment";
  prep_detail_photos_required: boolean;
  prep_service_photo_tasks: string;
  // Compliance
  cars_act_mode: boolean;
  retention_years: number;
  // Document workflow rules (approval / stale / packet / passport). Stored as
  // a nested blob; resolved with defaults via getDealerDocumentRules().
  document_rules?: Partial<DocumentRules>;
  required_languages: string[];
  // Privacy notice (dealer uploads their own)
  privacy_notice_enabled: boolean;
  privacy_notice_text: string;
  privacy_notice_url: string;
  // Inventory Command Center V2 — show the Quick Actions panel in the right
  // rail. Off by default for a cleaner executive dashboard.
  inventory_show_quick_actions: boolean;
  // Vehicle Passport — dealer-configurable sticky bottom CTA bar (max 4).
  sticky_bottom_buttons: StickyBottomButtons;
  /** Franchise stores that never retail branded-title vehicles may state so.
   *  Surfaced on the passport as the dealer's own claim, never as a verified
   *  title-record check, and never over a reported brand. */
  title_policy_no_branded: boolean;
  marketpass_public_pilot?: MarketPassPilot | null;
  // Vehicle Passport dealership-trust content (dealer-entered; rendered on the
  // public passport's "Why Buy From This Dealership" + "What Owners Say"). All
  // optional — each badge/review only shows when the dealer provides it.
  dealer_years_in_business: string;   // e.g. "45"
  dealer_satisfaction: string;        // e.g. "98%"
  dealer_bbb_rating: string;          // e.g. "A+"
  dealer_google_rating: string;       // e.g. "4.9"
  dealer_google_count: string;        // e.g. "1248"
  dealer_certifications: string;      // comma-separated award/cert names
  dealer_storefront_url: string;      // dealership photo URL
  dealer_review_sources: string;      // newline list: "Source | rating | quote"
  // Passport sticky-CTA sales advisor (shown in the conversion rail).
  dealer_advisor_name: string;
  dealer_advisor_title: string;       // e.g. "Senior Vehicle Specialist"
  dealer_advisor_photo: string;       // advisor headshot URL
  dealer_advisor_response: string;    // e.g. "Usually replies within 5 minutes"
  // Passport dealership profile — amenities & services (captured at onboarding,
  // editable in admin). Only what the dealer sets is shown on the Passport, so
  // we never assert a capability a store doesn't actually offer.
  dealer_family_owned: string;        // "yes" or ""
  dealer_service_location: string;    // "onsite" | "offsite" | ""
  dealer_service_address: string;     // off-site service department address (optional)
  dealer_delivery: string;            // "none" | "local" | "regional" | "nationwide" | ""
  dealer_financing: string;           // "yes" or ""
  dealer_amenities: string;           // comma-separated (e.g. "Customer lounge, Café, EV charging")
  dealer_services: string;            // comma-separated (e.g. "OEM parts, Warranty repairs, State inspection")
  dealer_hours: string;               // free text (e.g. "Mon–Sat 9–7, Sun closed")
  // Mobile Passport slide-out footer CTA style (default: dealer_availability).
  mobile_slideout_cta_variant: string; // "context_aware" | "two_button" | "dealer_availability" | "progressive"
  // Customer Passport contact routing: which person/team the shopper's
  // Reserve / Trade / Contact actions reach. The shopper never sees the
  // routing logic — public-listing-view resolves it server-side and attaches
  // only the result. Agents live here (per-rooftop roster with availability);
  // rotation memory is written by lead-alert into passport_rotation_state.
  passport_contact_routing: CustomerPassportContactSettings;
  passport_agents: PassportAgent[];
  // Which pieces of the passport payment estimate the shopper sees
  // (payment / down / term / APR). Absent = all shown. See lib/affordability.
  passport_payment_display?: { payment?: boolean; downPayment?: boolean; term?: boolean; interestRate?: boolean };
  passport_rotation_state: Record<string, string>;
  // Per-vehicle agent assignment (VIN → agent id) for Assigned Agent mode.
  vehicle_agent_assignments: Record<string, string>;
  // IIHS Top Safety Pick display. OFF until IIHS grants the dealership
  // written permission (their ratings are copyrighted; text-only statements,
  // dealer-verified per model against iihs.org/ratings/top-safety-picks).
  iihs_awards_enabled: boolean;
  iihs_awards: IihsAward[];
  // Kill switch for the dealer-paid CARFAX/AutoCheck report links on the
  // passport. Links themselves are per-vehicle (harvested from the dealer's
  // own VDP or entered manually); this hides all of them instantly — e.g.
  // if the CARFAX subscription lapses and links would land on a paywall.
  history_report_links_enabled: boolean;
  // Factory Build Record generation + publishing controls (Admin > Label
  // Templates > Factory Build Records).
  factory_sticker: FactoryStickerSettings;
}

export const DEFAULT_SETTINGS: DealerSettings = {
  dealer_name: "Your Dealership",
  dealer_tagline: "Your Trusted Automotive Partner",
  dealer_logo_url: "",
  primary_color: "",
  dealer_address: "",
  dealer_city: "",
  dealer_state: "",
  dealer_zip: "",
  dealer_phone: "",
  dealer_timezone: "",
  dealer_website_url: "",
  public_landing_url: "",
  dealer_principal: "",
  dealer_license_number: "",
  dealer_oem_brands: "",
  dms_provider: "",
  new_inventory_url: "",
  used_inventory_url: "",
  cargurus_url: "",
  cars_com_url: "",
  autotrader_url: "",
  capital_one_url: "",
  carfax_url: "",
  vdp_price_labels: "",
  vdp_strip_finance_params: true,
  why_buy_here: "",
  warranty_programs: "",
  why_buy_profile: null,
  dealer_programs: [],
  oem_factory_warranties: [],
  cpo_programs: [],
  vehicle_conditions: "New, Demo, Used, CPO",
  get_ready_services: [
    { name: "Reconditioning / mechanical", responsible_name: "Service Dept.", responsible_email: "", cost: "" },
    { name: "Emissions / safety inspection", responsible_name: "Lot Attendant", responsible_email: "", cost: "" },
    { name: "Accessories install", responsible_name: "Detail / Vendor", responsible_email: "", cost: "" },
  ],
  default_new_addendum: "standard",
  default_used_window: "standard",
  default_used_addendum: "standard",
  default_ftc_warranty: "as_is",
  sticker_print_templates: defaultStickerTemplates(),
  feature_vin_decode: true,
  feature_buyers_guide: true,
  feature_product_rules: true,
  feature_product_icons: true,
  feature_vin_barcode: true,
  feature_lead_capture: true,
  feature_cobuyer_signature: true,
  feature_custom_branding: true,
  feature_ink_saving: false,
  feature_spanish_buyers_guide: true,
  feature_multilang_buyers_guide: false,
  feature_url_scrape: true,
  feature_inventory: true,
  feature_invoicing: true,
  feature_warranty: true,
  feature_payroll: false,
  feature_analytics: true,
  feature_sms: true,
  feature_ai_descriptions: true,
  feature_blackbook: false,
  feature_price_verification: false,
  feature_marketcheck_sync: false,
  addendum_paper_size: "letter",
  addendum_custom_width: "8.5",
  addendum_custom_height: "11",
  product_default_mode: "selective",
  allow_type_override_at_signing: false,
  doc_fee_enabled: true,
  doc_fee_amount: 0,
  doc_fee_state: "",
  financing_disclosure_apr: null,
  price_display_mode: "advertised_before_doc",
  price_mismatch_policy: "show",
  price_label: DEFAULT_PRICE_LABEL,
  todays_price_mode: "payment_estimate",
  todays_price_custom: DEFAULT_TODAYS_PRICE_CUSTOM,
  label_defaults: {},
  comp_settings: null,
  used_sticker_options: null,
  title_clerk_email: "",
  title_reminders_enabled: true,
  title_reminder_days: 3,
  title_email_on_intake: true,
  view_notify_enabled: false,
  view_notify_email: "",
  price_drop_watch_enabled: true,
  price_drop_emails_enabled: true,
  recon_auto_approve_amount: 500,
  recon_approval_email: "",
  ingest_auto_publish: true,
  require_safety_inspection: false,
  require_k208_licensee_certification: false,
  install_safety_net_days: 3,
  k208_authority_roles: [],
  k208_authorized_users: [],
  service_overdue_hours: 24,
  service_pass_all_enabled: true,
  service_failure_photo_required: false,
  service_reinspection_managers_only: false,
  service_auto_assign: "off",
  require_install_verification: false,
  ingest_recon_dispatch: "manual",
  ingest_detail_dispatch: "manual",
  detail_email: "",
  detail_default_instructions: "",
  service_email: "",
  service_default_instructions: "",
  thirdparty_auto_notify: true,
  getready_drives_addendum: false,
  title_round_robin: false,
  recon_canned_services: [
    { label: "Full safety inspection", category: "safety", severity: "required", labor_cost: 0, parts_cost: 0 },
    { label: "Front brake pads & rotors", category: "mechanical", severity: "required", labor_cost: 180, parts_cost: 220 },
    { label: "Mount & balance 4 tires", category: "tires", severity: "recommended", labor_cost: 100, parts_cost: 0 },
    { label: "Oil & filter change", category: "mechanical", severity: "recommended", labor_cost: 40, parts_cost: 45 },
    { label: "Full detail", category: "detail", severity: "recommended", labor_cost: 0, parts_cost: 0 },
    { label: "Windshield chip repair", category: "glass", severity: "recommended", labor_cost: 0, parts_cost: 0 },
  ],
  prep_require_ro: false,
  packet_module_defaults: {},
  passport_version: "current",
  prep_detail_photos_required: false,
  prep_service_photo_tasks: "Mud flaps installed, Running boards installed",
  cars_act_mode: false,
  retention_years: 7,
  required_languages: ["en"],
  privacy_notice_enabled: false,
  privacy_notice_text: "",
  privacy_notice_url: "",
  inventory_show_quick_actions: false,
  sticky_bottom_buttons: DEFAULT_STICKY_BUTTONS,
  title_policy_no_branded: false,
  dealer_years_in_business: "",
  dealer_satisfaction: "",
  dealer_bbb_rating: "",
  dealer_google_rating: "",
  dealer_google_count: "",
  dealer_certifications: "",
  dealer_storefront_url: "",
  dealer_review_sources: "",
  dealer_advisor_name: "",
  dealer_advisor_title: "",
  dealer_advisor_photo: "",
  dealer_advisor_response: "",
  dealer_family_owned: "",
  dealer_service_location: "",
  dealer_service_address: "",
  dealer_delivery: "",
  dealer_financing: "",
  dealer_amenities: "",
  dealer_services: "",
  dealer_hours: "",
  mobile_slideout_cta_variant: "dealer_availability",
  passport_contact_routing: DEFAULT_CONTACT_ROUTING,
  passport_agents: [],
  passport_rotation_state: {},
  vehicle_agent_assignments: {},
  iihs_awards_enabled: false,
  iihs_awards: [],
  history_report_links_enabled: true,
  factory_sticker: { ...DEFAULT_FACTORY_STICKER_SETTINGS },
};

interface DealerSettingsContextType {
  settings: DealerSettings;
  loading: boolean;
  updateSettings: (updates: Partial<DealerSettings>) => Promise<boolean>;
  reload: () => Promise<void>;
  /** The tenant the settings belong to; null for anonymous or the house tenant. */
  tenantId: string | null;
  /** Increments after every load, success or failure. Forms baseline on it so a
   *  tenant switch or a late server answer can never be saved as an edit. */
  loadGeneration: number;
  /** The server row was read on the latest load. False means cache or defaults
   *  are showing, and nothing derived from them may be saved. */
  serverLoaded: boolean;
  loadError: string | null;
  lastSaveError: string | null;
}

export const DealerSettingsContext = createContext<DealerSettingsContextType | undefined>(undefined);

// ──────────────────────────────────────────────────────────────
// Tenant-scoped dealer_profiles row is the source of truth.
// localStorage is a write-through cache so public / unauthenticated
// pages (/, /v/:slug, /sign/:token, /deal/:token) and the first
// paint of signed-in routes still render with the last known
// branding instead of flashing the generic defaults.
// Cache key is versioned + tenant-scoped.
// ──────────────────────────────────────────────────────────────

const cacheKey = (tenantId: string | null) => `autolabels.dealer_settings.v2:${tenantId ?? "anon"}`;

const readCache = (tenantId: string | null): DealerSettings | null => {
  try {
    const raw = localStorage.getItem(cacheKey(tenantId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return null;
  }
};

const writeCache = (tenantId: string | null, settings: DealerSettings) => {
  try { localStorage.setItem(cacheKey(tenantId), JSON.stringify(settings)); } catch { /* quota, ignore */ }
};

export const DealerSettingsProvider = ({ children }: { children: ReactNode }) => {
  const { user } = useAuth();
  const { tenant } = useTenant();
  const tenantId = tenant?.id && tenant.id !== "house" ? tenant.id : null;

  const [settings, setSettings] = useState<DealerSettings>(() => readCache(tenantId) ?? DEFAULT_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [loadGeneration, setLoadGeneration] = useState(0);
  const [serverLoaded, setServerLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lastSaveError, setLastSaveError] = useState<string | null>(null);
  const loadedKeyRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    // Anonymous / no-tenant users: trust the cache, render defaults.
    if (!user || !tenantId) {
      const cached = readCache(tenantId);
      setSettings(cached ?? DEFAULT_SETTINGS);
      setServerLoaded(false);
      setLoadError(null);
      setLoading(false);
      setLoadGeneration((g) => g + 1);
      return;
    }

    // Always-available baseline from the active tenant (TenantContext loads
    // name + logo from onboarding_profiles). This guarantees Branding / the
    // addendum letterhead show the dealership even if dealer_profiles is empty
    // and the Autocurb mirror is RLS-blocked for a non-admin member.
    const tenantBasics: Record<string, string> = {};
    if (tenant && tenant.id !== "house") {
      if (tenant.name && tenant.name !== "AutoLabels.io") tenantBasics.dealer_name = tenant.name;
      const tl = tenant.logo_url || "";
      if (tl && !isPlatformLogoAsset(tl)) tenantBasics.dealer_logo_url = tl;
    }

    // Signed-in + tenant: read from Supabase.
    try {
      const { data, error } = await (supabase as any)
        .from("dealer_profiles")
        .select("settings")
        .eq("tenant_id", tenantId)
        .maybeSingle();
      if (error) throw error;
      // Autocurb-imported tenants carry the dealership profile on the tenant
      // mirror. Derive branding/legal defaults from it so Admin → Branding is
      // pre-populated for Autocurb dealers without a manual save. Best-effort:
      // a missing column or RLS denial just yields no fallback.
      let autocurbDerived: Record<string, string> = {};
      try {
        const { data: trow } = await (supabase as any)
          .from("tenants")
          .select("autocurb_profile, source")
          .eq("id", tenantId)
          .maybeSingle();
        if (trow?.autocurb_profile) autocurbDerived = mapAutocurbProfile(trow.autocurb_profile);
      } catch { /* mirror unavailable; skip the fallback layer */ }
      // Layer: defaults < Autocurb mirror < local cache < DB. Saved dealer
      // edits always win; the mirror only fills gaps. The cache carries last
      // edits so doc fee / state survive a reload if a DB write failed.
      const dbSettings = (data?.settings as Partial<DealerSettings>) || {};
      const merged: DealerSettings = {
        ...DEFAULT_SETTINGS,
        ...tenantBasics,
        ...autocurbDerived,
        ...(readCache(tenantId) || {}),
        ...dbSettings,
      };
      setSettings(merged);
      writeCache(tenantId, merged);
      setServerLoaded(true);
      setLoadError(null);
    } catch (e) {
      // The read failed. Cache then defaults keep the screens readable, but
      // serverLoaded stays false so no form treats what it sees as saved
      // truth or writes it back.
      const cached = readCache(tenantId);
      setSettings({ ...DEFAULT_SETTINGS, ...tenantBasics, ...(cached || {}) });
      setServerLoaded(false);
      setLoadError(e instanceof Error ? e.message : String((e as { message?: string })?.message || e || "settings read failed"));
    } finally {
      setLoading(false);
      setLoadGeneration((g) => g + 1);
    }
  }, [user, tenantId, tenant]);

  // Re-load when the user, their active tenant, or the tenant's name/logo
  // resolves (TenantContext fills name/logo slightly after the id).
  useEffect(() => {
    const k = `${user?.id ?? "anon"}:${tenantId ?? "none"}:${tenant?.name ?? ""}:${tenant?.logo_url ?? ""}`;
    if (loadedKeyRef.current === k) return;
    loadedKeyRef.current = k;
    load();
  }, [user?.id, tenantId, tenant?.name, tenant?.logo_url, load]);

  const updateSettings = useCallback(
    async (updates: Partial<DealerSettings>) => {
      const next: DealerSettings = { ...settings, ...updates };
      setSettings(next);
      // Only persist to Supabase when we have a real tenant.
      if (!user || !tenantId) {
        writeCache(tenantId, next);
        return false;
      }
      // The server-side merge is the only write path: it patches the keys
      // this save touched, so concurrent editors on other panels are not
      // clobbered, and it enforces the key-level authority a direct row write
      // would skip. Supabase returns RLS denials in `error` (it does not
      // throw), so the result is checked explicitly. The cache is written only
      // after the server accepted the change: a value the server refused must
      // not come back on the next load looking saved.
      const { error } = await (supabase as any)
        .rpc("merge_dealer_settings", { _tenant_id: tenantId, _patch: updates });
      if (error) {
        const message = String(error.message || "unknown error");
        // eslint-disable-next-line no-console
        console.warn("merge_dealer_settings failed:", message);
        setLastSaveError(message);
        toast.error("Couldn't save to the server. The change is shown here but was not saved; reload to see what is in force.");
        return false;
      }
      setLastSaveError(null);
      writeCache(tenantId, next);
      return true;
    },
    [settings, tenantId, user]
  );

  const value = useMemo(
    () => ({ settings, loading, updateSettings, reload: load, tenantId, loadGeneration, serverLoaded, loadError, lastSaveError }),
    [settings, loading, updateSettings, load, tenantId, loadGeneration, serverLoaded, loadError, lastSaveError],
  );

  return (
    <DealerSettingsContext.Provider value={value}>
      {children}
    </DealerSettingsContext.Provider>
  );
};

export const useDealerSettings = () => {
  const ctx = useContext(DealerSettingsContext);
  if (!ctx) throw new Error("useDealerSettings must be used within DealerSettingsProvider");
  return ctx;
};
