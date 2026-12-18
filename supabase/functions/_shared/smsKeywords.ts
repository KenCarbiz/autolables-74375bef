// Inbound SMS keyword classification. Pure and dependency-free so the webhook
// and the unit tests share one definition.
//
// A STOP-class keyword must be the WHOLE message (case, spacing and trailing
// punctuation ignored): "please don't stop the sale" is not an opt-out.
// Natural-language withdrawals are matched on a short list of unambiguous
// phrases. Anything else is "none" and changes nothing. A START keyword only
// records a start event; it never restores anything else.

export type InboundKind = "stop" | "start" | "help" | "none";
export type OptOutEventType = "stop" | "start" | "wrong_number";

export interface InboundClassification {
  kind: InboundKind;
  event: OptOutEventType | null;
  keyword: string | null;
}

const STOP_KEYWORDS = new Set([
  "stop", "stopall", "stop all", "unsubscribe", "cancel", "end", "quit", "revoke", "opt out", "optout",
]);
const START_KEYWORDS = new Set(["start", "unstop"]);
const HELP_KEYWORDS = new Set(["help"]);

const NATURAL_STOP_PHRASES = [
  "stop texting",
  "stop messaging",
  "stop text",
  "dont text",
  "do not text",
  "dont message",
  "do not message",
  "remove me",
  "unsubscribe me",
  "take me off",
  "opt me out",
];
const WRONG_NUMBER_PHRASES = ["wrong number", "wrong person", "not my number"];

const normalize = (body: string): string =>
  body
    .toLowerCase()
    .replace(/[‘’']/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const containsPhrase = (text: string, phrase: string): boolean =>
  ` ${text} `.includes(` ${phrase} `);

export const classifyInboundSms = (rawBody: string | null | undefined): InboundClassification => {
  const none: InboundClassification = { kind: "none", event: null, keyword: null };
  if (typeof rawBody !== "string") return none;
  const text = normalize(rawBody);
  if (!text) return none;

  if (STOP_KEYWORDS.has(text)) return { kind: "stop", event: "stop", keyword: text.toUpperCase() };
  if (START_KEYWORDS.has(text)) return { kind: "start", event: "start", keyword: text.toUpperCase() };
  if (HELP_KEYWORDS.has(text)) return { kind: "help", event: null, keyword: "HELP" };

  for (const phrase of WRONG_NUMBER_PHRASES) {
    if (containsPhrase(text, phrase)) return { kind: "stop", event: "wrong_number", keyword: phrase };
  }
  for (const phrase of NATURAL_STOP_PHRASES) {
    if (containsPhrase(text, phrase)) return { kind: "stop", event: "stop", keyword: phrase };
  }
  return none;
};

// E.164 with a leading "+" for the ledger. Mirrors the SQL normalisation in
// messaging_suppressed(): ten digits are US numbers, anything longer already
// carries a country code.
export const toE164 = (raw: string | null | undefined): string | null => {
  const digits = String(raw ?? "").replace(/\D/g, "");
  let e164: string;
  if (digits.length === 10) e164 = `+1${digits}`;
  else if (digits.length >= 11) e164 = `+${digits}`;
  else return null;
  return /^\+[1-9][0-9]{6,14}$/.test(e164) ? e164 : null;
};
