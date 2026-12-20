import type { MarketPassPageView } from '@/lib/marketPass/pageViewTypes'

/* Every MarketPASS layout decision that needs no browser, so
 * scripts/test-marketpass-report.mjs executes it. Import-free except for a type.
 * Nothing here derives a price, a count of checks or a score: it orders,
 * cleans and labels what the page contract already says. */

type View = MarketPassPageView
type Check = NonNullable<View['verification']>['checks'][number]

/* ── Hero identity ─────────────────────────────────────────────────────── */

/** The contract's own highlight keys, in hero order. A key this build does not
 *  know (an accessory, a feature) never outranks one it does: it is left out. */
export const HIGHLIGHT_ORDER = ['ext', 'int', 'engine', 'drive', 'trans', 'mpg', 'hp']
export function orderHighlights<T extends { key: string; label: string }>(list: readonly T[] | null | undefined): T[] {
  return (list ?? [])
    .filter((h) => HIGHLIGHT_ORDER.includes(h.key) && !ACCESSORY.test(h.label))
    .sort((a, b) => HIGHLIGHT_ORDER.indexOf(a.key) - HIGHLIGHT_ORDER.indexOf(b.key))
}

export type IdentityFact = { key: string; label: string; value: string }
const SPEC_FACTS: { key: string; label: string; re: RegExp }[] = [
  { key: 'engine', label: 'Engine', re: /^engine\b/i },
  { key: 'trans', label: 'Transmission', re: /^transmission\b/i },
  { key: 'drive', label: 'Drivetrain', re: /^(drivetrain|drive ?train|drive type|drive)\b/i },
  { key: 'ext', label: 'Exterior', re: /^(exterior|ext\.?)( colou?r)?\b/i },
  { key: 'int', label: 'Interior', re: /^(interior|int\.?)( colou?r)?\b/i },
]
/** Year/make/model/trim is the title; then mileage, stock (only when present),
 *  condition, engine, transmission, drivetrain, exterior and interior, each from
 *  the contract's own specification rows or highlights. Seating appears only from
 *  a decoded specification row named Seating whose value is a plain seat count;
 *  an equipment fragment or a highlight never supplies it. */
export function identityFacts(v: View): IdentityFact[] {
  const out: IdentityFact[] = []
  const id = v.hero?.identity
  if (id?.mileageDisplay) out.push({ key: 'miles', label: 'Mileage', value: id.mileageDisplay })
  const stock = typeof id?.stockNumber === 'string' ? id.stockNumber.trim() : ''
  if (stock) out.push({ key: 'stock', label: 'Stock', value: stock.startsWith('#') ? stock : `#${stock}` })
  if (id?.conditionLabel) out.push({ key: 'cond', label: 'Condition', value: id.conditionLabel })
  const rows = v.specs?.rows ?? []
  const hl = v.about?.highlights ?? []
  for (const f of SPEC_FACTS) {
    const row = rows.find((r) => f.re.test(r.label.trim()) && r.value.trim())
    const h = hl.find((x) => x.key === f.key)
    const value = row?.value.trim() || h?.label.trim() || ''
    if (value) out.push({ key: f.key, label: f.label, value })
  }
  const seat = rows.find((r) => /^seating(?: capacity)?$/i.test(r.label.trim()))
  const n = seat ? /^(\d{1,2})(?:\s*(?:passengers?|seats?))?$/i.exec(seat.value.trim()) : null
  if (n && +n[1] >= 2 && +n[1] <= 15) out.push({ key: 'seats', label: 'Seating', value: `${+n[1]} seats` })
  return out
}

/* ── Equipment ─────────────────────────────────────────────────────────── */

/** Port- or dealer-installed accessories: real, but never core identity or a highlight. */
export const ACCESSORY = /\((?:PIO|DIO|POA|PPO|accessory)\)|\bport[- ]installed\b|\bdealer[- ]installed\b|\baccessor(?:y|ies)\b|\bsplash guards?\b|\bmud ?flaps?\b|\bkick ?plates?\b|\bcargo (?:mat|net|tray|organizer)\b|\bfloor mats?\b|\bwheel locks?\b/i
/** Taxonomy words and fragments a provider emits that say nothing about this car. */
const FRAGMENT = /^(?:model|trim|style|year|make|base|standard|optional|option|other|n\/?a|none|yes|no|unknown|equipment|features?|\d+(?:st|nd|rd|th) row(?: windows?)?|\d+ (?:person|passenger) seating(?: capacity)?|seating capacity|[\d.\s/-]+)$/i
/** Phrases that read as definite claims but are taxonomy residue without a value. */
const ROW_WORD = /^\d+(?:st|nd|rd|th) row\b/i

