// What the scan screen tells a person about an answer that is not a sticker.
// Every state, reason and detail of the converged instant-vin/1 contract
// (CONTRACT-converged.md section 7) has its own wording here; an unknown
// ledger detail is named rather than guessed at. "charged" says whether a
// paid decode may have happened, so the screen never says "nothing was
// charged" where it cannot know.

export type NoticeTone = "neutral" | "info" | "warning" | "danger" | "success";

/** What the person may do next. */
export type NoticeOffer =
  | "none"
  /** Ask again; the flow decides whether that is the same request (no readable answer came) or a new one. */
  | "retry"
  /** The ledger will sell the VIN again only with confirm_repurchase, after an explicit confirmation. */
  | "repurchase"
  /** The decode session has ended; a new lookup is a paid lookup and needs an explicit confirmation. */
  | "relookup";

export interface Notice {
  /** Stable code: the reason, the ledger detail, or the client's own failure. */
  code: string;
  tone: NoticeTone;
  title: string;
  body: string;
  charged: "no" | "maybe";
  offer: NoticeOffer;
  /** state / reason / detail exactly as the server sent them, for support. */
  reference: string | null;
}

type Text = Omit<Notice, "code" | "reference">;
const n = (tone: NoticeTone, title: string, body: string, offer: NoticeOffer = "none", charged: "no" | "maybe" = "no"): Text =>
  ({ tone, title, body, offer, charged });

const NOTHING = "Nothing was looked up and nothing was charged.";

/** The claim ledger's and the live pull gate's decisions, by detail. */
export const LEDGER_DETAIL_TEXT: Record<string, Text> = {
  pull_gate_unavailable: n("danger", "The lookup allowance could not be checked", `The allowance service did not answer. ${NOTHING} Try again shortly.`, "retry"),
  pull_not_authorized: n("neutral", "Paid VIN lookups are not approved for this dealership", `The owner has not approved Instant VIN lookups here. ${NOTHING}`),
  pull_monthly_cap: n("warning", "The platform's monthly VIN lookups are used up", `Every dealership shares this monthly limit. Lookups resume next month or when the owner raises it. ${NOTHING}`),
  pull_tenant_monthly_cap: n("warning", "This dealership's monthly VIN lookups are used up", `Lookups resume next month or when an administrator raises this dealership's limit. ${NOTHING}`),
  pull_invalid_request: n("danger", "The allowance check could not read this request", `${NOTHING} If it happens again, report it to support with the reference below.`),
  claim_not_authorized: n("neutral", "Paid VIN lookups are switched off", `The allowance settings do not allow any lookup right now. ${NOTHING}`),
  claim_tenant_not_authorized: n("neutral", "This dealership is not on the Instant VIN allowance list", `An administrator adds the dealership before it can look VINs up. ${NOTHING}`),
  claim_rooftop_mismatch: n("danger", "The scanning app's rooftop does not match this dealership", `The rooftop the request came from is not the one bound to this dealership. ${NOTHING}`),
  claim_daily_cap: n("warning", "Today's VIN lookups are used up for every dealership", `The platform's daily limit is reached. Lookups resume tomorrow. ${NOTHING}`),
  claim_monthly_cap: n("warning", "This month's VIN lookups are used up for every dealership", `The platform's monthly limit is reached. Lookups resume next month or when the owner raises it. ${NOTHING}`),
  claim_tenant_daily_cap: n("warning", "This dealership's VIN lookups for today are used up", `Lookups resume tomorrow or when an administrator raises the daily limit. ${NOTHING}`),
  claim_tenant_monthly_cap: n("warning", "This dealership's VIN lookups for this month are used up", `Lookups resume next month or when an administrator raises the monthly limit. ${NOTHING}`),
  claim_employee_daily_cap: n("warning", "Your VIN lookups for today are used up", `Each person has a daily limit and yours is reached. Someone else can scan it, or try again tomorrow. ${NOTHING}`),
  claim_invalid_request: n("danger", "The allowance could not read this request", `${NOTHING} If it happens again, report it to support with the reference below.`),
  claim_gate_unavailable: n("danger", "The lookup allowance did not answer", `The allowance ledger could not be reached, so no lookup was started. ${NOTHING} Try again shortly.`, "retry"),
  claim_product_disabled: n("neutral", "Instant VIN lookups are switched off for this app", `A platform administrator has paused paid lookups from this app. ${NOTHING}`),
  claim_sister_app_not_enabled: n("neutral", "This rooftop has not enabled lookups from the scanning app", `An administrator turns that on for the rooftop. ${NOTHING}`),
};

