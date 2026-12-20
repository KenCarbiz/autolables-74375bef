import React, { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  Armchair, Car, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Cpu,
  Gauge, Maximize, Minus, Monitor, Phone, X, Settings2, ShieldCheck, Sparkles, Star, Sun, Volume2, Fuel, Snowflake, Wrench,
  Camera, Navigation, KeyRound, Flame, Wind, Award, Disc, Bluetooth, Link2,
} from 'lucide-react'
import type { MarketPassPageView, PvAction, PvActionCenter } from '@/lib/marketPass/pageViewTypes'
import { useModalFocus } from '../modalFocus'
import { scrollMotion } from '../motion'
import type { MarketPassTheme } from './config'
import type { MarketPassView } from '@/components/marketpass/displayTypes'
import { HIGHLIGHT_ORDER as ORDER, historyFacts, identityFacts, normalizeEquipment, orderHighlights, priceNote, marketNote } from './model'
import { ReportDrawer, contactOf, type ReportSection } from './report'
import { PRICE_UNAVAILABLE } from '../priceUnavailable'
import './overview.css'

type MpMoney = { amount: number; display: string }
export type MpRange = { low: MpMoney; average: MpMoney | null; high: MpMoney }
export type MpFact = { key: 'owners' | 'accidents' | 'title'; label: string; sub: string; verified: boolean }

/* Three fields the contract adds beside the typed view: each is drawn only when present, never as a zero or a dash. */
export const stockOf = (v: MarketPassPageView): string | null => {
  const s = (v.hero?.identity as { stockNumber?: string | null } | undefined)?.stockNumber
  const t = typeof s === 'string' ? s.trim() : ''
  return t ? (t.startsWith('#') ? t : `#${t}`) : null
}
export const rangeOf = (v: MarketPassPageView): MpRange | null => {
  const r = (v.marketIntelligence as { range?: MpRange | null } | null)?.range
  return r && r.low?.display && r.high?.display ? { low: r.low, high: r.high, average: r.average?.display ? r.average : null } : null
}
export const factsOf = (v: MarketPassPageView): MpFact[] => historyFacts(v) as MpFact[]
export const factOf = (v: MarketPassPageView, key: MpFact['key']): MpFact | null => factsOf(v).find((f) => f.key === key) ?? null
export const CHECK_FACT: Record<string, MpFact['key']> = { ownership: 'owners', history: 'accidents', title: 'title' }

export type Action = 'schedule' | 'hold' | 'trade' | 'ask' | 'financing' | 'share'
export type LayoutRep = { name: string; first: string; title: string; photo: string; phone: string; callLabel: string; available: boolean }
export type LayoutProps = {
  view: MarketPassPageView
  theme: MarketPassTheme
  title: string
  byline: string
  fallbackDealer: string
  onClose: () => void
  onAction: (a: Action) => void
  onTrack?: (kind: string, t?: number | null, meta?: Record<string, unknown>) => void
  solidCta?: boolean
  rep?: LayoutRep | null
  /** The auto(LABELS) MarketPASS assessment (Price Fairness, Vehicle Confidence), drawn as served. */
  assessment?: MarketPassView | null
}

export const digits = (s: string | null | undefined) => String(s ?? '').replace(/[^0-9+]/g, '')
export const I = { strokeWidth: 1.8 }
export const Slashes = ({ w = 31 }: { w?: number }) => (
  <svg viewBox="0 0 31 23" width={w} height={(w * 23) / 31} aria-hidden="true">
    <path d="M9 0h6.5L6.5 23H0z" fill="#F97316" /><path d="M20 0h6.5l-9 23H11z" fill="#F97316" />
  </svg>
)
export const Hold = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="18" rx="2" /><path d="M3 8v8M21 8v8" /></svg>
)

export function useScrollTo(rootRef: React.RefObject<HTMLDivElement>) {
  return (id: string) => {
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-mpo-sec="${id}"]`)
    if (el) el.scrollIntoView({ behavior: scrollMotion(), block: 'start' })
    else rootRef.current?.scrollTo({ top: 0, behavior: scrollMotion() })
  }
}

/** A blurred copy of the same photo behind a contained one, so the frame reads full
 *  without cropping the vehicle: the photo itself is always drawn whole. */
export const fillBg = (src?: string | null): CSSProperties | undefined => (src ? ({ ['--mp-bg' as string]: `url("${src.replace(/["\\()\s]/g, encodeURIComponent)}")` } as CSSProperties) : undefined)