export type EquipmentKind = 'listed' | 'accessory' | 'available'
export type EquipmentGroupKey = 'safety' | 'comfort' | 'tech' | 'cameras' | 'convenience' | 'packages' | 'exterior' | 'mechanical' | 'other' | 'accessories' | 'available'
export const EQUIPMENT_GROUPS: { key: EquipmentGroupKey; label: string; re?: RegExp }[] = [
  { key: 'packages', label: 'Packages', re: /\bpackage\b|\bpkg\b|\bedition\b/i },
  { key: 'safety', label: 'Safety and driver assistance', re: /\bassist|brak|collision|blind|lane|cruise|safety|airbag|air bag|pre-?crash|warning|alert|stability|traction|abs\b|pilot|intervention|pedestrian|emergency/i },
  { key: 'cameras', label: 'Cameras and visibility', re: /camera|around view|view monitor|backup|rear ?view|sonar|park(?:ing)? sensor|parking aid|head-?up|led head|headlamp|headlight|fog|auto(?:matic)? high beam|rain[- ]sens|wiper|mirror/i },
  { key: 'comfort', label: 'Comfort and seating', re: /seat|leather|upholster|climate|heated|ventilat|cool|lumbar|massage|memory|zone|steering wheel|sunshade|ambient/i },
  { key: 'tech', label: 'Infotainment and audio', re: /audio|speaker|subwoofer|bose|radio|sound|display|screen|touch|navigation|carplay|android|bluetooth|usb|wi-?fi|hotspot|wireless charg|infotainment|satellite|siriusxm|voice|connect/i },
  { key: 'convenience', label: 'Convenience', re: /keyless|push[- ]button|remote|power liftgate|hands-?free|liftgate|tailgate|power (?:door|window|lock)|garage|homelink|auto-?dimming|tilt|telescop|cup holder|outlet|12v|power point|entry light|puddle|illuminat/i },
  { key: 'exterior', label: 'Exterior and wheels', re: /wheel|tire|roof|moonroof|sunroof|panoram|rails?\b|spoiler|grille|chrome|paint|trailer|hitch|tow/i },
  { key: 'mechanical', label: 'Performance and mechanical', re: /engine|turbo|transmission|cvt|awd|4wd|all-wheel|drive|suspension|exhaust|steering|horsepower|torque|variable compression|differential/i },
  { key: 'other', label: 'Other listed equipment' },
  { key: 'accessories', label: 'Dealer and port accessories' },
  { key: 'available', label: 'Available accessories, not confirmed installed' },
]
const HIGHLIGHT_GROUPS: EquipmentGroupKey[] = ['packages', 'comfort', 'safety', 'tech', 'cameras', 'convenience', 'exterior']
const STRONG: RegExp[] = [
  /package/i, /around view|360/i, /heated|ventilat/i, /leather/i, /blind spot|intelligent|propilot|adaptive cruise|lane/i,
  /navigation|carplay|android/i, /bose|premium audio|premium brand/i, /moonroof|sunroof|panoram/i, /power liftgate|hands-?free/i, /head-?up/i, /memory/i,
]

const key = (s: string) => s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()

export type EquipmentItem = { label: string; kind: EquipmentKind; group: EquipmentGroupKey }
export type EquipmentView = {
  groups: { key: EquipmentGroupKey; label: string; items: EquipmentItem[] }[]
  highlights: EquipmentItem[]
  /** Items shown in the grouped list, after cleanup: the only count a layout prints. */
  count: number
  dropped: number
}

/** Clean, dedupe, group and rank the contract's equipment list. Items are what
 *  the source listed for this VIN: the contract does not say whether each is
 *  factory-installed or trim-standard, so no item is labelled "installed". */