const EMERGENCY = n("danger", "Instant VIN lookups are stopped", `The owner has paused every lookup. ${NOTHING}`);

/** unavailable / gate_unavailable: something that decides whether a lookup may be bought did not answer. Nothing was bought. */
const GATE_TEXT: Record<string, Text> = {
  claim_gate_unavailable: LEDGER_DETAIL_TEXT.claim_gate_unavailable,
  pull_gate_unavailable: LEDGER_DETAIL_TEXT.pull_gate_unavailable,
  provider_gate_unavailable: n("danger", "The decode provider's call limit could not be checked", `The provider gate did not answer, so no lookup was started. ${NOTHING} Try again shortly.`, "retry"),
  store_gate_unavailable: n("danger", "This dealership's stores could not be checked", `instant-vin could not read which stores are open, so no lookup was started. ${NOTHING} Try again shortly.`, "retry"),
};

const REASON_TEXT: Record<string, Text> = {
  approval_required: n("neutral", "This VIN needs an administrator's approval first", `Each paid lookup at this rooftop is approved one VIN at a time. Ask a platform administrator to approve this VIN, then scan it again. ${NOTHING}`),
  unauthorized: n("danger", "instant-vin refused this account for this dealership", `Your sign-in is not accepted for this rooftop, or its AutoLabels subscription is not active. ${NOTHING}`),
  sister_app_not_enabled: n("neutral", "Sister-app lookups are not enabled for this rooftop", `The rooftop has not allowed AutoFilm to use Instant VIN. ${NOTHING}`),
  disabled: n("neutral", "Instant VIN is not switched on for this rooftop", `An administrator turns it on for the rooftop. ${NOTHING}`),
  not_configured: n("neutral", "Instant VIN is not configured yet", `The decode provider is not set up on the server. ${NOTHING}`),
  // budget_refused without a ledger detail: the shared provider gate turned it away.
  budget_refused: n("warning", "The decode provider's call limit refused this lookup", `Calls to the provider are limited across the platform and the limit is reached for now. ${NOTHING} Try again in a few minutes.`, "retry"),
  emergency_stop: EMERGENCY,
  gate_unavailable: n("danger", "The lookup could not be checked", `A check that decides whether a lookup may run did not answer, so none was started. ${NOTHING} Try again shortly.`, "retry"),
  deadline_exceeded: n("warning", "instant-vin ran out of time before starting the lookup", `It answers within a few seconds and too little of that time was left to buy a decode. ${NOTHING} Try again.`, "retry"),
  already_decoded: n("neutral", "This VIN was already bought for this rooftop", `The decode provider sells one lookup of a VIN per rooftop in a set period, seven days unless it has been changed, so it is not bought again on its own. ${NOTHING} A sticker opened in the last 30 minutes can still be reopened in the tab that opened it. Looking it up again here is a second paid lookup.`, "repurchase"),
  duplicate_request: n("warning", "That request was already used", "The same request was sent again after it had already ended without a sticker, so asking about it again looked nothing up and charged nothing. Try again sends a new request.", "retry"),
  internal_error: n("danger", "instant-vin failed while answering", "Nothing was drawn. Try again; if it keeps failing, report it with the reference below.", "retry", "maybe"),
  role_not_permitted: n("danger", "Your role cannot look VINs up", `Only roles that create documents can use Instant VIN at this dealership. ${NOTHING}`),
  repurchase_not_permitted: n("danger", "Only a manager can buy this VIN again", `A second paid lookup of a recently decoded VIN needs a manager's role. ${NOTHING}`),
  decode_in_flight: n("info", "This VIN is being looked up right now", "Another scan of it has not finished. This screen asks again once on its own.", "retry"),
  recently_decoded: n("warning", "This VIN was looked up a few minutes ago", "It was bought recently, on this device or another, so it is not bought again on its own. Open it where it was scanned, or look it up again here, which is a second paid lookup.", "repurchase", "maybe"),
  charge_uncertain: n("warning", "The last lookup of this VIN may already have been charged", "The provider did not confirm whether the earlier lookup went through. Looking it up again may be a second paid lookup.", "repurchase", "maybe"),
  provider_unsupported: n("warning", "No build data for this VIN", "The decode provider has no build record for it, so no sticker can be drawn."),
  provider_timeout: n("danger", "The decode provider did not answer in time", "Nothing was drawn. It is not retried on its own, so try again when ready.", "retry", "maybe"),
  provider_rate_limited: n("danger", "The decode provider is busy", "It asked for fewer requests, so nothing was drawn. Try again in a minute.", "retry"),
  provider_error: n("danger", "The decode provider returned an error", "Nothing was drawn. Try again; if it keeps failing, report it with the reference below.", "retry", "maybe"),
  decoded_vin_mismatch: n("danger", "The decode came back for a different VIN", "It is not shown, so one car's sticker never appears for another."),
  compose_failed: n("danger", "The sticker could not be put together from the decode", "Nothing was drawn. Report it with the reference below."),
  session_unconfigured: n("warning", "This server does not keep decode sessions", "The PDF and any later update need the earlier decode, which this server cannot hand back. The drawing on screen still prints."),
  session_missing: n("danger", "The request did not carry its decode session", "Nothing was bought. Scan the VIN again."),
  session_malformed: n("danger", "The decode session could not be read", "It may have been damaged on this device. Nothing was bought.", "relookup"),
  session_invalid: n("danger", "The decode session was not accepted", "It belongs to another rooftop, or the server's key changed. Nothing was bought.", "relookup"),
  session_wrong_vin: n("danger", "The decode session is for another VIN", "Nothing was bought. Scan the VIN again."),
  session_expired: n("warning", "This sticker's decode session has ended", "Sessions last a limited time after the decode. A PDF now needs a new lookup, which is a paid lookup.", "relookup"),
  session_wrong_store: n("danger", "This sticker's decode session belongs to another store", "It was made while scanning for a different store, so it is not used for this one. Nothing was bought. Switch back to that store to open it, or look it up again for this store, which is a paid lookup.", "relookup"),
  // Store-level activation (STORE-CONTRACT.md): every lookup and session request names the store it is for.
  store_required: n("warning", "Choose the store first", `This dealership has more than one store, and the request did not say which one. Choose the store on this screen, then scan again. ${NOTHING}`),
  store_not_in_tenant: n("danger", "That store is not one of this dealership's open stores", `It may be closed, or belong to another dealer group. Choose another store on this screen. ${NOTHING}`),
  store_not_enabled: n("neutral", "Instant VIN is not switched on for this store", `It is switched on store by store, and this one is not on yet. Choose another store, or ask an administrator to turn it on here. ${NOTHING}`),
  invalid_mode: n("danger", "The request named a mode the server does not know", "Nothing was looked up. Report it with the reference below."),
  stock_entry: n("warning", "A stock number cannot be looked up", "Enter the 17-character VIN instead. Nothing was looked up."),
  inventory_match: n("success", "This VIN is in your inventory", "instant-vin found it in this dealership's inventory feed, so nothing was looked up. Open the vehicle from Inventory to print its sticker."),
  inventory_ambiguous: n("warning", "More than one inventory record matches this VIN", "Resolve the duplicate in Inventory first. Nothing was looked up."),
  inventory_unconfirmed: n("danger", "instant-vin could not confirm this dealership's inventory", "Without that check the VIN is not looked up, so nothing was requested.", "retry"),
};