export function Gallery({ g, title, horizontal = false, fill = false }: { g: NonNullable<MarketPassPageView['hero']>['gallery']; title: string; horizontal?: boolean; fill?: boolean }) {
  const [i, setI] = useState(0)
  const stage = useRef<HTMLDivElement>(null)
  const rail = useRef<HTMLDivElement>(null)
  const n = g.images.length
  const [fs, setFs] = useState(false)
  useEffect(() => {
    const h = () => setFs(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])
  const canFs = typeof document !== 'undefined' && document.fullscreenEnabled
  if (!n) return <><div className="mpo-stage" data-mp-gallery="empty" data-mp-region="photo"><div className="mpo-empty" /></div><div /></>
  const go = (d: number) => setI((x) => (x + d + n) % n)
  return (
    <>
      <div className={`mpo-stage${fill ? ' mp-fill' : ''}`} style={fill ? fillBg(g.images[i]) : undefined} ref={stage} data-mp-gallery data-mp-region="photo">
        <img src={g.images[i]} alt={`${title}, photo ${i + 1} of ${n}`} loading={i === 0 ? 'eager' : 'lazy'} decoding="async" />
        {n > 1 && <button type="button" className="mpo-nav l" aria-label="Previous photo" onClick={() => go(-1)}><ChevronLeft size={20} {...I} /></button>}
        {n > 1 && <button type="button" className="mpo-nav r" aria-label="Next photo" onClick={() => go(1)}><ChevronRight size={20} {...I} /></button>}
        <span className="mpo-count">{i + 1} / {g.count}</span>
        {canFs && <button type="button" className="mpo-fs" aria-label={fs ? 'Exit full screen' : 'View full screen'} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void stage.current?.requestFullscreen() }}><Maximize size={18} {...I} /></button>}
      </div>
      <div className={horizontal ? 'mpo-rail mpo-hrail' : 'mpo-rail'} data-mp-region="thumbnails">
        <div className="mpo-thumbs" ref={rail}>
          {g.images.map((src, k) => (
            <button type="button" key={k} className={`mpo-thumb${fill ? ' mp-fill' : ''}`} style={fill ? fillBg(src) : undefined} aria-label={`Photo ${k + 1}`} aria-current={k === i} onClick={() => setI(k)}><img src={src} alt="" loading="lazy" decoding="async" /></button>
          ))}
        </div>
        {!horizontal && n > 5 && <button type="button" className="mpo-more" aria-label="More photos" onClick={() => rail.current?.scrollBy({ top: 80, behavior: scrollMotion() })}><ChevronDown size={16} {...I} /></button>}
      </div>
    </>
  )
}

export const HIGHLIGHT_ORDER = ORDER
export { orderHighlights }
export const HIGHLIGHT_ICON: Record<string, ReactNode> = {
  int: <Armchair size={22} {...I} />, ext: <Car size={22} {...I} />, engine: <Cpu size={22} {...I} />, drive: <Settings2 size={22} {...I} />, trans: <Settings2 size={22} {...I} />, mpg: <Fuel size={22} {...I} />, hp: <Gauge size={22} {...I} />,
}

export function CopyVin({ vin }: { vin: string }) {
  const [done, setDone] = useState(false)
  const copy = async () => {
    try { await navigator.clipboard.writeText(vin); setDone(true); window.setTimeout(() => setDone(false), 1600) } catch { setDone(false) }
  }
  return (
    <span className="mpo-vin" data-mp-vin>VIN {vin}
      {typeof navigator !== 'undefined' && navigator.clipboard && <button type="button" className="mpo-copy" aria-label={done ? 'VIN copied' : 'Copy VIN'} onClick={copy}>{done ? <Check size={14} {...I} /> : <Copy size={14} {...I} />}</button>}
    </span>
  )
}

