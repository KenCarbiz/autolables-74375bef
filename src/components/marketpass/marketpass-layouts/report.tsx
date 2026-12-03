import React, { useEffect, useRef, type ReactNode } from 'react'
import {
  BadgeCheck, Building2, Car, ChartNoAxesColumnIncreasing, ChevronRight, ClipboardList, ExternalLink, FileText, Fuel, Gauge,
  History, Layers, Phone, ShieldCheck, Tag, Wrench, X, CircleDot, CircleAlert, CircleDashed, CircleMinus, CircleCheck, UserRound,
} from 'lucide-react'
import type { MarketPassPageView } from '@/lib/marketPass/pageViewTypes'
import type { MarketPassView, MarketPassIndicator } from '@/components/marketpass/displayTypes'
import { useModalFocus } from '../modalFocus'
import { scrollMotion } from '../motion'
import {
  checkRows, dealerNames, documentItems, historyFacts, identityFacts, marketNote, normalizeEquipment, priceNote, warrantyView,
  type CheckTone, type EquipmentGroupKey,
} from './model'
import './report.css'

/* The shared MarketPASS full report and the approved assessment, drawn the same
 * way in every layout. Each layout keeps its own compact cards; this is the
 * route to everything the page contract supports. Nothing here computes a
 * score or a price: it draws the contract and the auto(LABELS) assessment. */

const I = { strokeWidth: 1.8 }
export type ReportSection = 'assessment' | 'pricing' | 'verification' | 'market' | 'equipment' | 'specs' | 'history' | 'warranty' | 'fuel' | 'overview' | 'documents' | 'dealer'
export type ContactInfo = { dealer: string; group: string | null; phone: string | null; tel: string; rep: { name: string; title: string; photo: string } | null }

const STATE_LABEL: Record<string, string> = { assessed: 'Rated', qualified: 'Limited evidence', unavailable: 'Not rated', adverse: 'Adverse finding', review: 'Under review' }
const SCALE = ['#DC2626', '#EA580C', '#CA8A04', '#65A30D', '#16A34A']
const segColor = (i: number, n: number) => SCALE[n <= 1 ? 0 : Math.round((i * (SCALE.length - 1)) / (n - 1))]

function Segments({ ind }: { ind: MarketPassIndicator }) {
  const n = ind.segments.length
  return (
    <div className="mpr-seg" role="img" aria-label={ind.ariaLabel} data-lit={ind.segmentIndex ?? 'none'}>
      {ind.segments.map((s) => <span key={s.index} title={s.label} style={ind.segmentIndex === s.index ? { background: segColor(s.index, n) } : undefined} />)}
    </div>
  )
}

/** The two approved indicators, compact. "Not rated" is drawn as not rated: no segment lights without an assessment. */
/** The first complete sentence: a compact summary that is never cut mid-reason. */
export const firstSentence = (s: string) => { const m = /^.+?[.!?](?=\s|$)/.exec(s.trim()); return m ? m[0] : s.trim() }