export function normalizeEquipment(items: readonly string[] | null | undefined, available: readonly string[] | null | undefined = []): EquipmentView {
  const seen = new Set<string>()
  const out: EquipmentItem[] = []
  let dropped = 0
  const push = (raw: string, kind: EquipmentKind) => {
    const label = tidy(String(raw ?? ''))
    const k = key(label)
    if (!label || label.length < 3 || FRAGMENT.test(label) || FRAGMENT.test(k) || ROW_WORD.test(label) || !/[a-z]/i.test(k)) { dropped++; return }
    if (seen.has(k)) { dropped++; return }
    seen.add(k)
    const acc = kind === 'listed' && ACCESSORY.test(label)
    const group: EquipmentGroupKey = kind === 'available' ? 'available' : acc ? 'accessories'
      : (EQUIPMENT_GROUPS.find((g) => g.re && g.re.test(label))?.key ?? 'other')
    out.push({ label, kind: acc ? 'accessory' : kind, group })
  }
  for (const s of items ?? []) push(s, 'listed')
  // A near-duplicate is the shorter of two items where one contains the other:
  // "Speakers" beside "12 Speakers", "Heated Seats" beside "Heated Front Seats".
  const listed = out.filter((i) => i.kind !== 'available')
  const contained = new Set<EquipmentItem>()
  for (const a of listed) for (const b of listed) {
    if (a !== b && a.group === b.group && key(b.label).length > key(a.label).length && ` ${key(b.label)} `.includes(` ${key(a.label)} `)) contained.add(a)
  }
  const kept = out.filter((i) => !contained.has(i))
  dropped += contained.size
  for (const s of available ?? []) push(s, 'available')
  const all = [...kept, ...out.filter((i) => i.kind === 'available' && !kept.includes(i))]
  const groups = EQUIPMENT_GROUPS.map((g) => ({ key: g.key, label: g.label, items: all.filter((i) => i.group === g.key) })).filter((g) => g.items.length > 0)
  return { groups, highlights: pickHighlights(all, 10), count: all.filter((i) => i.kind !== 'available').length, dropped }
}

const strength = (s: string) => { const i = STRONG.findIndex((r) => r.test(s)); return i < 0 ? STRONG.length : i }
/** Up to ten (by default six) shopper highlights, one group at a time, strongest first; never an
 *  accessory, never an item only available. */
export function pickHighlights(all: readonly EquipmentItem[], max = 6): EquipmentItem[] {
  const pools = HIGHLIGHT_GROUPS.map((g) => all.filter((i) => i.group === g && i.kind === 'listed').sort((a, b) => strength(a.label) - strength(b.label)))
  const out: EquipmentItem[] = []
  for (let round = 0; out.length < max && round < 4; round++) {
    for (const p of pools) if (p[round] && out.length < max) out.push(p[round])
  }
  return out
}

/* ── Verification ──────────────────────────────────────────────────────── */

export const CHECK_ORDER = ['vin', 'history', 'ownership', 'odometer', 'title', 'recall', 'market', 'warranty']
const CHECK_NAME: Record<string, string> = {
  vin: 'VIN identity', history: 'Accident history', ownership: 'Ownership', odometer: 'Odometer',
  title: 'Title and brand', recall: 'Recall status', market: 'Market value', warranty: 'Factory warranty terms',
}
const CHECK_WHAT: Record<string, string> = {
  vin: 'Whether this VIN decodes to the vehicle described.',
  history: 'Accidents or damage reported for this VIN.',
  ownership: 'How many owners are on record.',
  odometer: 'Whether the reported mileage is consistent with records.',
  title: 'Whether the title carries a brand such as salvage or rebuilt.',
  recall: 'Open safety recalls for this VIN.',
  market: 'How this price compares with the market.',
  warranty: 'The original factory warranty terms. Remaining coverage depends on the in-service date.',
}
const NEXT: Record<string, string> = {
  vin: 'Compare the VIN on the vehicle with the VIN on this report.',
  history: 'Ask the dealership for a vehicle history report.',
  ownership: 'Ask the dealership for a vehicle history report.',
  odometer: 'Ask the dealership for the odometer record.',
  title: 'Ask the dealership to show you the title before you buy.',
  recall: 'Check this VIN at nhtsa.gov/recalls or ask the dealership.',
  market: 'Ask the dealership how this price compares with similar vehicles.',
  warranty: 'Ask the dealership to confirm the in-service date and remaining coverage.',
}
export type CheckTone = 'ok' | 'dealer' | 'pending' | 'none' | 'attention'
export type CheckRow = { key: string; name: string; status: string; statusLabel: string; tone: CheckTone; what: string; finding: string | null; source: string | null; checked: string | null; nextStep: string | null }