export const featIcon = (s: string): ReactNode => {
  const t = s.toLowerCase()
  const p = { size: 19, ...I }
  if (/seat|leather|captain|bench|lumbar/.test(t)) return <Armchair {...p} />
  if (/moonroof|sunroof|panoram|roof/.test(t)) return <Sun {...p} />
  if (/audio|speaker|radio|sound|bose|klipsch|harman|premium sound/.test(t)) return <Volume2 {...p} />
  if (/camera|around view|360|surround view|rear view|backup/.test(t)) return <Camera {...p} />
  if (/navigation|\bnav\b|gps/.test(t)) return <Navigation {...p} />
  if (/carplay|android|bluetooth|wi-fi|wifi|hotspot/.test(t)) return <Bluetooth {...p} />
  if (/display|screen|touch|cluster|head-up|hud|monitor/.test(t)) return <Monitor {...p} />
  if (/assist|brak|collision|blind|lane|cruise|safety|alert|sensor|park|pilot|airbag/.test(t)) return <ShieldCheck {...p} />
  if (/heated|warm/.test(t)) return <Flame {...p} />
  if (/ventilat|cool/.test(t)) return <Wind {...p} />
  if (/climate|a\/c|air condition/.test(t)) return <Snowflake {...p} />
  if (/keyless|push.?button|remote start|smart key|proximity/.test(t)) return <KeyRound {...p} />
  if (/tow|hitch|trailer/.test(t)) return <Link2 {...p} />
  if (/engine|turbo|transmission|drive|awd|4wd|hybrid/.test(t)) return <Cpu {...p} />
  if (/wheel|tire|rim|alloy/.test(t)) return <Disc {...p} />
  if (/suspension/.test(t)) return <Wrench {...p} />
  if (/trim|autograph|sensory|platinum|limited|luxury/.test(t)) return <Award {...p} />
  if (/package|premium/.test(t)) return <Sparkles {...p} />
  if (/phone|connect/.test(t)) return <Phone {...p} />
  return <Star {...p} />
}

export const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
export const axisUsd = (n: number, step: number) => (step >= 1000 ? `$${Math.round(n / 1000)}K` : usd(n))
export const mdy = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
}
export const ymd = (iso: string | null | undefined) => (iso ? String(iso).slice(0, 10) : '')

export function StepChart({ c, generatedAt, points = false }: { c: NonNullable<MarketPassPageView['marketComparison']>; generatedAt: string; points?: boolean }) {
  const L = c.listingSeries
  const all = [...L, ...(c.hasMarketSeries ? c.marketSeries : [])]
  const ts = all.map((p) => Date.parse(p.at)).filter(Number.isFinite)
  if (L.length < 2 || !ts.length) return null
  const lo0 = Math.min(...all.map((p) => p.value)), hi0 = Math.max(...all.map((p) => p.value))
  const span = Math.max(hi0 - lo0, 1)
  const raw = span / 4
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw
  const lo = Math.floor(lo0 / step) * step, hi = Math.max(Math.ceil(hi0 / step) * step, lo + step)
  const ticks: number[] = []
  for (let v = lo; v <= hi + 1e-6; v += step) ticks.push(v)
  const x0 = Math.min(...ts), x1 = Math.max(...ts)
  const W = 330, H = 108, P = { l: 40, r: 22, t: 12, b: 24 }
  const X = (iso: string) => P.l + (x1 === x0 ? 0 : ((Date.parse(iso) - x0) / (x1 - x0)) * (W - P.l - P.r))
  const Y = (v: number) => H - P.b - ((v - lo) / (hi - lo)) * (H - P.t - P.b)
  const step_ = (s: { at: string; value: number }[]) => s.map((p, k) => (k === 0 ? `M${X(p.at).toFixed(1)} ${Y(p.value).toFixed(1)}` : `H${X(p.at).toFixed(1)}V${Y(p.value).toFixed(1)}`)).join('')
  const line_ = (s: { at: string; value: number }[]) => s.map((p, k) => `${k === 0 ? 'M' : 'L'}${X(p.at).toFixed(1)} ${Y(p.value).toFixed(1)}`).join('')
  const path = points ? line_ : step_
  const last = L[L.length - 1]
  const lx = X(last.at), ly = Y(last.value)
  const label = ymd(last.at) === ymd(generatedAt) ? 'Today' : mdy(last.at)
  const tip = c.thisVehicle?.display ?? usd(last.value)
  const tw = 60
  const tx = Math.min(Math.max(lx - tw / 2, P.l), W - tw - 2)
  const xl = [0, 0.25, 0.5, 0.75, 1].map((f) => new Date(x0 + (x1 - x0) * f).toISOString())
  return (
    <figure data-mp-chart style={{ margin: 0 }}>
      <svg className="mpo-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={c.chartSummary ?? 'Price history'}>
        {ticks.map((v) => (
          <g key={v}><line x1={P.l} x2={W - P.r} y1={Y(v)} y2={Y(v)} stroke="var(--line)" strokeWidth="1" /><text x={P.l - 8} y={Y(v) + 3.5} textAnchor="end">{axisUsd(v, step)}</text></g>
        ))}
        {c.hasMarketSeries && <path d={step_(c.marketSeries)} fill="none" stroke="var(--meta)" strokeWidth="1.6" strokeDasharray="4 3" />}
        <path d={`${path(L)}V${H - P.b}H${X(L[0].at).toFixed(1)}Z`} fill="var(--orange)" opacity={points ? '.18' : '.12'} />
        <path d={path(L)} fill="none" stroke="var(--orange)" strokeWidth="2" strokeLinejoin="round" />
        {points && L.slice(0, -1).map((p) => <circle key={p.at} cx={X(p.at)} cy={Y(p.value)} r="3.2" fill="var(--card)" stroke="var(--orange)" strokeWidth="1.8" />)}
        <rect x={tx} y={Math.max(ly - 40, 0)} width={tw} height="30" rx="5" fill="var(--tip)" />
        <text x={tx + tw / 2} y={Math.max(ly - 40, 0) + 13} textAnchor="middle" style={{ fill: 'var(--tip-text)', fontWeight: 800, fontSize: 11 }}>{tip}</text>
        <text x={tx + tw / 2} y={Math.max(ly - 40, 0) + 24} textAnchor="middle" style={{ fill: 'var(--tip-text)', fontSize: 8.5 }}>{label}</text>
        <circle cx={lx} cy={ly} r="4.5" fill="var(--orange)" />
        {xl.map((d, k) => <text key={k} x={P.l + (k / 4) * (W - P.l - P.r)} y={H - 6} textAnchor={k === 0 ? 'start' : k === 4 ? 'end' : 'middle'}>{mdy(d)}</text>)}
      </svg>
      {c.hasMarketSeries && <figcaption className="mpo-leg"><span style={{ color: 'var(--orange-text)', fontWeight: 700 }}>This vehicle</span><span>{c.marketValueLabel ?? 'Market value'} (dashed)</span></figcaption>}
    </figure>
  )
}