export function AssessmentCard({ mp, onDetails, className, region, compact }: { mp: MarketPassView; onDetails?: () => void; className?: string; region?: string; compact?: boolean }) {
  return (
    <section className={`mpo-card mpr-ass${compact ? ' mpr-ass-c' : ''} ${className ?? ''}`} data-mp-section="assessment" data-mpo-sec="assessment" data-mp-region={region} aria-label="MarketPASS assessment">
      <h2 className="mpo-ct"><BadgeCheck size={22} {...I} /><span>MarketPASS Assessment</span></h2>
      <div className="mpr-ass-g">
        {[mp.priceFairness, mp.vehicleConfidence].map((ind) => (
          <div key={ind.name} data-marketpass-indicator={ind.name} data-state={ind.state}>
            <small>{ind.name}</small>
            <b>{ind.label}</b>
            <Segments ind={ind} />
            {!compact && <em data-state={ind.state}>{STATE_LABEL[ind.state] ?? ind.state}</em>}
            {!compact && <p>{onDetails ? firstSentence(ind.explanation) : ind.explanation}</p>}
          </div>
        ))}
      </div>
      {compact ? (onDetails ? <button type="button" className="mpo-link mpr-why" data-mp-detail="assessment" onClick={onDetails}>Why, evidence and gaps<ChevronRight size={16} {...I} /></button> : null) : onDetails ? <button type="button" className="mpo-link" data-mp-detail="assessment" onClick={onDetails}>Evidence and gaps<ChevronRight size={18} {...I} /></button> : (
        <>
          {mp.vehicleConfidence.findings.length > 0 && <><p className="mpr-sub">What was found</p><ul className="mpr-ul">{mp.vehicleConfidence.findings.map((x) => <li key={x}>{x}</li>)}</ul></>}
          {mp.vehicleConfidence.gaps.length > 0 && <><p className="mpr-sub">Not verified</p><ul className="mpr-ul">{mp.vehicleConfidence.gaps.map((x) => <li key={x}>{x}</li>)}</ul></>}
          <p className="mpr-sub mpr-m">Assessed {mp.computedAt.slice(0, 10)}</p>
        </>
      )}
    </section>
  )
}

const TONE_ICON: Record<CheckTone, ReactNode> = {
  ok: <CircleCheck size={20} {...I} />, dealer: <UserRound size={20} {...I} />, pending: <CircleDashed size={20} {...I} />,
  none: <CircleMinus size={20} {...I} />, attention: <CircleAlert size={20} {...I} />,
}
/** A compact verification list: every check, its contract status, and a route to the details. */
export function CheckList({ view, limit, onDetails, rowsOpen, link = true }: { view: MarketPassPageView; limit?: number; onDetails: () => void; rowsOpen?: boolean; link?: boolean }) {
  const rows = checkRows(view)
  if (!rows.length) return null
  const shown = limit ? rows.slice(0, limit) : rows
  return (
    <>
      <ul className={`mpr-cl${rowsOpen ? ' open' : ''}`}>
        {shown.map((c) => rowsOpen
          ? <li key={c.key} data-mp-check={c.key} data-tone={c.tone}><button type="button" data-mp-detail="verification" onClick={onDetails}>{TONE_ICON[c.tone]}<b>{c.name}</b><span>{c.statusLabel}</span><ChevronRight size={20} {...I} /></button></li>
          : <li key={c.key} data-mp-check={c.key} data-tone={c.tone}>{TONE_ICON[c.tone]}<b>{c.name}</b><span>{c.statusLabel}</span></li>)}
      </ul>
      {link && <button type="button" className="mpo-link" data-mp-detail="verification" onClick={onDetails}>{rowsOpen ? "Full vehicle report" : `View all ${rows.length} checks`}<ChevronRight size={18} {...I} /></button>}
    </>
  )
}

/** Who to contact: the employee who shared this (name, title, photo) and the dealership's main line. */
export function ContactCard({ c, className }: { c: ContactInfo; className?: string }) {
  if (!c.dealer && !c.rep) return null
  return (
    <div className={`mpr-contact ${className ?? ''}`} data-mp-section="contact" aria-label="Contact">
      {c.rep && (
        <div className="who">
          {c.rep.photo ? <img src={c.rep.photo} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} /> : <span className="ph"><UserRound size={26} {...I} /></span>}
          <div><b data-mp-rep>{c.rep.name}</b>{c.rep.title && <small>{c.rep.title}</small>}<small>{c.dealer}</small></div>
        </div>
      )}
      {!c.rep && c.group && <p className="mpr-note">{c.dealer}, part of {c.group}</p>}
      {c.tel && <a className="mpo-btn s" data-mp-action="call" href={`tel:${c.tel}`}><Phone size={20} {...I} />Call {c.dealer}{c.phone ? ` · ${c.phone}` : ''}</a>}
    </div>
  )
}