export const toneOf = (status: string): CheckTone =>
  status === 'verified' ? 'ok' : status === 'dealer_attested' ? 'dealer' : status === 'pending' ? 'pending' : status === 'needs_attention' || status === 'needs_confirmation' ? 'attention' : 'none'

/** Every check the contract lists, in the report's order, each with what it
 *  covers, the producer's own finding and source, and a next step. A status is
 *  the contract's, never upgraded: pending stays pending. */
export function checkRows(v: View): CheckRow[] {
  const checks = (v.verification?.checks ?? []) as (Check & { finding?: string | null; nextStep?: string | null })[]
  const attention = new Map((v.hero?.verifiedCard?.attention ?? []).map((a) => [a.key, a.line]))
  const ord = (k: string) => { const i = CHECK_ORDER.indexOf(k); return i < 0 ? CHECK_ORDER.length : i }
  return checks.slice().sort((a, b) => ord(a.key) - ord(b.key)).map((c) => {
    const tone = toneOf(c.status)
    const finding = (typeof c.finding === 'string' && c.finding.trim()) || attention.get(c.key) || null
    const nextStep = tone === 'ok' ? null
      : (typeof c.nextStep === 'string' && c.nextStep.trim()) || (tone === 'dealer' ? "This is the dealership's own statement. Ask for the record behind it." : tone === 'attention' ? 'Review this with the dealership before you buy.' : NEXT[c.key] ?? 'Ask the dealership to confirm this before you buy.')
    return {
      key: c.key, name: CHECK_NAME[c.key] ?? c.name, status: c.status, statusLabel: c.statusLabel, tone,
      what: CHECK_WHAT[c.key] ?? '', finding, source: c.sourceLabel ?? null, checked: c.checkedDisplay ?? null, nextStep,
    }
  })
}

/** History facts with the ownership fact's provenance taken from the ownership
 *  check: a dealer-attested count is never "Reported by" a history provider. */
export function historyFacts(v: View) {
  const own = (v.verification?.checks ?? []).find((c) => c.key === 'ownership')?.status
  const facts = (v.history as { facts?: { key: string; label: string; sub: string; verified: boolean }[] } | null)?.facts ?? []
  return facts.filter((f) => !!f && !!f.key && !!f.label).map((f) => f.key !== 'owners' ? f
    : own === 'verified' ? f
    : { ...f, verified: false, sub: own === 'dealer_attested' ? 'Dealer attested, not independently verified' : /^Reported by\b/.test(f.sub) ? 'Reported, not independently verified' : f.sub })
}

/** Strength lines that agree with the checks: no "No open recalls" unless the
 *  recall check is verified, no provider-attributed owner line unless ownership is. */