const INVALID_VIN: Record<string, string> = {
  length: "A VIN has exactly 17 characters.",
  characters: "A VIN never uses I, O or Q.",
  check_digit: "The check digit (the 9th character) does not match the rest of the VIN.",
};

const SAME_REQUEST = "Try again asks about that same request, so it is not sent as a new lookup.";

/** The client's own failures, when no readable answer came. */
export const CLIENT_TEXT: Record<string, Text> = {
  // A request that presents a decode session (a redraw, the enrichment, the PDF): it buys nothing.
  network: n("danger", "instant-vin could not be reached", "No answer came back. This request buys nothing, so it is safe to try again.", "retry"),
  // A lookup that was sent and got no readable answer: it may have been bought.
  lookup_unanswered: n("danger", "instant-vin could not be reached", `No answer came back, so this screen cannot tell whether the lookup was bought. ${SAME_REQUEST}`, "retry", "maybe"),
  lookup_timeout: n("danger", "instant-vin did not answer in time", `No answer came back within 15 seconds, so this screen cannot tell whether the lookup was bought. If the answer still arrives it is kept in this tab. ${SAME_REQUEST}`, "retry", "maybe"),
  answer_lost: n("warning", "An earlier lookup of this VIN brought no sticker back", "It was bought, or may have been, and its answer never reached this screen, so there is no sticker here to open. Looking it up again is a second paid lookup; while the first is still recent, only a manager can confirm it.", "relookup", "maybe"),
  not_deployed: n("danger", "instant-vin is not available", "The lookup service did not answer. Nothing was looked up.", "retry"),
  contract_mismatch: n("danger", "instant-vin answered in a form this screen does not read", "The answer is not shown. Nothing was drawn."),
  malformed: n("danger", "instant-vin sent an answer this screen could not read", "The answer is not shown. Nothing was drawn.", "none", "maybe"),
  vin_mismatch: n("danger", "The answer was for another VIN", "It is not shown, so one car's sticker never appears for another."),
  decoded_other_store: n("warning", "This VIN was looked up in this tab for another store", "Its sticker is kept for that store: switch back to it to open the sticker again with no lookup. Looking it up for this store is a new paid lookup.", "relookup"),
  sent_other_store: n("warning", "A lookup of this VIN was already sent from this tab for another store", "It has not brought a sticker back, and it may have been bought. Switch back to that store to see how it ended. Looking it up for this store as well is a separate paid lookup.", "relookup", "maybe"),
  store_mismatch: n("danger", "The answer was for another store", "It is not shown, so one store's sticker never appears for another. Scan the VIN again.", "none", "maybe"),
  pdf_malformed: n("danger", "The PDF that came back could not be read", "Nothing was saved, printed or shared, and nothing was bought. Try again; the drawing on screen still prints.", "retry"),
  no_pdf: n("warning", "The server drew no PDF for this sticker", "The drawing on screen still prints."),
  no_session_pdf: n("warning", "A PDF needs the decode session, and this sticker has none", "This server did not keep the decode, so a PDF would mean buying it again. The drawing on screen still prints."),
  enrich_still_deferred: n("info", "Fuel economy or safety data is still on its way", "The source did not answer in time again. The sticker shows what is known; nothing is estimated."),
};