export function contactOf(view: MarketPassPageView, fallbackDealer: string, rep: { name: string; first: string; title: string; photo: string } | null | undefined): ContactInfo {
  const { name, group } = dealerNames(view, fallbackDealer)
  const phone = view.actionCenter?.dealerCard?.phone ?? view.footer?.dealerPhone ?? null
  const tel = String(phone ?? '').replace(/[^0-9+]/g, '')
  return { dealer: name, group, phone, tel: tel.replace(/\+/g, '').length >= 7 ? tel : '', rep: rep && rep.name ? { name: rep.name, title: rep.title, photo: rep.photo } : null }
}

const GROUP_ICON: Record<EquipmentGroupKey, ReactNode> = {
  packages: <Layers size={20} {...I} />, safety: <ShieldCheck size={20} {...I} />, cameras: <CircleDot size={20} {...I} />, comfort: <Car size={20} {...I} />,
  tech: <ChartNoAxesColumnIncreasing size={20} {...I} />, convenience: <Tag size={20} {...I} />, exterior: <Car size={20} {...I} />, mechanical: <Wrench size={20} {...I} />,
  other: <ClipboardList size={20} {...I} />, accessories: <Wrench size={20} {...I} />, available: <Tag size={20} {...I} />,
}

type ReportProps = {
  view: MarketPassPageView
  assessment: MarketPassView | null
  section: ReportSection
  priceShown: boolean
  contact: ContactInfo
  priceBlock: ReactNode
  onClose: () => void
  onTrack?: (kind: string, t?: number | null, meta?: Record<string, unknown>) => void
}

/** Every supported section, in report order; a section with nothing to draw is left out of the menu, never shown empty. */
export function reportSections(view: MarketPassPageView, assessment: MarketPassView | null): { id: ReportSection; label: string }[] {
  const s: { id: ReportSection; label: string; on: boolean }[] = [
    { id: 'assessment', label: 'Assessment', on: !!assessment },
    { id: 'pricing', label: 'Pricing', on: !!view.actionCenter },
    { id: 'verification', label: 'Verification', on: (view.verification?.checks.length ?? 0) > 0 },
    { id: 'market', label: 'Market', on: true },
    { id: 'equipment', label: 'Equipment', on: (view.equipment?.items.length ?? 0) > 0 || (view.equipment?.availableAccessories.length ?? 0) > 0 },
    { id: 'specs', label: 'Specifications', on: (view.specs?.rows.length ?? 0) > 0 || identityFacts(view).length > 0 },
    { id: 'history', label: 'History', on: !!view.history && (historyFacts(view).length > 0 || view.history.timeline.length > 0) },
    { id: 'warranty', label: 'Warranty', on: !!view.warranty },
    { id: 'fuel', label: 'Fuel economy', on: !!view.fuelEconomy },
    { id: 'overview', label: 'Overview', on: !!view.overview },
    { id: 'documents', label: 'Documents', on: documentItems(view).length > 0 },
    { id: 'dealer', label: 'Dealership', on: true },
  ]
  return s.filter((x) => x.on).map(({ id, label }) => ({ id, label }))
}

const H = ({ id, icon, children }: { id: ReportSection; icon: ReactNode; children: ReactNode }) => <h3 id={`mpr-h-${id}`}>{icon}{children}</h3>