export function strengthItems(v: View): string[] {
  const st = (k: string) => (v.verification?.checks ?? []).find((c) => c.key === k)?.status
  return (v.strengths?.items ?? []).flatMap((s) => {
    if (/no open recalls/i.test(s) && st('recall') !== 'verified') return []
    if (/^one owner reported \(/i.test(s) && st('ownership') !== 'verified') return [st('ownership') === 'dealer_attested' ? 'One owner, as stated by the dealership' : 'One owner reported']
    return [s]
  })
}

/* ── Warranty ──────────────────────────────────────────────────────────── */

export type WarrantyView = { heading: string; terms: string | null; remaining: { label: string; text: string; percent: number }[]; remainingNote: string | null; rows: { label: string; term: string; sub: string }[] }
/** Original terms and confirmed remaining coverage, kept apart. A remaining
 *  figure is shown only when the producer did not also say the in-service date
 *  needs confirmation: mileage alone never proves coverage. */
export function warrantyView(v: View): WarrantyView | null {
  const w = v.warranty
  if (!w) return null
  const unconfirmed = /requires confirmation|not confirmed|needs confirmation/i.test(`${w.card.sub} ${w.card.head}`)
  const remaining = unconfirmed || w.expired ? [] : w.bars.filter((b) => b.text).map((b) => ({ label: b.label, text: b.text as string, percent: b.percent }))
  return {
    heading: w.expired ? 'Factory coverage has ended' : w.heading,
    terms: w.summary,
    remaining,
    remainingNote: w.expired ? 'The factory term has ended based on the dates and mileage on record.' : unconfirmed ? 'Remaining coverage is not confirmed: the in-service date has not been verified. Ask the dealership to confirm it.' : null,
    rows: w.coverageRows.map((r) => ({ label: r.label, term: r.term, sub: r.sub })),
  }
}

/* ── Documents ─────────────────────────────────────────────────────────── */

export type DocItem = { key: string; title: string; scope: string; availability: string; source: string; url: string; external: boolean; note: string | null }
const yearIn = (s: string) => { const m = s.match(/(?:^|[^0-9])((?:19|20)\d{2})(?:[^0-9]|$)/); return m ? Number(m[1]) : null }
/** The window sticker, then each listed document. A history link is a link, not
 *  a retrieved report; a file whose address names another model year than its
 *  label says so and is never shown as this car's year. */
export function documentItems(v: View): DocItem[] {
  const out: DocItem[] = []
  const ws = v.documents?.windowSticker
  if (ws) out.push({ key: 'window-sticker', title: ws.title, scope: 'VIN-specific', availability: 'Available now', source: 'Window sticker', url: ws.pdfUrl, external: false, note: ws.updatedDisplay ? `Updated ${ws.updatedDisplay}` : null })
  for (const d of v.documents?.links ?? []) {
    let title = d.title, note: string | null = null
    if (d.key === 'history') note = `Opens ${d.source}'s site. A report has not been retrieved into this page.`
    const labelled = title.match(/\(((?:19|20)\d{2})\)/)
    const fileYear = yearIn(decodeURIComponent(d.url.split(/[?#]/)[0].split('/').pop() ?? ''))
    if (labelled && fileYear && Number(labelled[1]) !== fileYear) {
      title = title.replace(labelled[0], `(${fileYear} model year, reference)`)
      note = `This file is the ${fileYear} edition. Details can differ from a ${labelled[1]} model.`
    }
    out.push({ key: d.key, title, scope: d.scope, availability: d.availability, source: d.source, url: d.url, external: d.external, note })
  }
  return out
}

/* ── Pricing, market and dealer ───────────────────────────────────────── */

/** Why no price is drawn, in words a shopper can act on. Null when one is. */
export function priceNote(v: View, priceShown: boolean): string | null {
  if (priceShown || !v.actionCenter) return null
  if (v.availability && !v.availability.purchasable) return v.availability.message
  if (v.priceProof?.state === 'conflict') return 'The dealership is confirming this price. Ask for today’s price.'
  return 'The dealership shares pricing directly. Ask for today’s price and any fees.'
}
/** Why the market section is empty, or null when the contract carries market facts. */
export function marketNote(v: View, priceShown: boolean): string | null {
  const mi = v.marketIntelligence
  if (mi && !mi.unavailable) return null
  if (mi?.unavailableMessage) return mi.unavailableMessage
  return priceShown ? 'Market comparison is not available for this vehicle yet.' : 'Market comparisons are shown when the dealership publishes this vehicle’s price.'
}

/** The selling store's name first (the room's rooftop), the contract's dealer as
 *  the group when it names a different business. */
export function dealerNames(v: View, rooftop: string | null | undefined): { name: string; group: string | null } {
  const al = (v.header?.dealerName || '').trim(), own = (rooftop || '').trim()
  const name = own || al
  const group = al && own && al.toLowerCase() !== own.toLowerCase() && !own.toLowerCase().includes(al.toLowerCase()) ? al : null
  return { name, group }
}

/** Actions AutoFilm can answer: Save and Watch Price have no AutoFilm sender or
 *  store, so they are not offered. */
export const SUPPORTED_ACTIONS = ['test_drive', 'reserve', 'value_trade', 'build_payment', 'ask_question', 'documents', 'share'] as const