export const Card = ({ id, label, children, className, region }: { id: string; label: string; children: ReactNode; className?: string; region?: string }) => (
  <section data-mp-section={id} data-mpo-sec={id} data-mp-region={region} aria-label={label} className={`mpo-card ${className ?? ''}`}>{children}</section>
)
export const CT = ({ icon, children, extra }: { icon: ReactNode; children: ReactNode; extra?: ReactNode }) => <h2 className="mpo-ct">{icon}<span>{children}{extra}</span></h2>


export const Dot = ({ ok }: { ok: boolean }) => <span className={`mpo-dot${ok ? ' ok' : ''}`}>{ok ? <Check size={13} strokeWidth={3} /> : <Minus size={13} strokeWidth={3} />}</span>
export const Pill = ({ ok, children }: { ok: boolean; children: ReactNode }) => <span className={`mpo-pill${ok ? ' ok' : ''}`}>{children}</span>


export function useLayoutShell(layoutId: string, view: MarketPassPageView, props: Pick<LayoutProps, 'onAction' | 'onTrack' | 'solidCta' | 'theme'> & { fallbackDealer?: string; rep?: LayoutRep | null; assessment?: MarketPassView | null }) {
  const { onAction, onTrack, solidCta, theme } = props
  const rootRef = useRef<HTMLDivElement>(null)
  useModalFocus(rootRef, true)
  const scrollTo = useScrollTo(rootRef)
  const trackRef = useRef(onTrack)
  trackRef.current = onTrack
  const track = (kind: string, meta?: Record<string, unknown>) => trackRef.current?.(kind, null, meta)
  const pageKey = `${view.vin}|${view.generatedAt}`
  // One open and one event per section for each time the page is opened, whatever
  // re-renders or a new onTrack identity do (the effect no longer depends on it).
  const sentOpen = useRef(new Set<string>()).current
  const sentSection = useRef(new Set<string>()).current

  useEffect(() => {
    if (!trackRef.current) return
    const openKey = `${pageKey}|${layoutId}`
    if (!sentOpen.has(openKey)) {
      sentOpen.add(openKey)
      track('marketpass_open', { w: window.innerWidth || 0, layout: layoutId, theme, price_proof: view.priceProof?.state ?? null, assessment: props.assessment ? 'served' : 'none' })
    }
    const root = rootRef.current
    if (!root || typeof IntersectionObserver === 'undefined') return
    const ob = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const k = (e.target as HTMLElement).getAttribute('data-mp-section') || ''
        const sk = `${pageKey}|${k}`
        if (!e.isIntersecting || !k || sentSection.has(sk)) continue
        sentSection.add(sk)
        track('marketpass_section', { section: k })
      }
    }, { root, threshold: 0.5 })
    root.querySelectorAll('[data-mp-section]').forEach((el) => ob.observe(el))
    return () => ob.disconnect()
  }, [layoutId, pageKey])

  const [reportAt, setReportAt] = useState<ReportSection | null>(null)
  const openReport = (s: ReportSection) => { setReportAt(s); track('marketpass_detail', { section: s, layout: layoutId }) }

  const ac = view.actionCenter, av = view.availability
  const purchasable = av ? av.purchasable : true
  const act = (a: Action, k: string) => () => { track('marketpass_action', { action: k, layout: layoutId }); onAction(a) }
  const run = (k: PvAction['key']): (() => void) | null => {
    switch (k) {
      case 'test_drive': return purchasable ? act('schedule', k) : null
      case 'reserve': return purchasable ? act('hold', k) : null
      case 'value_trade': return purchasable ? act('trade', k) : null
      case 'build_payment': return purchasable ? act('financing', k) : null
      case 'ask_question': return act('ask', k)
      default: return null
    }
  }
  const acts = (ac?.actions ?? []).map((a) => ({ a, go: run(a.key) })).filter((x): x is { a: PvAction; go: () => void } => !!x.go)
  const byKey = (k: PvAction['key']) => acts.find((x) => x.a.key === k)
  const Btn = ({ k, cls, icon, trail, label }: { k: PvAction['key']; cls: string; icon: ReactNode; trail?: ReactNode; label?: string }) => {
    const x = byKey(k)
    if (!x) return null
    return <button type="button" data-mp-action={k} className={`mpo-btn ${cls}${cls === 'p' && solidCta ? ' solid' : ''}`} onClick={x.go}>{icon}{label ?? x.a.label}{trail}</button>
  }
  const ps = view.priceProof?.state
  const priceShown = !!ac && ps !== 'conflict' && ps !== 'hidden' && ((ac.price.mode === 'breakdown' && !!ac.price.total) || (ac.price.mode === 'headline' && !!ac.price.total) || (ac.price.mode === 'last_advertised' && !!ac.price.amount))
  const dealer = view.header?.dealerName || ''
  const tel = digits(ac?.dealerCard?.phone) || digits(view.footer?.dealerPhone)
  const contact = contactOf(view, props.fallbackDealer ?? '', props.rep ?? null)
  const eqv = normalizeEquipment(view.equipment?.items, view.equipment?.availableAccessories)
  const heroTiles = orderHighlights(view.about?.highlights)
  const idFacts = identityFacts(view)
  const notes = { price: priceNote(view, priceShown), market: marketNote(view, priceShown) }
  const share = () => { track('marketpass_action', { action: 'share', layout: layoutId }); onAction('share') }
  const report = reportAt && (
    <ReportDrawer view={view} assessment={props.assessment ?? null} section={reportAt} priceShown={priceShown} contact={contact}
      priceBlock={ac ? <PriceBody ac={ac} mi={view.marketIntelligence} top="rail" /> : null}
      onClose={() => setReportAt(null)} onTrack={trackRef.current} />
  )
  return { rootRef, scrollTo, purchasable, acts, byKey, Btn, priceShown, dealer, tel, contact, eqv, heroTiles, idFacts, notes, openReport, report, share, track }
}