export function ReportDrawer({ view, assessment, section, priceShown, contact, priceBlock, onClose, onTrack }: ReportProps) {
  const ref = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  useModalFocus(ref, true, { onEscape: onClose })
  const sections = reportSections(view, assessment)
  const go = (id: ReportSection, smooth = true) => {
    const el = body.current?.querySelector<HTMLElement>(`[data-mpr="${id}"]`)
    if (el && body.current) body.current.scrollTo({ top: el.offsetTop - 8, behavior: smooth ? scrollMotion() : 'auto' })
  }
  useEffect(() => { go(section, false) }, [section])
  const rows = checkRows(view)
  const eq = normalizeEquipment(view.equipment?.items, view.equipment?.availableAccessories)
  const w = warrantyView(view)
  const docs = documentItems(view)
  const facts = historyFacts(view)
  const ids = identityFacts(view)
  const mi = view.marketIntelligence
  const mNote = marketNote(view, priceShown)
  const pNote = priceNote(view, priceShown)
  const fe = view.fuelEconomy
  const why = view.whyBuy
  const doc = (k: string) => onTrack?.('marketpass_document', null, { doc: k })
  return (
    <div className="mpr-back" data-dialog-backdrop="" onClick={onClose}>
      <div ref={ref} role="dialog" aria-modal="true" aria-labelledby="mpr-title" className="mpr" data-mp-report onClick={(e) => e.stopPropagation()}>
        <header className="mpr-top">
          <div><h2 id="mpr-title" tabIndex={-1} data-dialog-focus="">Full vehicle report</h2><p>{view.hero?.identity.title}{view.hero?.identity.vin ? ` · VIN ${view.hero.identity.vin}` : ''}</p></div>
          <button type="button" aria-label="Close the full report" onClick={onClose}><X size={22} {...I} /></button>
        </header>
        <div className="mpr-wrap">
          <nav aria-label="Report sections" className="mpr-nav">
            {sections.map((s) => <button type="button" key={s.id} aria-current={s.id === section || undefined} onClick={() => { go(s.id); onTrack?.('marketpass_detail', null, { section: s.id, via: 'menu' }) }}>{s.label}<ChevronRight size={18} {...I} /></button>)}
          </nav>
          <div className="mpr-body" ref={body}>
            {assessment && (
              <section data-mpr="assessment" aria-labelledby="mpr-h-assessment">
                <H id="assessment" icon={<BadgeCheck size={22} {...I} />}>MarketPASS Assessment</H>
                {[assessment.priceFairness, assessment.vehicleConfidence].map((ind) => (
                  <div className="mpr-ind" key={ind.name} data-marketpass-indicator={ind.name}>
                    <div className="hd"><b>{ind.name}</b><em data-state={ind.state}>{STATE_LABEL[ind.state] ?? ind.state}</em></div>
                    <p className="lbl">{ind.label}</p>
                    <Segments ind={ind} />
                    <p>{ind.explanation}</p>
                    {'comparablesDescription' in ind && ind.comparablesDescription && <p className="m">{ind.comparablesDescription}</p>}
                    {'findings' in ind && ind.findings.length > 0 && <><p className="sub">What was found</p><ul>{ind.findings.map((x) => <li key={x}>{x}</li>)}</ul></>}
                    {'gaps' in ind && ind.gaps.length > 0 && <><p className="sub">Not verified</p><ul>{ind.gaps.map((x) => <li key={x}>{x}</li>)}</ul></>}
                    {ind.evidence.length > 0 && <><p className="sub">Evidence</p><ul>{ind.evidence.map((e) => <li key={e.label}>{e.label}{e.source ? ` · ${e.source}` : ''}{e.retrievedAt ? ` · retrieved ${e.retrievedAt.slice(0, 10)}` : ''}</li>)}</ul></>}
                  </div>
                ))}
                <p className="m">Assessed {assessment.computedAt.slice(0, 10)} · {assessment.assessmentVersion}. Verification completion and this assessment are separate: a check can be complete while confidence stays limited.</p>
              </section>
            )}
            {view.actionCenter && (
              <section data-mpr="pricing" aria-labelledby="mpr-h-pricing">
                <H id="pricing" icon={<Tag size={22} {...I} />}>Pricing</H>
                {priceShown ? priceBlock : <p data-mp-price-note>{pNote}</p>}
                {priceShown && view.actionCenter.taxNote && <p className="m">{view.actionCenter.taxNote}</p>}
              </section>
            )}
            {rows.length > 0 && (
              <section data-mpr="verification" aria-labelledby="mpr-h-verification">
                <H id="verification" icon={<ShieldCheck size={22} {...I} />}>Verification</H>
                {view.verification && <p className="m">{view.verification.summaryLine}</p>}
                <ol className="mpr-checks">
                  {rows.map((c) => (
                    <li key={c.key} data-mp-check-detail={c.key} data-tone={c.tone}>
                      <div className="hd">{TONE_ICON[c.tone]}<b>{c.name}</b><em data-tone={c.tone}>{c.statusLabel}</em></div>
                      {c.what && <p className="m">{c.what}</p>}
                      {c.finding && <p>{c.finding}</p>}
                      {(c.source || c.checked) && <p className="m">{[c.source ? `Source: ${c.source}` : null, c.checked ? `Checked ${c.checked}` : null].filter(Boolean).join(' · ')}</p>}
                      {c.nextStep && <p className="nx">{c.nextStep}</p>}
                    </li>
                  ))}
                </ol>
                {view.verification?.footnote && <p className="m">{view.verification.footnote}</p>}
              </section>
            )}
            <section data-mpr="market" aria-labelledby="mpr-h-market">
              <H id="market" icon={<ChartNoAxesColumnIncreasing size={22} {...I} />}>Market</H>
              {mNote ? <p data-mp-market-note>{mNote}</p> : mi && (
                <dl className="mpr-dl">
                  {mi.range && <div><dt>Market price range</dt><dd>{mi.range.low.display} to {mi.range.high.display}</dd></div>}
                  {mi.range?.average && <div><dt>Estimated market value</dt><dd>{mi.range.average.display}</dd></div>}
                  {mi.sample?.count != null && <div><dt>{mi.sample.label}</dt><dd>{mi.sample.count}</dd></div>}
                  {mi.daysListed?.value != null && <div><dt>Days on market ({mi.daysListed.caption})</dt><dd>{mi.daysListed.value}</dd></div>}
                  {mi.retrievedLabel && <div><dt>Retrieved</dt><dd>{mi.retrievedLabel.replace(/^Market data retrieved /, '')}</dd></div>}
                </dl>
              )}
              {view.marketComparison?.limitation && <p className="m">{view.marketComparison.limitation}</p>}
              {view.similarVehicles && view.similarVehicles.count === 0 && view.similarVehicles.emptyBody && <p className="m">{view.similarVehicles.emptyBody}</p>}
            </section>
            {sections.some((s) => s.id === 'equipment') && (
              <section data-mpr="equipment" aria-labelledby="mpr-h-equipment">
                <H id="equipment" icon={<Layers size={22} {...I} />}>Equipment ({eq.count})</H>
                <p className="m">Listed for this VIN by the vehicle&apos;s data sources. Whether an item is factory-installed or standard on the trim is not stated by the source; confirm anything that matters to you with the dealership.</p>
                {eq.groups.map((g) => (
                  <details key={g.key} className="mpr-grp" open={g.key !== 'other' && g.items.length <= 14} data-mp-eq-group={g.key}>
                    <summary>{GROUP_ICON[g.key]}<b>{g.label}</b><span>{g.items.length}</span></summary>
                    <ul>{g.items.map((it) => <li key={it.label}>{it.label}</li>)}</ul>
                  </details>
                ))}
              </section>
            )}
            {sections.some((s) => s.id === 'specs') && (
              <section data-mpr="specs" aria-labelledby="mpr-h-specs">
                <H id="specs" icon={<Gauge size={22} {...I} />}>Specifications</H>
                <dl className="mpr-dl">
                  {ids.map((f) => <div key={`id-${f.key}`}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}
                  {(view.specs?.rows ?? []).filter((r) => !ids.some((f) => f.value === r.value)).map((r) => <div key={`${r.label}-${r.value}`}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}
                </dl>
              </section>
            )}
            {sections.some((s) => s.id === 'history') && view.history && (
              <section data-mpr="history" aria-labelledby="mpr-h-history">
                <H id="history" icon={<History size={22} {...I} />}>History and ownership</H>
                {facts.length > 0 && <ul className="mpr-facts">{facts.map((f) => <li key={f.key} data-verified={f.verified}><b>{f.label}</b><span>{f.sub}</span></li>)}</ul>}
                {view.history.timeline.length > 0 && <ol className="mpr-tl">{view.history.timeline.map((t, k) => <li key={k}><b>{t.when}</b><span>{t.title}</span><small>{t.detail}</small></li>)}</ol>}
              </section>
            )}
            {w && (
              <section data-mpr="warranty" aria-labelledby="mpr-h-warranty">
                <H id="warranty" icon={<ShieldCheck size={22} {...I} />}>Warranty</H>
                {w.terms && <p><b>Original factory terms:</b> {w.terms}</p>}
                {w.remaining.length > 0 && <dl className="mpr-dl">{w.remaining.map((b) => <div key={b.label}><dt>{b.label} remaining</dt><dd>{b.text}</dd></div>)}</dl>}
                {w.remainingNote && <p className="nx" data-mp-warranty-note>{w.remainingNote}</p>}
                {w.rows.length > 0 && <dl className="mpr-dl">{w.rows.map((r) => <div key={r.label}><dt>{r.label}<small>{r.sub}</small></dt><dd>{r.term}</dd></div>)}</dl>}
                {(view.warranty?.dealerCoverage ?? []).map((c) => <p key={c.title} className="m"><b>{c.title}</b> ({c.mode === 'included' ? 'included' : 'available'}): {c.coverage}. {c.disclosure}</p>)}
              </section>
            )}
            {fe && (
              <section data-mpr="fuel" aria-labelledby="mpr-h-fuel">
                <H id="fuel" icon={<Fuel size={22} {...I} />}>{fe.heading}</H>
                {fe.available ? (
                  <dl className="mpr-dl">
                    {fe.combinedMpg != null && <div><dt>Combined</dt><dd>{fe.combinedMpg} MPG</dd></div>}
                    {fe.cityMpg != null && <div><dt>City</dt><dd>{fe.cityMpg} MPG</dd></div>}
                    {fe.highwayMpg != null && <div><dt>Highway</dt><dd>{fe.highwayMpg} MPG</dd></div>}
                    {fe.annualFuelCost && <div><dt>{fe.annualFuelCost.label}</dt><dd>{fe.annualFuelCost.amount.display}</dd></div>}
                    {fe.rangeMiles != null && <div><dt>Range</dt><dd>{fe.rangeMiles} mi</dd></div>}
                  </dl>
                ) : null}
                <p className="m">{fe.note}{fe.source ? ` Source: ${fe.source}${fe.checkedAt ? `, ${fe.checkedAt}` : ''}.` : ''}</p>
              </section>
            )}
            {view.overview && (
              <section data-mpr="overview" aria-labelledby="mpr-h-overview">
                <H id="overview" icon={<Car size={22} {...I} />}>Overview</H>
                <p className="ov">{view.overview.fullText}</p>
              </section>
            )}
            {docs.length > 0 && (
              <section data-mpr="documents" aria-labelledby="mpr-h-documents">
                <H id="documents" icon={<FileText size={22} {...I} />}>Documents</H>
                <ul className="mpr-docs">
                  {docs.map((d) => (
                    <li key={d.key} data-mp-doc={d.key}>
                      <a href={d.url} target="_blank" rel="noopener noreferrer" onClick={() => doc(d.key)}>
                        <FileText size={22} {...I} />
                        <span><b>{d.title}</b><small>{d.scope} · {d.availability} · {d.source}</small>{d.note && <small className="nt">{d.note}</small>}</span>
                        <ExternalLink size={20} {...I} />
                      </a>
                    </li>
                  ))}
                </ul>
                <p className="m">If a document does not open, its link may have expired. Reopen this page, or ask the dealership for a copy.</p>
              </section>
            )}
            <section data-mpr="dealer" aria-labelledby="mpr-h-dealer">
              <H id="dealer" icon={<Building2 size={22} {...I} />}>{why?.heading ?? `About ${contact.dealer}`}</H>
              <ContactCard c={contact} />
              {why && why.benefits.length > 0 && <ul>{why.benefits.map((b) => <li key={b}>{b}</li>)}</ul>}
              {why?.reviewRating != null && why.reviewCount != null && <p className="m">{why.reviewRating} rating from {why.reviewCount} reviews (dealer-reported)</p>}
              {view.header?.dealerAddress && <p className="m">{view.header.dealerAddress}</p>}
              {view.footer?.offeredBy && <p className="m">{view.footer.offeredBy}</p>}
            </section>
          </div>
        </div>
      </div>
    </div>
  )
}
