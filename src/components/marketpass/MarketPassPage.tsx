import React, { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { PRICE_UNAVAILABLE } from './priceUnavailable'
import { useModalFocus } from './modalFocus'
import { scrollMotion } from './motion'
import { u } from './scale'
import type { MarketPassPageView, PvAction, PvPrice, PvTone } from '@/lib/marketPass/pageViewTypes'
import { MP_LAYOUT_IDS, MP_LAYOUT_MIN_WIDTH, type MarketPassLayoutId, type MarketPassTheme } from './marketpass-layouts/config'
import type { LayoutProps, LayoutRep } from './marketpass-layouts/shared'
import type { MarketPassView } from '@/components/marketpass/displayTypes'
import { OfferLink } from './OfferLink'

const LAYOUT_LOADERS: Record<MarketPassLayoutId, () => Promise<{ default: React.ComponentType<LayoutProps> }>> = {
  '01-overview': () => import('./marketpass-layouts/Overview'),
  '02-advisor': () => import('./marketpass-layouts/Advisor'),
  '03-verified': () => import('./marketpass-layouts/Verified'),
  '04-scenic': () => import('./marketpass-layouts/Scenic'),
  '05-intelligence': () => import('./marketpass-layouts/Intelligence'),
}
const LAYOUT_VIEWS: Record<MarketPassLayoutId, React.LazyExoticComponent<React.ComponentType<LayoutProps>>> = {
  '01-overview': React.lazy(LAYOUT_LOADERS['01-overview']),
  '02-advisor': React.lazy(LAYOUT_LOADERS['02-advisor']),
  '03-verified': React.lazy(LAYOUT_LOADERS['03-verified']),
  '04-scenic': React.lazy(LAYOUT_LOADERS['04-scenic']),
  '05-intelligence': React.lazy(LAYOUT_LOADERS['05-intelligence']),
}

// The room fetches the chosen layout's code while the customer watches, so the
// tap does not wait on a download. A failed fetch is retried by the tap itself.
export function preloadMarketPassLayout(id: MarketPassLayoutId | null) {
  if (id && typeof window !== 'undefined' && window.innerWidth >= MP_LAYOUT_MIN_WIDTH) LAYOUT_LOADERS[id]().catch(() => null)
}

/* THE MARKETPASS PAGE (marketpass-page-1.0.0): every section of the
 * auto(LABELS) page contract, in the contract's order, drawn in AutoFilm's
 * navy and orange with the dealership's own name and logo in the header.
 *
 * It renders strings and numbers exactly as the contract gives them. No price,
 * count, status or percentage is derived here; the only arithmetic is the
 * scale of the price-history chart and the width of a bar the contract itself
 * sized. Green marks a check the contract calls verified and nothing else, so a
 * saving is drawn in the brand orange. A control exists only where the room can
 * answer it: its sheets for Reserve, Test Drive, Trade, Ask, Financing and
 * Share, and the contract's own document links. Drawers that live only on
 * auto(LABELS) show their data and no control. */

let ctaSolid = false
const ctaFill = (): CSSProperties => ctaSolid ? { background: '#F97316', color: '#0D1B2A' } : { background: 'linear-gradient(135deg, #C2410C 0%, #EA580C 100%)', color: '#fff' }

const tok = {
  page: 'var(--page)', card: 'var(--card)', card2: 'var(--card2)', text: 'var(--text)', muted: 'var(--muted)', meta: 'var(--meta)',
  line: 'var(--line)', green: 'var(--green)', orange: '#F97316', orangeText: 'var(--orange-text)', cta: '#C2410C', caution: '#B45309',
}

export type MarketPassAction = 'schedule' | 'hold' | 'trade' | 'ask' | 'financing' | 'share'
export type MarketPassPageProps = {
  view: MarketPassPageView | null
  status: 'loading' | 'ready' | 'unavailable'
  ratings: ReactNode
  title: string
  byline: string
  fallbackDealer: string
  onClose: () => void
  onAction: (a: MarketPassAction) => void
  /** First-party telemetry (the room's /track batch, which drops bots server-side). */
  onTrack?: (kind: string, t?: number | null, meta?: Record<string, unknown>) => void
  /** National room: primaries are the solid brand orange with navy ink. */
  solidCta?: boolean
  /** A dealer-selected layout id. Absent or unknown keeps this page; layouts draw only at 768px and up. */
  layout?: string | null
  theme?: MarketPassTheme
  /** The AutoFilm rep who sent this room, as the room knows them; only the Advisor layout draws it. */
  rep?: LayoutRep | null
  /** The /mp/ room, opened with no video behind it: the unavailable state does not point at one. */
  standalone?: boolean
  /** The auto(LABELS) MarketPASS assessment, handed to the layouts as served (Classic draws it through `ratings`). */
  assessment?: MarketPassView | null
}

const SV = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
const Glyph = ({ d, size = 20 }: { d: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" style={{ width: u(size), height: u(size), flexShrink: 0 }} {...SV}>{d}</svg>
)
const G = {
  close: <path d="M18 6 6 18M6 6l12 12" />,
  share: <><circle cx="18" cy="5" r="3" /><circle cx="6" cy="12" r="3" /><circle cx="18" cy="19" r="3" /><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4" /></>,
  check: <path d="m20 6-11 11-5-5" />,
  dash: <path d="M5 12h14" />,
  chevL: <path d="m15 18-6-6 6-6" />,
  chevR: <path d="m9 18 6-6-6-6" />,
  phone: <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />,
  msg: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  cal: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></>,
  doc: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></>,
  card: <><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" /></>,
  swap: <><path d="M3 8h14l-3-3M21 16H7l3 3" /></>,
  hold: <><rect x="9" y="3" width="6" height="18" rx="2" /><path d="M3 8v8M21 8v8" /></>,
  ext: <><path d="M15 3h6v6M10 14 21 3" /><path d="M18 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5" /></>,
  tag: <><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L2 12V2h10l8.6 8.6a2 2 0 0 1 0 2.8z" /><path d="M7 7h.01" /></>,
}

function useWide() {
  const [is, setIs] = useState(() => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches)
  useEffect(() => {
    const mq = window.matchMedia('(min-width: 900px)')
    const h = (e: MediaQueryListEvent) => setIs(e.matches)
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [])
  return is
}

const digits = (s: string | null | undefined) => String(s ?? '').replace(/[^0-9+]/g, '')
const fmtDate = (iso: string | null | undefined) => {
  const d = iso ? new Date(iso) : null
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : ''
}
const toneColor = (t: PvTone | null | undefined) => (t === 'positive' ? tok.orangeText : t === 'caution' ? tok.caution : tok.text)

const cardStyle: CSSProperties = { background: tok.card, border: `1px solid ${tok.line}`, borderRadius: u(18), padding: `${u(18)} ${u(18)}`, minWidth: 0 }
const eyebrow: CSSProperties = { fontSize: u(11), fontWeight: 800, letterSpacing: '0.08em', textTransform: 'uppercase', color: tok.meta, margin: 0 }
const h2: CSSProperties = { fontSize: u(19), fontWeight: 800, letterSpacing: '-0.01em', color: tok.text, margin: 0, lineHeight: 1.2 }
const body: CSSProperties = { fontSize: u(13.5), color: tok.muted, lineHeight: 1.5, margin: 0 }
const small: CSSProperties = { fontSize: u(12), color: tok.meta, lineHeight: 1.45, margin: 0 }

function Card({ id, label, children, style }: { id: string; label: string; children: ReactNode; style?: CSSProperties }) {
  return <section id={`mp-${id}`} data-mp-section={id} aria-label={label} style={{ ...cardStyle, ...style }}>{children}</section>
}
function CardHead({ title, head, sub }: { title: string; head?: string; sub?: string }) {
  return (
    <header style={{ marginBottom: u(12) }}>
      <h2 style={h2}>{title}</h2>
      {head && <p style={{ ...body, color: tok.text, fontWeight: 700, marginTop: u(6) }}>{head}</p>}
      {sub && <p style={{ ...body, marginTop: u(2) }}>{sub}</p>}
    </header>
  )
}
const Row = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => (
  <div style={{ display: 'flex', justifyContent: 'space-between', gap: u(12), padding: `${u(7)} 0`, fontSize: u(14), color: strong ? tok.text : tok.muted, fontWeight: strong ? 800 : 500, borderTop: `1px solid ${tok.line}` }}>
    <span>{k}</span><span style={{ color: tok.text, fontWeight: strong ? 800 : 600, textAlign: 'right' }}>{v}</span>
  </div>
)

function scrollToSection(id: string) {
  const el = document.getElementById(`mp-${id}`)
  if (el) el.scrollIntoView({ behavior: scrollMotion(), block: 'start' })
}

function Photo({ src, alt, style, eager, hideOnFail }: { src: string; alt: string; style?: CSSProperties; eager?: boolean; hideOnFail?: boolean }) {
  const [failed, setFailed] = useState(false)
  if (failed && hideOnFail) return null
  if (failed) return <div role="img" aria-label={alt} style={{ background: tok.card2, ...style }} />
  return <img src={src} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" onError={() => setFailed(true)} style={{ objectFit: 'cover', display: 'block', background: tok.card2, ...style }} />
}

/* ─── Hero ──────────────────────────────────────────────────────────── */
function Gallery({ g, title }: { g: NonNullable<MarketPassPageView['hero']>['gallery']; title: string }) {
  const [i, setI] = useState(0)
  const n = g.images.length
  if (!n) return <div data-mp-gallery="empty" style={{ aspectRatio: '16 / 10', background: tok.card2, borderRadius: u(18), border: `1px solid ${tok.line}` }} />
  const go = (d: number) => setI((x) => (x + d + n) % n)
  const nav = (side: 'left' | 'right', label: string, d: number) => (
    <button type="button" aria-label={label} onClick={() => go(d)} style={{ position: 'absolute', top: '50%', [side]: u(10), transform: 'translateY(-50%)', width: u(40), height: u(40), borderRadius: '50%', border: 'none', background: 'rgba(13,27,42,.62)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
      <Glyph d={d < 0 ? G.chevL : G.chevR} />
    </button>
  )
  return (
    <div data-mp-gallery>
      <div style={{ position: 'relative', borderRadius: u(18), overflow: 'hidden', border: `1px solid ${tok.line}`, aspectRatio: '16 / 10' }}>
        <Photo src={g.images[i]} alt={`${title}, photo ${i + 1} of ${n}`} eager={i === 0} style={{ width: '100%', height: '100%' }} />
        {n > 1 && nav('left', 'Previous photo', -1)}
        {n > 1 && nav('right', 'Next photo', 1)}
        <span style={{ position: 'absolute', right: u(10), bottom: u(10), padding: `${u(3)} ${u(10)}`, borderRadius: u(14), background: 'rgba(13,27,42,.72)', color: '#fff', fontSize: u(12), fontWeight: 700 }}>{i + 1} / {g.count}</span>
      </div>
      {n > 1 && (
        <div style={{ display: 'flex', gap: u(8), marginTop: u(8), overflowX: 'auto', paddingBottom: u(2) }}>
          {g.images.slice(0, 12).map((src, k) => (
            <button type="button" key={k} aria-label={`Show photo ${k + 1}`} aria-current={k === i} onClick={() => setI(k)} style={{ flex: '0 0 auto', width: u(72), height: u(52), padding: 0, borderRadius: u(10), overflow: 'hidden', border: `2px solid ${k === i ? tok.orange : tok.line}`, background: tok.card2, cursor: 'pointer' }}>
              <Photo src={src} alt="" style={{ width: '100%', height: '100%' }} />
            </button>
          ))}
        </div>
      )}
      {g.archivedPhotoNote && <p style={{ ...small, marginTop: u(8) }}>{g.archivedPhotoNote}</p>}
    </div>
  )
}

const chip: CSSProperties = { display: 'inline-flex', alignItems: 'center', padding: `${u(4)} ${u(10)}`, borderRadius: u(14), border: `1px solid ${tok.line}`, background: tok.card2, fontSize: u(12), fontWeight: 700, color: tok.text }

function VerifiedCard({ c }: { c: NonNullable<NonNullable<MarketPassPageView['hero']>['verifiedCard']> }) {
  const toneBar = { red: '#B91C1C', amber: tok.caution, gray: tok.meta }
  return (
    <div data-mp-verified-card style={{ ...cardStyle, marginTop: u(14) }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: u(10), flexWrap: 'wrap' }}>
        <h2 style={{ ...h2, fontSize: u(17) }}>{c.title}</h2>
        {c.badge && <span style={chip}>{c.badge}</span>}
      </div>
      <p style={{ ...body, marginTop: u(6) }}>{c.scopeLine}</p>
      {c.tiles.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(c.tiles.length, 3)}, minmax(0,1fr))`, gap: u(8), marginTop: u(12) }}>
          {c.tiles.map((t) => (
            <div key={t.status} data-mp-tile={t.status} style={{ padding: `${u(10)} ${u(8)}`, borderRadius: u(12), background: tok.card2, textAlign: 'center' }}>
              <p style={{ fontSize: u(22), fontWeight: 800, color: t.status === 'verified' ? tok.green : tok.text, margin: 0 }}>{t.count}</p>
              <p style={{ ...small, marginTop: u(2) }}>{t.label}</p>
            </div>
          ))}
        </div>
      )}
      {c.attention.length > 0 && (
        <ul style={{ listStyle: 'none', margin: `${u(12)} 0 0`, padding: 0, display: 'grid', gap: u(8) }}>
          {c.attention.map((a) => (
            <li key={a.key} data-mp-attention={a.tone} style={{ display: 'flex', gap: u(10), padding: `${u(10)} ${u(12)}`, borderRadius: u(12), background: tok.card2, borderLeft: `${u(4)} solid ${toneBar[a.tone]}` }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <p style={{ ...body, color: tok.text, fontWeight: 700 }}>{a.label}</p>
                <p style={{ ...small, marginTop: u(2) }}>{a.line}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {c.passed.length > 0 && (
        <ul style={{ listStyle: 'none', margin: `${u(12)} 0 0`, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(11rem, 1fr))', gap: `${u(6)} ${u(12)}` }}>
          {c.passed.map((p) => (
            <li key={p.key} data-mp-passed={p.dealerAttested ? 'attested' : 'verified'} style={{ display: 'flex', alignItems: 'center', gap: u(8), fontSize: u(13.5), color: tok.text }}>
              <span style={{ color: p.dealerAttested ? tok.muted : tok.green, display: 'flex' }}><Glyph d={G.check} size={18} /></span>
              <span>{p.label}{p.dealerAttested ? <span style={{ color: tok.meta }}> (dealer attested)</span> : null}</span>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={() => scrollToSection('verification')} style={{ marginTop: u(12), background: 'none', border: 'none', padding: 0, color: tok.orangeText, fontWeight: 700, fontSize: u(13.5), cursor: 'pointer', fontFamily: 'inherit' }}>{c.reportLinkLabel}</button>
    </div>
  )
}

function Hero({ hero, wide }: { hero: NonNullable<MarketPassPageView['hero']>; wide: boolean }) {
  const id = hero.identity
  const badges = wide ? id.trustBadgesDesktop : id.trustBadgesMobile
  return (
    <section data-mp-section="hero" aria-label="Vehicle" style={{ minWidth: 0 }}>
      <Gallery g={hero.gallery} title={id.title} />
      <div style={{ marginTop: u(14) }}>
        <span data-mp-condition style={{ ...chip, color: tok.orangeText, borderColor: tok.orange }}>{id.conditionLabel}</span>
        <h1 style={{ fontSize: u(wide ? 30 : 24), fontWeight: 800, letterSpacing: '-0.02em', color: tok.text, margin: `${u(8)} 0 0`, lineHeight: 1.15 }}>{id.title}</h1>
        {(id.vin || id.mileageDisplay) && (
          <p style={{ ...body, marginTop: u(6) }}>
            {id.mileageDisplay}{id.mileageDisplay && id.vin ? ' · ' : ''}{id.vin ? <>VIN <span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', color: tok.text }}>{id.vin}</span></> : null}
          </p>
        )}
        {badges.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: u(8), marginTop: u(10) }}>{badges.map((b) => <span key={b} style={chip}>{b}</span>)}</div>}
      </div>
      {hero.verifiedCard && <VerifiedCard c={hero.verifiedCard} />}
    </section>
  )
}

/* ─── Action Center ─────────────────────────────────────────────────── */
function PriceBlock({ price, wide }: { price: PvPrice; wide: boolean }) {
  const big: CSSProperties = { fontSize: u(36), fontWeight: 800, letterSpacing: '-0.03em', color: tok.text, margin: `${u(4)} 0 ${u(8)}`, lineHeight: 1 }
  if (price.mode === 'last_advertised') {
    return (
      <div data-mp-price="last_advertised">
        <p style={eyebrow}>{price.label}</p>
        {price.amount && <p style={big}>{price.amount.display}</p>}
        <p style={body}>{price.note}</p>
      </div>
    )
  }
  // No sourced amount: say so in words, never a blank or a dash.
  if (!price.total) {
    return (
      <div data-mp-price="unavailable">
        <p style={eyebrow}>{wide ? price.heading : price.mobileHeading}</p>
        <p style={{ ...body, fontWeight: 700, color: tok.text }}>{PRICE_UNAVAILABLE}</p>
      </div>
    )
  }
  const heading = wide ? price.heading : price.mobileHeading
  if (price.mode === 'headline') {
    return <div data-mp-price="headline"><p style={eyebrow}>{heading}</p><p style={big}>{price.total.display}</p></div>
  }
  const hasFee = !!price.fee
  return (
    <div data-mp-price="breakdown">
      <p style={eyebrow}>{heading}</p>
      <p style={big}>{price.total.display}</p>
      {price.lines.map((l) => <Row key={l.key} k={wide ? l.label : l.mobileLabel} v={l.display} />)}
      {hasFee && <Row k="Vehicle Selling Price" v={price.vehicleSellingPrice.display} />}
      {price.fee && <Row k={price.fee.label} v={price.fee.display} />}
      <Row k="Total Advertised Price" v={price.totalAdvertisedPrice.display} strong />
      {price.youSave && (
        <div data-mp-you-save style={{ display: 'flex', justifyContent: 'space-between', marginTop: u(8), padding: `${u(10)} ${u(12)}`, borderRadius: u(12), background: tok.card2, color: tok.orangeText, fontWeight: 800, fontSize: u(15) }}>
          <span>You Save</span><span>{price.youSave.display}</span>
        </div>
      )}
    </div>
  )
}

const ACTION_ICON: Record<PvAction['key'], ReactNode> = {
  test_drive: G.cal, reserve: G.hold, value_trade: G.swap, build_payment: G.card, ask_question: G.msg, documents: G.doc, save: G.tag, share: G.share, watch_price: G.tag,
}

function ActionCenter({ ac, wide, purchasable, hasDocuments, onAction, proof }: {
  proof?: MarketPassPageView['priceProof']
  ac: NonNullable<MarketPassPageView['actionCenter']>; wide: boolean; purchasable: boolean; hasDocuments: boolean; onAction: (a: MarketPassAction) => void
}) {
  const run = (k: PvAction['key']): (() => void) | null => {
    switch (k) {
      case 'test_drive': return purchasable ? () => onAction('schedule') : null
      case 'reserve': return purchasable ? () => onAction('hold') : null
      case 'value_trade': return purchasable ? () => onAction('trade') : null
      case 'build_payment': return purchasable ? () => onAction('financing') : null
      case 'ask_question': return () => onAction('ask')
      case 'documents': return hasDocuments ? () => scrollToSection('documents') : null
      case 'share': return () => onAction('share')
      default: return null
    }
  }
  const acts = ac.actions.map((a) => ({ a, go: run(a.key) })).filter((x): x is { a: PvAction; go: () => void } => !!x.go)
  const btn = (x: { a: PvAction; go: () => void }, kind: 'primary' | 'secondary' | 'tool') => (
    <button type="button" key={x.a.key} data-mp-action={x.a.key} onClick={x.go} style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: u(8), width: '100%', minHeight: u(kind === 'primary' ? 54 : 46), padding: `0 ${u(14)}`, borderRadius: u(14), fontFamily: 'inherit', fontSize: u(kind === 'primary' ? 16 : 14.5), fontWeight: 800, cursor: 'pointer',
      ...(kind === 'primary' ? ctaFill() : { background: tok.card2, color: tok.text }),
      border: kind === 'primary' ? 'none' : `1px solid ${kind === 'secondary' ? tok.orange : tok.line}`,
    }}>
      <Glyph d={ACTION_ICON[x.a.key]} />{x.a.label}
    </button>
  )
  const by = (g: PvAction['group']) => acts.filter((x) => x.a.group === g)
  const pay = ac.payment
  const next = ac.nextSteps.map((s) => ({ s, go: s.key === 'reserve' ? (purchasable ? () => onAction('hold') : null) : s.key === 'test_drive' ? (purchasable ? () => onAction('schedule') : null) : s.key === 'contact' ? () => onAction('ask') : null }))
    .filter((x): x is { s: typeof x.s; go: () => void } => !!x.go)
  const dc = ac.dealerCard
  return (
    <section id="mp-action-center" data-mp-section="actionCenter" aria-label={ac.heading} style={{ ...cardStyle, padding: u(20), display: 'grid', gap: u(14) }}>
      <h2 style={{ ...h2, fontSize: u(15), color: tok.meta, textTransform: 'uppercase', letterSpacing: '0.08em' }}>{ac.heading}</h2>
      <div id="mp-price"><PriceBlock price={ac.price} wide={wide} /></div>
      {proof && (proof.state === 'verified' || proof.state === 'unverified') && (proof.sourceLabel || proof.checkedDisplay) && (
        <div data-mp-price-proof={proof.state} style={{ display: 'grid', gap: u(2) }}>
          <p style={{ ...small, display: 'flex', alignItems: 'center', gap: u(6), color: proof.state === 'verified' ? tok.green : tok.meta, fontWeight: 600 }}>
            {proof.state === 'verified' && <Glyph d={G.check} size={14} />}
            <span>{[proof.sourceLabel, proof.state === 'verified' && proof.checkedDisplay ? `Checked ${proof.checkedDisplay}` : null].filter(Boolean).join(' · ')}</span>
          </p>
          {proof.governmentChargesNote && <p style={small}>{proof.governmentChargesNote}</p>}
        </div>
      )}
      {pay.state === 'available' && pay.monthly && (
        <div data-mp-payment="available" style={{ padding: `${u(12)} ${u(14)}`, borderRadius: u(12), background: tok.card2 }}>
          <p style={{ fontSize: u(22), fontWeight: 800, color: tok.text, margin: 0 }}>{pay.monthly.display}<span style={{ fontSize: u(13), color: tok.muted, fontWeight: 600 }}>/mo est.</span></p>
          {pay.assumptions && <p style={{ ...small, marginTop: u(4) }}>{pay.assumptions}</p>}
          {pay.chargesSummary && <p style={{ ...small, marginTop: u(4) }}>{pay.chargesSummary}</p>}
          {pay.disclaimer && <p style={{ ...small, marginTop: u(4) }}>{pay.disclaimer}</p>}
        </div>
      )}
      {pay.state === 'unavailable' && pay.unavailableMessage && <p data-mp-payment="unavailable" style={small}>{pay.unavailableMessage}</p>}
      {ac.taxNote && <p style={small}>{ac.taxNote}</p>}
      <div style={{ display: 'grid', gap: u(10) }}>
        {by('primary').map((x) => btn(x, 'primary'))}
        {by('secondary').map((x) => btn(x, 'secondary'))}
        {by('tool').length > 0 && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: u(10) }}>{by('tool').map((x, i, all) => <div key={x.a.key} style={{ gridColumn: all.length % 2 === 1 && i === all.length - 1 ? '1 / -1' : undefined }}>{btn(x, 'tool')}</div>)}</div>}
        {by('utility').map((x) => btn(x, 'tool'))}
      </div>
      {dc && (
        <div data-mp-dealer-card style={{ padding: `${u(12)} ${u(14)}`, borderRadius: u(12), background: tok.card2 }}>
          <p style={{ ...body, color: tok.text, fontWeight: 800 }}>{dc.name}</p>
          {dc.address && <p style={{ ...small, marginTop: u(2) }}>{dc.address}</p>}
          {digits(dc.phone) && <a href={`tel:${digits(dc.phone)}`} style={{ display: 'inline-flex', alignItems: 'center', gap: u(6), marginTop: u(6), color: tok.orangeText, fontWeight: 700, fontSize: u(14), textDecoration: 'none' }}><Glyph d={G.phone} size={18} />{dc.phone}</a>}
          <p style={{ ...small, marginTop: u(6) }}>{dc.availabilityNote}</p>
        </div>
      )}
      {next.length > 0 && (
        <div data-mp-next-steps>
          <p style={eyebrow}>Next steps</p>
          <ul style={{ listStyle: 'none', margin: `${u(6)} 0 0`, padding: 0, display: 'grid', gap: u(2) }}>
            {next.map((x) => (
              <li key={x.s.key}>
                <button type="button" onClick={x.go} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'none', border: 'none', borderTop: `1px solid ${tok.line}`, padding: `${u(11)} 0`, fontFamily: 'inherit', fontSize: u(14.5), fontWeight: 600, color: tok.text, cursor: 'pointer' }}>
                  <span>{x.s.label}</span><Glyph d={G.chevR} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p style={small}>{ac.privacyNote}</p>
    </section>
  )
}

/* ─── Content cards ─────────────────────────────────────────────────── */
function Verification({ v }: { v: NonNullable<MarketPassPageView['verification']> }) {
  return (
    <Card id="verification" label={v.heading}>
      <CardHead title={v.heading} sub={v.summaryLine} />
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(14rem, 1fr))', gap: u(8) }}>
        {v.checks.map((c) => {
          const ok = c.status === 'verified'
          return (
            <li key={c.key} data-mp-check={c.status} style={{ display: 'flex', alignItems: 'center', gap: u(10), padding: `${u(10)} ${u(12)}`, borderRadius: u(12), background: tok.card2 }}>
              <span aria-hidden="true" style={{ width: u(24), height: u(24), borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: ok ? tok.green : 'transparent', color: ok ? '#fff' : tok.meta, border: ok ? 'none' : `1.5px solid ${tok.meta}` }}>
                <Glyph d={ok ? G.check : G.dash} size={14} />
              </span>
              <div style={{ minWidth: 0 }}>
                <p style={{ ...body, color: tok.text, fontWeight: 700 }}>{c.name}</p>
                <p style={{ ...small, color: ok ? tok.green : tok.meta, fontWeight: 600 }}>{c.statusLabel}</p>
                {(c.sourceLabel || c.checkedDisplay) && <p data-mp-check-source style={small}>{[c.sourceLabel, c.checkedDisplay].filter(Boolean).join(' · ')}</p>}
              </div>
            </li>
          )
        })}
      </ul>
      <p style={{ ...small, marginTop: u(12) }}>{v.footnote}</p>
    </Card>
  )
}

function PositionBar({ fraction, low, high, label }: { fraction: number; low: string; high: string; label: string }) {
  const at = Math.max(0, Math.min(1, fraction)) * 100
  return (
    <div data-mp-position style={{ marginTop: u(8) }}>
      <div style={{ position: 'relative', height: u(10), borderRadius: u(6), background: tok.card2, border: `1px solid ${tok.line}` }}>
        <span role="img" aria-label={label} style={{ position: 'absolute', top: u(-5), left: `calc(${at}% - ${u(10)})`, width: u(20), height: u(20), borderRadius: '50%', background: tok.orange, border: `${u(3)} solid ${tok.card}` }} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: u(8) }}><span style={small}>{low}</span><span style={small}>{high}</span></div>
    </div>
  )
}

function MarketIntelligence({ m }: { m: NonNullable<MarketPassPageView['marketIntelligence']> }) {
  return (
    <Card id="marketIntelligence" label="Market Intelligence">
      <CardHead title="Market Intelligence" />
      {m.unavailable && <p style={body}>{m.unavailableMessage}</p>}
      {m.pricePosition && (
        <div>
          <p style={{ ...body, color: tok.text, fontWeight: 800 }}>{m.pricePosition.label}</p>
          <PositionBar fraction={m.pricePosition.fraction} low={m.pricePosition.lowLabel} high={m.pricePosition.highLabel} label={m.pricePosition.label} />
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(10rem, 1fr))', gap: u(10), marginTop: u(14) }}>
        {m.vsMarket && <Stat k="Versus market" v={m.vsMarket.display} cap={m.vsMarket.caption} color={toneColor(m.vsMarket.tone)} />}
        {m.estimatedMarketValue && <Stat k="Estimated market value" v={m.estimatedMarketValue.display} cap={m.estimatedMarketValue.caption} />}
        {m.sample && <Stat k={m.sample.label} v={m.sample.count != null ? String(m.sample.count) : ''} cap={m.sample.caption} />}
        {m.daysListed && <Stat k="Days listed" v={m.daysListed.value != null ? String(m.daysListed.value) : ''} cap={m.daysListed.caption} />}
      </div>
      {m.retrievedLabel && <p style={{ ...small, marginTop: u(10) }}>{m.retrievedLabel}</p>}
    </Card>
  )
}
const Stat = ({ k, v, cap, color }: { k: string; v: string; cap: string; color?: string }) => (
  <div style={{ padding: `${u(10)} ${u(12)}`, borderRadius: u(12), background: tok.card2, minWidth: 0 }}>
    <p style={small}>{k}</p>
    {v && <p style={{ fontSize: u(20), fontWeight: 800, color: color ?? tok.text, margin: `${u(2)} 0 0`, letterSpacing: '-0.01em' }}>{v}</p>}
    {cap && cap !== '\u2014' && <p style={{ ...small, marginTop: u(2) }}>{cap}</p>}
  </div>
)

function Warranty({ w }: { w: NonNullable<MarketPassPageView['warranty']> }) {
  return (
    <Card id="warranty" label={w.card.title}>
      <CardHead title={w.card.title} head={w.card.head} sub={w.card.sub} />
      <p style={{ ...body, color: tok.text, fontWeight: 700 }}>{w.heading}{w.expired ? ' (expired)' : ''}</p>
      {w.summary && <p style={{ ...body, marginTop: u(2) }}>{w.summary}</p>}
      {w.bars.map((b) => (
        <div key={b.key} data-mp-bar={b.key} style={{ marginTop: u(10) }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: u(8) }}><span style={{ ...body, color: tok.text, fontWeight: 600 }}>{b.label}</span>{b.text && <span style={small}>{b.text}</span>}</div>
          <div role="img" aria-label={`${b.label}: ${b.text ?? `${b.percent} percent remaining`}`} style={{ height: u(8), borderRadius: u(5), background: tok.card2, marginTop: u(5), overflow: 'hidden' }}>
            <div style={{ width: `${Math.max(0, Math.min(100, b.percent))}%`, height: '100%', background: tok.orange }} />
          </div>
        </div>
      ))}
      {w.coverageRows.map((r) => <Row key={r.key} k={`${r.label}${r.sub ? ` · ${r.sub}` : ''}`} v={r.term} />)}
      {w.dealerCoverage.map((d, i) => (
        <div key={i} data-mp-dealer-coverage={d.mode} style={{ marginTop: u(12), padding: `${u(12)} ${u(14)}`, borderRadius: u(12), background: tok.card2 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: u(8), flexWrap: 'wrap' }}>
            <p style={{ ...body, color: tok.text, fontWeight: 800 }}>{d.title}</p>
            <span style={{ ...chip, padding: `${u(2)} ${u(8)}` }}>{d.mode === 'included' ? 'Included' : 'Available'}</span>
          </div>
          <p style={{ ...small, marginTop: u(4) }}>{d.coverage}{d.lifetime ? ' · Lifetime' : ''}{d.termYears != null ? ` · ${d.termYears} yr` : ''}{d.termMiles != null ? ` · ${d.termMiles.toLocaleString('en-US')} mi` : ''}</p>
          <p style={{ ...body, marginTop: u(6) }}>{d.offer}</p>
          <p style={{ ...small, marginTop: u(6) }}>{d.disclosure}</p>
        </div>
      ))}
    </Card>
  )
}

function Equipment({ e }: { e: NonNullable<MarketPassPageView['equipment']> }) {
  const [all, setAll] = useState(false)
  const shown = all ? e.items : e.items.slice(0, 10)
  return (
    <Card id="equipment" label={e.card.title}>
      <CardHead title={e.card.title} head={e.card.head} sub={e.card.sub} />
      <ul style={{ margin: 0, paddingLeft: u(18), display: 'grid', gap: u(5), fontSize: u(14), color: tok.text }}>{shown.map((x, i) => <li key={i}>{x}</li>)}</ul>
      {e.items.length > 10 && (
        <button type="button" aria-expanded={all} onClick={() => setAll((x) => !x)} style={{ marginTop: u(10), background: 'none', border: 'none', padding: 0, color: tok.orangeText, fontWeight: 700, fontSize: u(13.5), cursor: 'pointer', fontFamily: 'inherit' }}>{all ? 'Show fewer' : `Show all ${e.count}`}</button>
      )}
      {e.availableAccessories.length > 0 && (
        <div style={{ marginTop: u(14) }}>
          <p style={eyebrow}>Available accessories</p>
          <ul style={{ margin: `${u(6)} 0 0`, paddingLeft: u(18), display: 'grid', gap: u(4), fontSize: u(13.5), color: tok.muted }}>{e.availableAccessories.map((x, i) => <li key={i}>{x}</li>)}</ul>
        </div>
      )}
    </Card>
  )
}

function History({ h }: { h: NonNullable<MarketPassPageView['history']> }) {
  return (
    <Card id="history" label={h.card.title}>
      <CardHead title={h.card.title} head={h.card.head} sub={h.card.sub} />
      {h.ownerCount != null && <p style={{ ...body, color: tok.text, fontWeight: 700 }}>{h.ownerCount === 1 ? '1 owner' : `${h.ownerCount} owners`}</p>}
      <ol style={{ listStyle: 'none', margin: `${u(8)} 0 0`, padding: 0, display: 'grid', gap: u(12) }}>
        {h.timeline.map((t, i) => (
          <li key={i} style={{ display: 'grid', gridTemplateColumns: `${u(84)} minmax(0,1fr)`, gap: u(10) }}>
            <span style={{ ...small, fontWeight: 700 }}>{t.when}</span>
            <div><p style={{ ...body, color: tok.text, fontWeight: 700 }}>{t.title}</p><p style={{ ...small, marginTop: u(2) }}>{t.detail}</p></div>
          </li>
        ))}
      </ol>
    </Card>
  )
}

function Specs({ s }: { s: NonNullable<MarketPassPageView['specs']> }) {
  return (
    <Card id="specs" label={s.card.title}>
      <CardHead title={s.card.title} head={s.card.head} sub={s.card.sub} />
      {s.rows.map((r, i) => <Row key={i} k={r.label} v={r.value} />)}
    </Card>
  )
}

function Strengths({ s, wide, reportUrl }: { s: NonNullable<MarketPassPageView['strengths']>; wide: boolean; reportUrl: string | null }) {
  const title = wide ? s.heading : s.mobileHeading
  return (
    <Card id="strengths" label={title}>
      <CardHead title={title} />
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: u(8) }}>
        {s.items.map((x, i) => (
          <li key={i} style={{ display: 'flex', gap: u(10), fontSize: u(14), color: tok.text, lineHeight: 1.45 }}>
            <span style={{ color: tok.orangeText, display: 'flex', paddingTop: u(1) }}><Glyph d={G.check} size={18} /></span><span>{x}</span>
          </li>
        ))}
      </ul>
      {reportUrl && <a href={reportUrl} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: u(6), marginTop: u(12), color: tok.orangeText, fontWeight: 700, fontSize: u(14), textDecoration: 'none' }}>{s.reportLinkLabel}<Glyph d={G.ext} size={16} /></a>}
    </Card>
  )
}

function PriceChart({ c }: { c: NonNullable<MarketPassPageView['marketComparison']> }) {
  const all = [...c.listingSeries, ...c.marketSeries]
  const ts = (iso: string) => Date.parse(iso)
  const xs = all.map((p) => ts(p.at)).filter((n) => Number.isFinite(n))
  const ys = all.map((p) => p.value)
  if (c.listingSeries.length < 2 || !xs.length) return null
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys)
  const W = 600, H = 220, P = { l: 12, r: 12, t: 16, b: 16 }
  const X = (iso: string) => P.l + (x1 === x0 ? 0 : ((ts(iso) - x0) / (x1 - x0)) * (W - P.l - P.r))
  const Y = (v: number) => H - P.b - (y1 === y0 ? 0.5 : (v - y0) / (y1 - y0)) * (H - P.t - P.b)
  const line = (s: { at: string; value: number }[]) => s.map((p) => `${X(p.at).toFixed(1)},${Y(p.value).toFixed(1)}`).join(' ')
  const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
  const last = c.listingSeries[c.listingSeries.length - 1], first = c.listingSeries[0]
  return (
    <figure data-mp-chart style={{ margin: `${u(14)} 0 0` }}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={c.chartSummary ?? 'Price history'} style={{ width: '100%', height: 'auto', display: 'block', background: tok.card2, borderRadius: u(12) }}>
        {c.hasMarketSeries && <polyline points={line(c.marketSeries)} fill="none" stroke="var(--meta)" strokeWidth="2.5" strokeDasharray="7 6" strokeLinecap="round" strokeLinejoin="round" />}
        <polyline points={line(c.listingSeries)} fill="none" stroke={tok.orange} strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={X(last.at)} cy={Y(last.value)} r="6" fill={tok.orange} />
        <circle cx={X(first.at)} cy={Y(first.value)} r="4.5" fill={tok.orange} />
      </svg>
      <figcaption style={{ display: 'flex', flexWrap: 'wrap', gap: `${u(4)} ${u(16)}`, marginTop: u(8), fontSize: u(12), color: tok.muted }}>
        <span><span aria-hidden="true" style={{ display: 'inline-block', width: u(16), height: u(3), background: tok.orange, verticalAlign: 'middle', marginRight: u(6) }} />This vehicle {usd(first.value)} to {usd(last.value)}</span>
        {c.hasMarketSeries && <span><span aria-hidden="true" style={{ display: 'inline-block', width: u(16), borderTop: `${u(3)} dashed ${tok.meta}`, verticalAlign: 'middle', marginRight: u(6) }} />{c.marketValueLabel ?? 'Market value'}</span>}
      </figcaption>
    </figure>
  )
}

function MarketComparison({ c }: { c: NonNullable<MarketPassPageView['marketComparison']> }) {
  return (
    <Card id="marketComparison" label="Market Comparison">
      <CardHead title="Market Comparison" sub={c.mode === 'trend' ? c.periodLabel ?? undefined : undefined} />
      {c.mode === 'unavailable' && <p style={body}>{c.unavailableMessage}</p>}
      {c.mode !== 'unavailable' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(10rem, 1fr))', gap: u(10) }}>
          {c.thisVehicle && <Stat k="This vehicle" v={c.thisVehicle.display} cap="" />}
          {c.marketValue && <Stat k={c.marketValueLabel ?? 'Market value'} v={c.marketValue.display} cap="" />}
        </div>
      )}
      {c.diffText && <p data-mp-diff={c.diffTone ?? 'neutral'} style={{ ...body, marginTop: u(10), fontWeight: 800, color: toneColor(c.diffTone) }}>{c.diffText}</p>}
      {c.mode === 'trend' && <PriceChart c={c} />}
      {c.mode === 'static' && c.staticPosition && <PositionBar fraction={c.staticPosition.fraction} low="" high="" label={c.staticPosition.label} />}
      {c.staticPositionNote && <p style={{ ...small, marginTop: u(8) }}>{c.staticPositionNote}</p>}
      {c.sampleLine && <p style={{ ...small, marginTop: u(8) }}>{c.sampleLine}</p>}
      {c.retrievedLine && <p style={{ ...small, marginTop: u(4) }}>{c.retrievedLine}</p>}
      {c.limitation && <p style={{ ...small, marginTop: u(4) }}>{c.limitation}</p>}
    </Card>
  )
}

function SimilarVehicles({ s }: { s: NonNullable<MarketPassPageView['similarVehicles']> }) {
  return (
    <Card id="similarVehicles" label="Similar Vehicles">
      <CardHead title="Similar Vehicles" />
      {s.items.length === 0 && <><p style={{ ...body, color: tok.text, fontWeight: 700 }}>{s.emptyHeadline}</p><p style={{ ...body, marginTop: u(2) }}>{s.emptyBody}</p></>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(15rem, 1fr))', gap: u(12) }}>
        {s.items.map((v) => (
          <article key={v.ref} data-mp-similar style={{ borderRadius: u(14), border: `1px solid ${tok.line}`, overflow: 'hidden', background: tok.card2 }}>
            {v.image && <Photo hideOnFail src={v.image} alt={v.title} style={{ width: '100%', aspectRatio: '16 / 10' }} />}
            <div style={{ padding: `${u(10)} ${u(12)} ${u(12)}` }}>
              <p style={{ ...body, color: tok.text, fontWeight: 800 }}><OfferLink href={v.href}>{v.title}</OfferLink></p>
              {v.trim && <p style={small}>{v.trim}</p>}
              <p style={{ ...small, marginTop: u(2) }}>{v.detailLine}</p>
              <p style={{ fontSize: u(18), fontWeight: 800, color: tok.text, margin: `${u(6)} 0 0` }}>{v.price?.display}</p>
              <p style={{ ...small, marginTop: u(2) }}>{v.priceDeltaLabel} · {v.matchLabel}</p>
            </div>
          </article>
        ))}
      </div>
    </Card>
  )
}

function FuelEconomy({ f }: { f: NonNullable<MarketPassPageView['fuelEconomy']> }) {
  const mpg: [string, number | null][] = [['Combined', f.combinedMpg], ['City', f.cityMpg], ['Highway', f.highwayMpg]]
  return (
    <Card id="fuelEconomy" label={f.heading}>
      <CardHead title={f.heading} />
      {f.available && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(7.5rem, 1fr))', gap: u(10) }}>
          {mpg.filter(([, n]) => n != null).map(([k, n]) => <Stat key={k} k={`${k} MPG`} v={String(n)} cap="" />)}
          {f.rangeMiles != null && <Stat k="Range" v={`${f.rangeMiles.toLocaleString('en-US')} mi`} cap="" />}
          {f.fuelType && <Stat k="Fuel" v={f.fuelType} cap="" />}
          {f.annualFuelCost && <Stat k={f.annualFuelCost.label} v={f.annualFuelCost.amount.display} cap="" />}
        </div>
      )}
      <p style={{ ...small, marginTop: u(10) }}>{f.note}</p>
      {(f.source || f.checkedAt) && <p style={{ ...small, marginTop: u(4) }}>{[f.source, f.checkedAt ? `Checked ${fmtDate(f.checkedAt) || f.checkedAt}` : ''].filter(Boolean).join(' · ')}</p>}
    </Card>
  )
}

function WhyBuy({ w, wide }: { w: NonNullable<MarketPassPageView['whyBuy']>; wide: boolean }) {
  const benefits = wide ? w.benefitsDesktop : w.benefits
  return (
    <Card id="whyBuy" label={w.heading}>
      <CardHead title={w.heading} sub={[w.servingSinceYear ? `Serving customers since ${w.servingSinceYear}` : '', w.yearsInBusiness ? `${w.yearsInBusiness} years in business` : ''].filter(Boolean).join(' · ') || undefined} />
      {w.storefrontImageUrl && <Photo hideOnFail src={w.storefrontImageUrl} alt={w.dealerName} style={{ width: '100%', aspectRatio: '16 / 7', borderRadius: u(12), marginBottom: u(12) }} />}
      <ul style={{ margin: 0, paddingLeft: u(18), display: 'grid', gap: u(5), fontSize: u(14), color: tok.text }}>{benefits.map((b, i) => <li key={i}>{b}</li>)}</ul>
      {w.reviewRating != null && <p data-mp-reviews style={{ ...body, marginTop: u(12), color: tok.text, fontWeight: 700 }}>{w.reviewRating} out of 5{w.reviewCount != null ? ` from ${w.reviewCount.toLocaleString('en-US')} reviews` : ''}</p>}
      {w.certifications.length > 0 && (
        <ul style={{ listStyle: 'none', margin: `${u(10)} 0 0`, padding: 0, display: 'grid', gap: u(6) }}>
          {w.certifications.map((c, i) => <li key={i}><span style={{ ...body, color: tok.text, fontWeight: 700 }}>{c.name}</span><span style={small}> · {c.caption}</span></li>)}
        </ul>
      )}
    </Card>
  )
}

function Confirm({ c }: { c: NonNullable<MarketPassPageView['confirmBeforePurchase']> }) {
  return (
    <Card id="confirmBeforePurchase" label="Confirm before purchase">
      <CardHead title="Confirm Before Purchase" />
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: u(10) }}>
        {c.rows.map((r, i) => <li key={i}><p style={{ ...body, color: tok.text, fontWeight: 700 }}>{r.title}</p><p style={{ ...small, marginTop: u(2) }}>{r.detail}</p></li>)}
      </ul>
      {c.historyReport && (
        <a href={c.historyReport.url} target="_blank" rel="noopener noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: u(6), marginTop: u(12), color: tok.orangeText, fontWeight: 700, fontSize: u(14), textDecoration: 'none' }}>
          {c.historyReport.label}{c.historyReport.providedBy ? ` (${c.historyReport.providedBy})` : ''}<Glyph d={G.ext} size={16} />
        </a>
      )}
    </Card>
  )
}

function About({ a }: { a: NonNullable<MarketPassPageView['about']> }) {
  return (
    <Card id="about" label="About this vehicle">
      <CardHead title="About This Vehicle" />
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(13rem, 1fr))', gap: u(10) }}>
        {a.highlights.map((h) => <li key={h.key} style={{ padding: `${u(10)} ${u(12)}`, borderRadius: u(12), background: tok.card2 }}><p style={{ ...body, color: tok.text, fontWeight: 700 }}>{h.label}</p>{h.sub && <p style={{ ...small, marginTop: u(2) }}>{h.sub}</p>}</li>)}
      </ul>
    </Card>
  )
}

function Overview({ o }: { o: NonNullable<MarketPassPageView['overview']> }) {
  const [full, setFull] = useState(false)
  return (
    <Card id="overview" label="Overview">
      <CardHead title="Overview" />
      <p style={{ ...body, color: tok.text, whiteSpace: 'pre-line' }}>{full ? o.fullText : o.text}</p>
      {o.truncated && <button type="button" aria-expanded={full} onClick={() => setFull((x) => !x)} style={{ marginTop: u(8), background: 'none', border: 'none', padding: 0, color: tok.orangeText, fontWeight: 700, fontSize: u(13.5), cursor: 'pointer', fontFamily: 'inherit' }}>{full ? 'Show less' : 'Read more'}</button>}
    </Card>
  )
}

function Photos({ p }: { p: NonNullable<MarketPassPageView['photos']> }) {
  return (
    <Card id="photos" label={p.heading}>
      <CardHead title={p.heading} sub={`${p.total} ${p.total === 1 ? 'photo' : 'photos'}`} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(9rem, 1fr))', gap: u(8) }}>
        {p.images.map((src, i) => <Photo key={i} src={src} alt={`Photo ${i + 1}`} style={{ width: '100%', aspectRatio: '4 / 3', borderRadius: u(10) }} />)}
      </div>
    </Card>
  )
}

function Documents({ d }: { d: NonNullable<MarketPassPageView['documents']> }) {
  const ws = d.windowSticker
  const linkStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: u(6), color: tok.orangeText, fontWeight: 700, fontSize: u(14), textDecoration: 'none' }
  return (
    <Card id="documents" label="Documents">
      <CardHead title="Documents" />
      {ws && (
        <div data-mp-sticker style={{ display: 'flex', gap: u(14), padding: u(12), borderRadius: u(14), background: tok.card2, alignItems: 'flex-start' }}>
          {ws.thumbnailUrl && <Photo hideOnFail src={ws.thumbnailUrl} alt="" style={{ width: u(76), height: u(100), borderRadius: u(8), flexShrink: 0 }} />}
          <div style={{ minWidth: 0 }}>
            <p style={{ ...body, color: tok.text, fontWeight: 800 }}>{ws.title}</p>
            <p style={{ ...small, marginTop: u(3) }}>{ws.description}</p>
            <p style={{ ...small, marginTop: u(3) }}>{ws.verifiedLabel} · {ws.format}{ws.updatedDisplay ? ` · Updated ${ws.updatedDisplay}` : ''}</p>
            <a href={ws.pdfUrl} target="_blank" rel="noopener noreferrer" style={{ ...linkStyle, marginTop: u(8) }}>{ws.ctaLabel}<Glyph d={G.ext} size={16} /></a>
          </div>
        </div>
      )}
      <ul style={{ listStyle: 'none', margin: `${u(ws ? 12 : 0)} 0 0`, padding: 0, display: 'grid', gap: u(10) }}>
        {d.links.map((l) => {
          const live = l.availability !== 'Not yet available'
          return (
            <li key={l.key} data-mp-document={l.availability} style={{ padding: `${u(10)} ${u(12)}`, borderRadius: u(12), border: `1px solid ${tok.line}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: u(10), flexWrap: 'wrap' }}>
                <p style={{ ...body, color: tok.text, fontWeight: 700 }}>{l.title}</p>
                <span style={{ ...small, fontWeight: 700 }}>{l.availability}</span>
              </div>
              <p style={{ ...small, marginTop: u(2) }}>{l.source} · {l.scope}</p>
              <p style={{ ...small, marginTop: u(2) }}>{l.why}</p>
              {live && <a href={l.url} target="_blank" rel="noopener noreferrer" style={{ ...linkStyle, marginTop: u(6), fontSize: u(13.5) }}>{l.external ? 'Open external source' : 'Open document'}<Glyph d={G.ext} size={16} /></a>}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

function Footer({ f, updated }: { f: NonNullable<MarketPassPageView['footer']>; updated: string }) {
  const tel = digits(f.dealerPhone)
  return (
    <footer data-mp-section="footer" style={{ padding: `${u(8)} ${u(4)} ${u(24)}`, display: 'grid', gap: u(6) }}>
      {f.helpLine && (tel ? <a href={`tel:${tel}`} style={{ ...body, color: tok.orangeText, fontWeight: 700, textDecoration: 'none' }}>{f.helpLine}</a> : <p style={body}>{f.helpLine}</p>)}
      {f.offeredBy && <p style={small}>{f.offeredBy}</p>}
      {updated && <p style={small}>Vehicle data updated {updated}.</p>}
      {f.links.length > 0 && <nav aria-label="Legal" style={{ display: 'flex', flexWrap: 'wrap', gap: u(16) }}>{f.links.map((l) => <a key={l.path} href={l.path} style={{ ...small, color: tok.muted }}>{l.label}</a>)}</nav>}
    </footer>
  )
}

function Rail({ items, tel, onAction }: { items: { key: string; label: string; primary: boolean }[]; tel: string; onAction: (a: MarketPassAction) => void }) {
  const base: CSSProperties = { flex: 1, minHeight: u(48), borderRadius: u(12), fontFamily: 'inherit', fontSize: u(14), fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: u(6), textDecoration: 'none', cursor: 'pointer' }
  const look = (primary: boolean): CSSProperties => ({ ...base, ...(primary ? ctaFill() : { background: tok.card2, color: tok.text }), border: primary ? 'none' : `1px solid ${tok.line}` })
  const drawn = items.map((i) => {
    if (i.key === 'call') return tel ? <a key={i.key} href={`tel:${tel}`} style={look(i.primary)}><Glyph d={G.phone} size={18} />{i.label}</a> : null
    const go = i.key === 'text' ? () => onAction('ask') : i.key === 'test_drive' ? () => onAction('schedule') : i.key === 'todays_price' ? () => scrollToSection('action-center') : null
    return go ? <button type="button" key={i.key} onClick={go} style={look(i.primary)}>{i.label}</button> : null
  }).filter(Boolean)
  if (!drawn.length) return null
  return <nav data-mp-section="stickyRail" aria-label="Quick actions" style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 3, display: 'flex', justifyContent: 'center', background: tok.page, borderTop: `1px solid ${tok.line}`, padding: `${u(10)} ${u(12)} calc(${u(10)} + env(safe-area-inset-bottom))` }}><div style={{ display: 'flex', gap: u(8), width: '100%', maxWidth: u(430) }}>{drawn}</div></nav>
}

/* ─── The page ──────────────────────────────────────────────────────── */
function ClassicMarketPassPage({ view, status, ratings, title, byline, fallbackDealer, onClose, onAction, onTrack, solidCta, standalone }: MarketPassPageProps) {
  ctaSolid = !!solidCta
  const wide = useWide()
  const rootRef = React.useRef<HTMLDivElement>(null)
  // Escape is App.tsx's: it closes a sheet opened over this page first.
  useModalFocus(rootRef, true)
  // One open per mount and one view per section, when a section is at least
  // half on screen: what was read, not every scroll.
  useEffect(() => {
    if (status !== 'ready' || !onTrack) return
    onTrack('marketpass_open', null, { w: window.innerWidth || 0 })
    const root = rootRef.current
    if (!root || typeof IntersectionObserver === 'undefined') return
    const seen = new Set<string>()
    const ob = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const k = (e.target as HTMLElement).getAttribute('data-mp-section') || ''
        if (!e.isIntersecting || !k || seen.has(k)) continue
        seen.add(k)
        onTrack('marketpass_section', null, { section: k })
      }
    }, { root, threshold: 0.5 })
    root.querySelectorAll('[data-mp-section]').forEach((el) => ob.observe(el))
    return () => ob.disconnect()
  }, [status, onTrack])
  const shell: CSSProperties = { position: 'fixed', inset: 0, zIndex: 150, background: tok.page, color: tok.text, overflowY: 'auto', overscrollBehavior: 'contain' }
  const dealer = view?.header?.dealerName || fallbackDealer
  const header = (
    <header style={{ position: 'sticky', top: 0, zIndex: 5, background: tok.page, borderBottom: `1px solid ${tok.line}` }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: u(12), padding: `0 ${u(wide ? 32 : 14)}`, height: u(wide ? 64 : 60), maxWidth: wide ? u(1520) : u(430), margin: '0 auto' }}>
        <button type="button" onClick={onClose} aria-label="Close MarketPASS" style={{ width: u(40), height: u(40), borderRadius: u(12), border: `1px solid ${tok.line}`, background: tok.card2, color: tok.muted, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}><Glyph d={G.close} /></button>
        <div style={{ display: 'flex', alignItems: 'center', gap: u(10), minWidth: 0, flex: 1 }}>
          {view?.header?.dealerLogoUrl && <Photo hideOnFail src={view.header.dealerLogoUrl} alt="" style={{ height: u(34), width: 'auto', maxWidth: u(120), objectFit: 'contain', background: 'transparent', flexShrink: 0 }} />}
          <div style={{ minWidth: 0 }}>
            <p data-mp-dealer style={{ fontSize: u(wide ? 17 : 15), fontWeight: 800, margin: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: tok.text }}>{dealer}</p>
            {wide && view?.header?.dealerAddress && <p style={{ ...small, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{view.header.dealerAddress}</p>}
          </div>
        </div>
        <div data-mp-identity style={{ textAlign: 'right', flexShrink: 0 }}>
          <p tabIndex={-1} data-dialog-focus="" style={{ fontSize: u(wide ? 17 : 15), fontWeight: 800, color: tok.text, margin: 0, letterSpacing: '-0.01em', lineHeight: 1.1 }}>{title}</p>
          <p style={{ fontSize: u(10.5), fontWeight: 500, color: tok.muted, margin: 0 }}>{byline.replace(/AutoFilm$/i, '')}<span style={{ fontWeight: 900 }}><span style={{ color: tok.orange }}>auto</span><span style={{ color: tok.text }}>FILM</span></span></p>
        </div>
        {view?.header?.actions.includes('share') && (
          <button type="button" onClick={() => onAction('share')} aria-label="Share this vehicle" style={{ width: u(40), height: u(40), borderRadius: u(12), border: `1px solid ${tok.line}`, background: tok.card2, color: tok.text, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 }}><Glyph d={G.share} /></button>
        )}
      </div>
    </header>
  )
  const frame = (inner: ReactNode) => <div role="dialog" aria-modal="true" aria-label={`${title}, ${byline}`} data-marketpass-page={status} ref={rootRef} style={shell}>{header}{inner}</div>
  if (status !== 'ready' || !view) {
    return frame(
      <div style={{ maxWidth: u(430), margin: '0 auto', padding: `${u(48)} ${u(20)}`, textAlign: 'center' }}>
        {status === 'loading'
          ? <p role="status" style={{ ...body, fontSize: u(15) }}>Loading MarketPASS…</p>
          : <>
              <p role="alert" style={{ ...h2, fontSize: u(18) }}>MarketPASS is not available right now</p>
              <p style={{ ...body, marginTop: u(8) }}>{standalone ? 'Please try again later or contact the dealership.' : 'You can still use everything on your video page.'}</p>
              <button type="button" onClick={onClose} style={{ marginTop: u(18), minHeight: u(48), padding: `0 ${u(22)}`, borderRadius: u(14), border: 'none', ...ctaFill(), fontFamily: 'inherit', fontSize: u(15), fontWeight: 800, cursor: 'pointer' }}>{standalone ? 'Close' : 'Back to your video'}</button>
            </>}
      </div>,
    )
  }
  const av = view.availability
  const purchasable = av ? av.purchasable : true
  const tel = digits(view.actionCenter?.dealerCard?.phone) || digits(view.footer?.dealerPhone)
  const reportUrl = view.confirmBeforePurchase?.historyReport?.url ?? null
  const grid4: CSSProperties = { display: 'grid', gap: u(16), gridTemplateColumns: wide ? 'repeat(2, minmax(0,1fr))' : '1fr', alignItems: 'start' }
  const actionCenter = view.actionCenter && <ActionCenter ac={view.actionCenter} wide={wide} purchasable={purchasable} hasDocuments={!!view.documents} onAction={onAction} proof={view.priceProof} />
  const content = (
    <>
      {view.hero && <Hero hero={view.hero} wide={wide} />}
      {!wide && actionCenter}
      {ratings}
      {view.verification && <Verification v={view.verification} />}
      {view.marketIntelligence && <MarketIntelligence m={view.marketIntelligence} />}
      {(view.warranty || view.equipment || view.history || view.specs) && (
        <div style={grid4}>
          {view.warranty && <Warranty w={view.warranty} />}
          {view.equipment && <Equipment e={view.equipment} />}
          {view.history && <History h={view.history} />}
          {view.specs && <Specs s={view.specs} />}
        </div>
      )}
      {view.strengths && <Strengths s={view.strengths} wide={wide} reportUrl={reportUrl} />}
      {view.marketComparison && <MarketComparison c={view.marketComparison} />}
      {view.similarVehicles && <SimilarVehicles s={view.similarVehicles} />}
      {view.fuelEconomy && <FuelEconomy f={view.fuelEconomy} />}
      {view.whyBuy && <WhyBuy w={view.whyBuy} wide={wide} />}
      {view.confirmBeforePurchase && <Confirm c={view.confirmBeforePurchase} />}
      {view.about && <About a={view.about} />}
      {view.overview && <Overview o={view.overview} />}
      {view.photos && <Photos p={view.photos} />}
      {view.documents && <Documents d={view.documents} />}
      {view.footer && <Footer f={view.footer} updated={fmtDate(view.sourceUpdatedAt)} />}
    </>
  )
  return frame(
    <div style={{ maxWidth: wide ? u(1520) : u(430), margin: '0 auto', padding: `${u(16)} ${u(wide ? 32 : 14)} ${wide ? u(48) : u(96)}` }}>
      {av && !av.purchasable && (
        <div role="status" data-mp-availability={av.disposition} style={{ ...cardStyle, marginBottom: u(16), borderColor: tok.orange }}>
          <p style={{ ...h2, fontSize: u(17) }}>{av.label}</p>
          <p style={{ ...body, marginTop: u(4) }}>{av.message}</p>
          {av.asOfDisplay && <p style={{ ...small, marginTop: u(4) }}>As of {av.asOfDisplay}</p>}
        </div>
      )}
      {wide
        ? <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 360px', gap: u(28), alignItems: 'start' }}>
            <div style={{ display: 'grid', gap: u(16), minWidth: 0 }}>{content}</div>
            <div style={{ position: 'sticky', top: u(80) }}>{actionCenter}</div>
          </div>
        : <div style={{ display: 'grid', gap: u(14) }}>{content}</div>}
      {!wide && view.stickyRail && <Rail items={view.stickyRail.items} tel={tel} onAction={onAction} />}
    </div>,
  )
}

function useMinWidth(px: number) {
  const q = `(min-width: ${px}px)`
  const [is, setIs] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => {
    const mq = window.matchMedia(q)
    const h = (e: MediaQueryListEvent) => setIs(e.matches)
    setIs(mq.matches)
    mq.addEventListener('change', h)
    return () => mq.removeEventListener('change', h)
  }, [q])
  return is
}

export function MarketPassPage(props: MarketPassPageProps) {
  const wideEnough = useMinWidth(MP_LAYOUT_MIN_WIDTH)
  const { layout, theme, rep, assessment, ...rest } = props
  if (layout && MP_LAYOUT_IDS.includes(layout) && wideEnough && props.status === 'ready' && props.view) {
    return (
      <React.Suspense fallback={null}>
        {React.createElement(LAYOUT_VIEWS[layout as MarketPassLayoutId], { view: props.view, theme: theme ?? 'light', title: props.title, byline: props.byline, fallbackDealer: props.fallbackDealer, onClose: props.onClose, onAction: props.onAction, onTrack: props.onTrack, solidCta: props.solidCta, rep: rep ?? null, assessment: assessment ?? null })}
      </React.Suspense>
    )
  }
  return <ClassicMarketPassPage {...rest} />
}