export const cols = (r: { fr: number }[], total = 1408) => (r.length < 3 ? [...r.map((x) => `${x.fr}fr`), `${Math.max(total - r.reduce((a, x) => a + x.fr, 0), 1)}fr`] : r.map((x) => `${x.fr}fr`)).join(' ')

export function PriceBody({ ac, mi, top }: { ac: PvActionCenter; mi: MarketPassPageView['marketIntelligence']; top: 'market' | 'save' | 'rail' }) {
  const p = ac.price
  if (p.mode === 'last_advertised') return <div data-mp-price="last_advertised"><p className="mpo-eyebrow" style={{ marginTop: 9 }}>{p.label}</p>{p.amount && <p className="mpo-big">{p.amount.display}</p>}<p className="mpo-note">{p.note}</p></div>
  if (!p.total) return <div data-mp-price="unavailable" id="mp-price"><p className="mpo-eyebrow" style={{ marginTop: 9 }}>{p.heading}</p><p className="mpo-note" style={{ fontWeight: 700 }}>{PRICE_UNAVAILABLE}</p></div>
  const save = p.mode === 'breakdown' ? p.youSave : null
  return (
    <div data-mp-price={p.mode} id="mp-price">
      <div className="mpo-ptop">
        <div><p className="mpo-eyebrow">{p.heading}</p><p className="mpo-big">{p.total.display}</p></div>
        {top === 'market' && mi?.vsMarket && !mi.unavailable && <div className="mpo-val"><b>{mi.pricePosition?.label ?? 'Compared to market'}</b><span>{mi.vsMarket.display} {mi.vsMarket.caption}</span></div>}
        {top === 'save' && save && <div className="mpo-val mpo-savebadge" data-mp-you-save><b>You Save</b><span>{save.display}</span></div>}
      </div>
      {p.mode === 'breakdown' && (
        <>
          <dl className="mpo-lines">
            {p.lines.map((l) => <div key={l.key}><dt>{l.label}</dt><dd>{l.display}</dd></div>)}
            {p.fee && <div><dt>Vehicle Selling Price</dt><dd>{p.vehicleSellingPrice.display}</dd></div>}
            {p.fee && <div><dt>{p.fee.label}</dt><dd>{p.fee.display}</dd></div>}
            <div className="t"><dt>Total Advertised Price</dt><dd>{p.totalAdvertisedPrice.display}</dd></div>
          </dl>
          {(top === 'market' || top === 'rail') && p.youSave && <div className="mpo-save" data-mp-you-save><span>You Save</span><span>{p.youSave.display}</span></div>}
        </>
      )}
    </div>
  )
}