/**
 * One server refusal, read as the screen describes it. Detail is read before
 * reason: it names the ledger's own decision, which is more specific than the
 * envelope's budget_refused.
 */
export function describeRefusal(state: string, reason: string, detail: string | null): Notice {
  const reference = [state, reason, detail].filter(Boolean).join(" / ") || null;
  const at = (code: string, t: Text): Notice => ({ code, reference, ...t });
  const words = `${reason} ${detail ?? ""}`;
  if (/(^|[\s_])emergency_stop\b/.test(words)) return at(detail && /emergency_stop$/.test(detail) ? detail : "emergency_stop", EMERGENCY);
  if (reason === "gate_unavailable") return detail && GATE_TEXT[detail] ? at(detail, GATE_TEXT[detail]) : at(reason, REASON_TEXT.gate_unavailable);
  if (detail && LEDGER_DETAIL_TEXT[detail] && reason === "budget_refused") return at(detail, LEDGER_DETAIL_TEXT[detail]);
  // The first release's pull ledger named a recent pull itself; it means the same as recently_decoded.
  if (detail && /_duplicate_recent_pull$/.test(detail)) return at(detail, { ...REASON_TEXT.recently_decoded, offer: "none" });
  if (reason.startsWith("invalid_vin")) {
    const why = reason.split(":")[1] ?? "";
    return at(reason, n("danger", "That is not a valid VIN", `${INVALID_VIN[why] ?? "It could not be read as a VIN."} Nothing was looked up.`));
  }
  if (reason === "budget_refused" && detail && /^(pull|claim)_[a-z_]+$/.test(detail)) {
    return at(detail, n("warning", "The lookup allowance refused this VIN", `It gave a reason this screen does not know yet (${detail}). ${NOTHING}`));
  }
  if (REASON_TEXT[reason]) return at(reason, REASON_TEXT[reason]);
  return at(reason || state || "unknown", n("danger", "instant-vin refused the request", `It answered ${reference ?? "without a reason"}. Nothing was drawn.`));
}

export const clientNotice = (code: keyof typeof CLIENT_TEXT): Notice => ({ code, reference: null, ...CLIENT_TEXT[code] });

/**
 * recently_decoded, for a VIN this tab itself sent a lookup for and never got
 * an answer to: the ledger's refusal, its repurchase offer and its reference,
 * worded for a decode that has nowhere to be opened.
 */
export const lostAnswerNotice = (refusal: Notice): Notice => ({
  ...refusal,
  title: "This VIN was already bought, and no sticker reached this screen",
  body: "An earlier lookup from this tab has not brought an answer back, and the allowance shows this VIN as bought a few minutes ago, so there is no sticker here to open. Looking it up again is a second paid lookup.",
});