/* The producer's own words and date for where the price came from; drawn only when the price itself is. */
export function PriceProof({ pp, taxNote }: { pp: MarketPassPageView['priceProof']; taxNote?: string | null }) {
  if (!pp || (pp.state !== 'verified' && pp.state !== 'unverified') || !(pp.sourceLabel || pp.checkedDisplay)) return null
  const ok = pp.state === 'verified'
  return (
    <div className="mpo-proof" data-mp-price-proof={pp.state}>
      <p className={ok ? 'ok' : undefined}>{ok && <ShieldCheck size={16} {...I} />}<span>{[pp.sourceLabel, ok && pp.checkedDisplay ? `Checked ${pp.checkedDisplay}` : null].filter(Boolean).join(' · ')}</span></p>
      {pp.governmentChargesNote && pp.governmentChargesNote !== taxNote && <p>{pp.governmentChargesNote}</p>}
    </div>
  )
}
export const CheckSource = ({ c }: { c: { sourceLabel?: string | null; checkedDisplay?: string | null } }) =>
  c.sourceLabel || c.checkedDisplay ? <small className="mpo-src" data-mp-check-source>{[c.sourceLabel, c.checkedDisplay].filter(Boolean).join(' · ')}</small> : null

export function Masthead({ title, sub, dealer, logo, tel, phone, onClose }: { title: string; sub?: string; dealer: string; logo?: string | null; tel: string; phone?: string | null; onClose: () => void }) {
  return (
    <header className="mpo-top" data-mp-region="header">
      <span className="mpo-mtn" aria-hidden="true" />
      <div className="mpo-brand">
        <span className="mpo-af"><Slashes /><b>AutoLabels</b></span>
        <span className="mpo-sep" aria-hidden="true" />
        <b className="mpo-mp" tabIndex={-1} data-dialog-focus="" data-mpo-title>{title}</b>
        {sub && <span className="mpa-vd">{sub}</span>}
      </div>
      <div className="mpo-topr">
        {logo && <img src={logo} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}
        <span data-mp-dealer>{dealer}</span>
        {tel && <a href={`tel:${tel}`}><Phone size={15} {...I} />{phone}</a>}
        <button type="button" className="mpo-x" aria-label="Close MarketPASS" onClick={onClose}><X size={16} {...I} /></button>
      </div>
    </header>
  )
}
