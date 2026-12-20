import React, { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight, ArrowLeftRight, Calendar, Car, ChartNoAxesColumnIncreasing, ChevronDown, ChevronLeft, ChevronRight, ChartLine, FileText, Gauge, History,
  MapPin, MessageCircle, Phone, ShieldCheck, Share2, Star, Tag, Cpu, Settings2, Clock, X, ClipboardCheck, ArrowLeft, Users, CircleCheck,
} from 'lucide-react'
import { scrollMotion } from '../motion'
import { CHECK_FACT, factOf, stockOf, Card, CT, CopyVin, Dot, fillBg, Gallery, Hold, I, Slashes, StepChart, cols, featIcon, usd, useLayoutShell, type LayoutProps } from './shared'
import { CheckSource, PriceBody, PriceProof } from './shared'
import { AssessmentCard, ContactCard, firstSentence } from './report'
import { checkRows, documentItems, historyFacts } from './model'
import { OfferLink } from '../OfferLink'
import './overview.css'
import './verified.css'

/* THE "03 VERIFIED REPORT" MARKETPASS LAYOUT (desktop and tablet).
 * Same contract and data rules as the other layouts. The board's confidence
 * gauge is a data visualisation of the contract's own verification result:
 * verifiedChecks out of totalChecks, drawn as given. It is not a score the
 * page computes, and it is green only when the contract says every check is
 * verified. Highest and lowest are picked from the contract's price series,
 * not calculated. */

const splitTitle = (t: string): [string, string] => {
  const m = /^(\d{4}\s+\S+)\s+(.+)$/.exec(t)
  return m ? [m[1], m[2]] : ['', t]
}
const factIcon = (t: string): ReactNode => {
  const s = t.toLowerCase()
  const p = { size: 22, ...I }
  if (/\bmi\b|mile/.test(s)) return <Gauge {...p} />
  if (/wd|awd|drive/.test(s)) return <Settings2 {...p} />
  if (/v\d|cyl|turbo|engine|hybrid|electric/.test(s)) return <Cpu {...p} />
  if (/new|used|certified/.test(s)) return <Car {...p} />
  return <Users {...p} />
}

export default function VerifiedLayout({ view, theme, title, fallbackDealer, onClose, onAction, onTrack, solidCta, rep, assessment }: LayoutProps) {
  const { rootRef, scrollTo, byKey, Btn, priceShown, tel, contact, eqv, idFacts, notes, openReport, report, share, track } = useLayoutShell('03-verified', view, { onAction, onTrack, solidCta, theme, fallbackDealer, rep, assessment })
  const [docsOpen, setDocsOpen] = useState(false)
  const [active, setActive] = useState('overview')
  const cmpRef = useRef<HTMLDivElement>(null)
  const hero = view.hero, ac = view.actionCenter, v = view.verification, mi = view.marketIntelligence, mc = view.marketComparison
  const eq = view.equipment, sv = view.similarVehicles, av = view.availability, dc = ac?.dealerCard ?? null
  const dealer = contact.dealer || fallbackDealer
  const idn = hero?.identity
  const [yearMake, model] = idn ? splitTitle(idn.title) : ['', '']
  const facts = idFacts.filter((f) => f.key !== 'stock').map((f) => f.value).slice(0, 5)
  const checks = checkRows(view)
  const series = mc && mc.mode === 'trend' && mc.listingSeries.length >= 2 ? mc.listingSeries : null
  const anchor = ac?.price.mode === 'breakdown' ? ac.price.lines.find((l) => l.role === 'anchor') ?? null : null
  const hi = series ? Math.max(...series.map((p) => p.value)) : null
  const lo = series ? Math.min(...series.map((p) => p.value)) : null
  const insights: { key: string; icon: ReactNode; name: string; sub: string; badge: string | null }[] = []
  const pp = mi?.pricePosition
  if (mi && !mi.unavailable) {
    if (pp && mi.vsMarket) insights.push({ key: 'pricing', icon: <Tag size={22} {...I} />, name: 'Pricing', sub: `${mi.vsMarket.display} ${mi.vsMarket.caption}`, badge: pp.label })
    if (mi.sample?.count != null) insights.push({ key: 'sample', icon: <ChartNoAxesColumnIncreasing size={22} {...I} />, name: mi.sample.label, sub: `${mi.sample.count} ${mi.sample.caption}`, badge: null })
    if (mi.daysListed && mi.daysListed.value != null) insights.push({ key: 'days', icon: <Clock size={22} {...I} />, name: 'Days on Market', sub: mi.daysListed.caption, badge: `${mi.daysListed.value} Days` })
    if (mi.estimatedMarketValue) insights.push({ key: 'value', icon: <ChartLine size={22} {...I} />, name: 'Market Value', sub: mi.estimatedMarketValue.caption || mi.estimatedMarketValue.display, badge: mi.estimatedMarketValue.display })
  }
  const feats = eqv.highlights.slice(0, 8).map((f) => f.label)
  const docItems = documentItems(view).filter((l) => l.availability !== 'Not yet available')
  const docCount = docItems.length
  const showCmp = !!sv && sv.items.length > 0
  const tabs: { id: string; label: string; icon: ReactNode }[] = [{ id: 'overview', label: 'Report Overview', icon: <ClipboardCheck size={20} {...I} /> }]
  if (checks.length) tabs.push({ id: 'verification', label: 'Verification', icon: <ShieldCheck size={20} {...I} /> })
  if (series) tabs.push({ id: 'priceHistory', label: 'History & Ownership', icon: <History size={20} {...I} /> })
  if (feats.length) tabs.push({ id: 'features', label: 'Features', icon: <Star size={20} {...I} /> })
  if (insights.length) tabs.push({ id: 'marketInsights', label: 'Market Insights', icon: <ChartLine size={20} {...I} /> })
  if (showCmp) tabs.push({ id: 'similarVehicles', label: 'Comparable Vehicles', icon: <Car size={20} {...I} /> })
  const hFacts = historyFacts(view)
  const histCard = !series && hFacts.length > 0
  const noteCard = !insights.length && !!notes.market
  const r1 = [checks.length ? { fr: 323 } : null, series || histCard ? { fr: 387 } : null, insights.length || noteCard ? { fr: 311 } : null].filter((x): x is { fr: number } => !!x)
  const r2 = [feats.length ? { fr: 734 } : null, view.specs?.rows.length ? { fr: 301 } : null].filter((x): x is { fr: number } => !!x)

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const on = () => {
      let cur = 'overview'
      for (const el of root.querySelectorAll<HTMLElement>('[data-mpo-sec]')) {
        if (el.getBoundingClientRect().top - root.getBoundingClientRect().top <= 140) cur = el.getAttribute('data-mpo-sec') || cur
      }
      setActive(cur)
    }
    root.addEventListener('scroll', on, { passive: true })
    return () => root.removeEventListener('scroll', on)
  }, [rootRef])

  const gaugeFrac = v && v.totalChecks > 0 ? Math.max(0, Math.min(1, v.verifiedChecks / v.totalChecks)) : 0
  const R = 46, C = 2 * Math.PI * R

  return (
    <div role="dialog" aria-modal="true" aria-label={`${title}, Verified Vehicle Report`} data-marketpass-page="ready" data-mp-layout="03-verified" data-theme={theme} className="mpo mpv" ref={rootRef}>
      <header className="mpo-top mpv-top" data-mp-region="header">
        <div className="mpo-brand">
          <span className="mpo-af"><Slashes /><b>AutoLabels</b></span>
          <span className="mpo-sep" aria-hidden="true" />
          <span className="mpv-ttl"><b className="mpo-mp" tabIndex={-1} data-dialog-focus="" data-mpo-title>{title}</b><small>Verified Vehicle Report &amp; Market Intelligence</small></span>
        </div>
        <div className="mpo-topr">
          {view.header?.dealerLogoUrl && <img src={view.header.dealerLogoUrl} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}
          <span data-mp-dealer>{dealer}</span>
          {tel && <a href={`tel:${tel}`}><Phone size={15} {...I} />{dc?.phone ?? view.footer?.dealerPhone}</a>}
          <button type="button" className="mpo-x" aria-label="Close MarketPASS" onClick={onClose}><X size={16} {...I} /></button>
        </div>
      </header>
      <div className="mpo-wrap mpv-wrap">
        <div className="mpv-crumbs">
          <button type="button" aria-label="Back" onClick={onClose}><ArrowLeft size={16} {...I} />Back to Results</button>
          <span>{title} Vehicle Report</span>
        </div>
        {av && !av.purchasable && (
          <div role="status" data-mp-availability={av.disposition} className="mpo-avail"><b>{av.label}</b><p>{av.message}</p>{av.asOfDisplay && <p>As of {av.asOfDisplay}</p>}</div>
        )}
        <div className="mpv-grid">
          <main className="mpv-main">
            <div className="mpv-top2" data-mp-section="hero">
              {hero && (
                <div className="mpv-gal">
                  <Gallery g={hero.gallery} title={hero.identity.title} horizontal fill />
                  {hero.verifiedCard?.allVerified && hero.verifiedCard.badge && <span className="mpv-chip" data-mp-verified="all"><Dot ok />{title} {hero.verifiedCard.badge}</span>}
                </div>
              )}
              {idn && (
                <div className="mpv-id">
                  <div className="mpv-idt" data-mp-region="identity">
                    {yearMake && <p className="mpv-ym">{yearMake}</p>}
                    <h1>{model}</h1>
                    {idn.vin && <p className="mpv-vin"><CopyVin vin={idn.vin} />{stockOf(view) && <span data-mp-stock>  |  Stock: {stockOf(view)}</span>}</p>}
                  </div>
                  {facts.length > 0 && <ul className="mpv-facts" data-mp-region="spec-strip" style={{ gridTemplateColumns: `repeat(${facts.length}, minmax(0, 1fr))` }}>{facts.map((f) => <li key={f}>{factIcon(f)}<span>{f}</span></li>)}</ul>}
                  {v && v.totalChecks > 0 && (
                    <div className={`mpv-gauge${v.allVerified ? ' ok' : ''}`} data-mp-section={assessment ? 'assessment' : 'verificationGauge'} data-mp-region="assessment">
                      <svg viewBox="0 0 110 110" role="img" aria-label={`${v.verifiedChecks} of ${v.totalChecks} checks verified`}>
                        <circle cx="55" cy="55" r={R} fill="none" stroke="var(--line2)" strokeWidth="9" />
                        <circle cx="55" cy="55" r={R} fill="none" stroke="var(--ok)" strokeWidth="9" strokeLinecap="round" strokeDasharray={`${gaugeFrac * C} ${C}`} transform="rotate(-90 55 55)" />
                      </svg>
                      <div className="num"><b>{v.verifiedChecks}</b><small>of {v.totalChecks}</small></div>
                      <div className="tx">
                        <h2>{assessment ? 'MarketPASS Assessment' : 'Verification Checks'}</h2>
                        {assessment ? (
                          <>
                            <span className="pills">{[assessment.priceFairness, assessment.vehicleConfidence].map((ind) => <span key={ind.name} className="pill" data-marketpass-indicator={ind.name} data-state={ind.state}>{ind.label}</span>)}</span>
                            <p>{firstSentence(assessment.vehicleConfidence.explanation)}</p>
                            <button type="button" className="mpo-link" data-mp-detail="assessment" onClick={() => openReport('assessment')}>Why, evidence and gaps<ChevronRight size={16} {...I} /></button>
                          </>
                        ) : (
                          <>
                            <span className="pill">{v.verifiedChecks} of {v.totalChecks} checks verified</span>
                            <p>{v.summaryLine}</p>
                          </>
                        )}
                      </div>
                      <ShieldCheck className="wm" size={72} strokeWidth={1.2} aria-hidden="true" />
                    </div>
                  )}
                  {!(v && v.totalChecks > 0) && assessment && <AssessmentCard mp={assessment} region="assessment" compact onDetails={() => openReport('assessment')} className="mpv-ass" />}
                </div>
              )}
            </div>

            <nav className="mpv-tabs" aria-label="Sections" data-mp-region="tabs">
              {tabs.map((x) => <button type="button" key={x.id} className="mpv-tab" aria-current={active === x.id} onClick={() => { setActive(x.id); scrollTo(x.id === 'overview' ? '' : x.id) }}>{x.icon}{x.label}</button>)}
            </nav>

            {r1.length > 0 && (
              <div className="mpv-r1" style={{ gridTemplateColumns: cols(r1, 1049) }}>
                {checks.length > 0 && (
                  <Card id="verification" region="verification" label="Vehicle Verification Report">
                    <span data-mpo-sec="verification" />
                    <CT icon={<ShieldCheck {...I} />}>Vehicle Verification Report</CT>
                    <p className="mpo-sub mpv-subl">{v ? <span>{v.verifiedChecks} of {v.totalChecks} checks verified</span> : <span />}<button type="button" className="mpo-link" data-mp-detail="verification" onClick={() => openReport('verification')}>{checks.length > 5 ? `All ${checks.length} checks` : 'Sources'}<ChevronRight size={16} {...I} /></button></p>
                    <ul className="mpv-rows">
                      {checks.slice(0, 5).map((c) => (
                        <li key={c.key} data-mp-check={c.key} data-mp-tone={c.tone} data-mp-fact={factOf(view, CHECK_FACT[c.key])?.key}><button type="button" className="mpv-rowb" data-mp-detail="verification" onClick={() => openReport('verification')}><Dot ok={factOf(view, CHECK_FACT[c.key]) ? !!factOf(view, CHECK_FACT[c.key])?.verified : c.tone === 'ok'} /><div><b>{c.name}</b><span>{c.statusLabel}{c.finding ? ` · ${c.finding}` : ''}</span><CheckSource c={{ sourceLabel: c.source, checkedDisplay: c.checked }} /></div><ChevronRight size={20} {...I} /></button></li>
                      ))}
                    </ul>
                  </Card>
                )}
                {series && mc && (
                  <Card id="priceHistory" region="price-history" label="Price History">
                    <span data-mpo-sec="priceHistory" />
                    <CT icon={<ChartLine {...I} />}>Price History</CT>
                    {mc.periodLabel && <p className="mpo-sub">{mc.periodLabel}</p>}
                    <StepChart c={mc} generatedAt={view.generatedAt} points />
                    <dl className="mpv-stats">
                      {anchor && <div><dt>MSRP</dt><dd>{anchor.display}</dd></div>}
                      {hi != null && <div><dt>Highest</dt><dd>{usd(hi)}</dd></div>}
                      {lo != null && <div><dt>Lowest</dt><dd>{usd(lo)}</dd></div>}
                      {mc.diffText && <div className={mc.diffTone === 'positive' ? 'pos' : ''}><dt>Change</dt><dd>{mc.diffText}</dd></div>}
                    </dl>
                  </Card>
                )}
                {histCard && (
                  <Card id="historySummary" region="price-history" label="History and Ownership">
                    <CT icon={<History {...I} />}>History &amp; Ownership</CT>
                    <ul className="mpv-rows">
                      {hFacts.map((f) => <li key={f.key} data-mp-fact={f.key}><Dot ok={f.verified} /><div><b>{f.label}</b><span>{f.sub}</span></div></li>)}
                    </ul>
                    <button type="button" className="mpo-link" data-mp-detail="history" onClick={() => openReport('history')}>Full history<ChevronRight size={18} {...I} /></button>
                  </Card>
                )}
                {noteCard && (
                  <Card id="marketNote" region="market-insights" label="Market Insights">
                    <CT icon={<ChartNoAxesColumnIncreasing {...I} />}>Market Insights</CT>
                    <p className="mpr-note" data-mp-market-note>{notes.market}</p>
                  </Card>
                )}
                {insights.length > 0 && (
                  <Card id="marketInsights" region="market-insights" label="Market Insights">
                    <span data-mpo-sec="marketInsights" />
                    <CT icon={<ChartNoAxesColumnIncreasing {...I} />}>Market Insights</CT>
                    <p className="mpo-sub">How this vehicle compares in today&apos;s market.</p>
                    <ul className="mpv-ins">
                      {insights.map((r) => (
                        <li key={r.key}><span className="ic">{r.icon}</span><div><b>{r.name}</b><span>{r.sub}</span></div>{r.badge && <em>{r.badge}</em>}</li>
                      ))}
                    </ul>
                  </Card>
                )}
              </div>
            )}

            {r2.length > 0 && (
              <div className="mpv-r2" style={{ gridTemplateColumns: r2.length === 2 ? '734fr 301fr' : cols(r2, 1049) }}>
                {feats.length > 0 && eq && (
                  <Card id="features" region="features" label="Feature Highlights">
                    <span data-mpo-sec="features" />
                    <CT icon={<Star {...I} />}>Feature Highlights</CT>
                    <p className="mpo-sub mpv-subl"><span>{eq.card.sub || `${eqv.count} features and equipment on this vehicle.`}</span>{eqv.count > feats.length && <button type="button" className="mpo-link" data-mp-detail="equipment" onClick={() => openReport('equipment')}>{`View all ${eqv.count} features & equipment`}<ChevronRight size={16} {...I} /></button>}</p>
                    <div className="mpv-feat">{feats.map((f) => <div className="mpo-fi" key={f}>{featIcon(f)}<span>{f}</span></div>)}</div>
                  </Card>
                )}
                {view.specs && view.specs.rows.length > 0 && (
                  <Card id="vehicleDetails" region="specs" label="Vehicle Details">
                    <div className="mpv-cth"><CT icon={<Car {...I} />}>Vehicle Details</CT>{view.specs.rows.length > 4 && <button type="button" className="mpo-link" data-mp-detail="specs" aria-label="All specifications" onClick={() => openReport('specs')}>View all<ChevronRight size={16} {...I} /></button>}</div>
                    <dl className="mpv-det">{view.specs.rows.slice(0, 4).map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
                  </Card>
                )}
              </div>
            )}

            {showCmp && sv && (
              <Card id="similarVehicles" region="comparables" label="Comparable Vehicles" className="mpv-cmp">
                <span data-mpo-sec="similarVehicles" />
                <CT icon={<Car {...I} />}>Comparable Vehicles</CT>
                <p className="mpo-sub">Similar vehicles in our inventory ({sv.items.length} of {sv.count}).</p>
                <div className="mpv-cmpwrap">
                  <button type="button" className="mpo-circ" aria-label="Previous vehicles" onClick={() => cmpRef.current?.scrollBy({ left: -330, behavior: scrollMotion() })}><ChevronLeft size={16} {...I} /></button>
                  <div className="mpv-cmprow" ref={cmpRef}>
                    {sv.items.map((c) => (
                      <article className="mpv-cv" key={c.ref} data-mp-similar onClick={() => track('marketpass_comparable', { ref: c.ref })}>
                        <div className={`im${c.image ? ' mp-fill' : ''}`} style={fillBg(c.image)}>{c.image && <img src={c.image} alt={c.title} loading="lazy" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}</div>
                        <div className="tx">
                          <small><OfferLink href={c.href}>{c.title}</OfferLink></small>
                          <b>{c.trim ?? ''}</b>
                          <span>{c.detailLine}</span>
                          <p>{c.price?.display}</p>
                          <em>{c.priceDeltaLabel} {c.matchLabel}</em>
                        </div>
                      </article>
                    ))}
                  </div>
                  <button type="button" className="mpo-circ" aria-label="Next vehicles" onClick={() => cmpRef.current?.scrollBy({ left: 330, behavior: scrollMotion() })}><ChevronRight size={16} {...I} /></button>
                </div>
              </Card>
            )}
          </main>

          {ac && (
            <aside className="mpv-rail" id="mp-action-center" data-mp-section="actionCenter" data-mp-region="action-rail" aria-label={ac.heading}>
              <div className="mpv-rh"><Slashes w={30} /><div><b>{title}</b><small>{ac.heading}</small></div></div>
              {priceShown && <div className="mpv-price"><PriceBody ac={ac} mi={mi} top="rail" /></div>}
              {priceShown && <PriceProof pp={view.priceProof} taxNote={ac.taxNote} />}
              {!priceShown && notes.price && <p className="mpo-note" data-mp-price-note>{notes.price}</p>}
              {ac.payment.state === 'available' && ac.payment.monthly && <div className="mpo-pay" data-mp-payment="available"><b>{ac.payment.monthly.display}</b> /mo est.{ac.payment.assumptions && <p className="mpo-note">{ac.payment.assumptions}</p>}{ac.payment.disclaimer && <p className="mpo-note">{ac.payment.disclaimer}</p>}</div>}
              {ac.payment.state === 'unavailable' && ac.payment.unavailableMessage && <p className="mpo-note" data-mp-payment="unavailable">{ac.payment.unavailableMessage}</p>}
              {ac.taxNote && priceShown && <p className="mpo-note">{ac.taxNote}</p>}
              <div className="mpv-btns">
                <Btn k="test_drive" cls="p" icon={<Calendar size={20} {...I} />} trail={<ArrowRight size={20} {...I} />} />
                {tel && <a className="mpo-btn f mpv-contact" data-mp-action="call_dealer" href={`tel:${tel}`}><Phone size={20} {...I} />Contact Dealer</a>}
                <div className="trio">
                  <Btn k="value_trade" cls="f" icon={<ArrowLeftRight size={22} {...I} />} />
                  <Btn k="ask_question" cls="f" icon={<MessageCircle size={22} {...I} />} />
                  {byKey('build_payment') ? <Btn k="build_payment" cls="f" icon={<FileText size={22} {...I} />} /> : <Btn k="reserve" cls="f" icon={<Hold size={22} />} />}
                </div>
                {byKey('build_payment') && <Btn k="reserve" cls="f" icon={<CircleCheck size={20} {...I} />} />}
              </div>
              {docCount > 0 && (
                <div className="mpv-list">
                  <button type="button" aria-expanded={docsOpen} onClick={() => setDocsOpen((x) => !x)}><FileText size={22} {...I} />Documents ({docCount})<ChevronDown size={20} {...I} /></button>
                  {docsOpen && (
                    <ul>
                      {docItems.map((l) => <li key={l.key}><a data-mp-action={l.key === 'window-sticker' ? 'documents' : undefined} data-mp-doc={l.key} href={l.url} target="_blank" rel="noopener noreferrer" onClick={() => track('marketpass_document', { doc: l.key })}>{l.title}</a></li>)}
                      <li><button type="button" className="mpo-link" data-mp-detail="documents" onClick={() => openReport('documents')}>About these documents</button></li>
                    </ul>
                  )}
                  {view.header?.actions.includes('share') && <button type="button" data-mp-action="share" onClick={share}><Share2 size={22} {...I} />Share This Vehicle<ChevronRight size={20} {...I} /></button>}
                  <button type="button" data-mp-detail="report" onClick={() => openReport(assessment ? 'assessment' : 'verification')}><ShieldCheck size={22} {...I} />Full Vehicle Report<ChevronRight size={20} {...I} /></button>
                </div>
              )}
              {docCount === 0 && (
                <div className="mpv-list">
                  {view.header?.actions.includes('share') && <button type="button" data-mp-action="share" onClick={share}><Share2 size={22} {...I} />Share This Vehicle<ChevronRight size={20} {...I} /></button>}
                  <button type="button" data-mp-detail="report" onClick={() => openReport(assessment ? 'assessment' : 'verification')}><ShieldCheck size={22} {...I} />Full Vehicle Report<ChevronRight size={20} {...I} /></button>
                </div>
              )}
              {!dc && <ContactCard c={contact} className="mpv-contactcard" />}
              {dc && (
                <div className="mpv-store">
                  <div>
                    <b>{dc.name}</b>
                    {dc.address && <p><MapPin size={17} {...I} />{dc.address}</p>}
                    {dc.phone && <p><Phone size={17} {...I} /><a href={`tel:${tel}`}>{dc.phone}</a></p>}
                  </div>
                  {view.whyBuy?.storefrontImageUrl && <img src={view.whyBuy.storefrontImageUrl} alt="" loading="lazy" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}
                  {dc.availabilityNote && <p className="hrs">{dc.availabilityNote}</p>}
                  {contact.rep && <p className="hrs" data-mp-rep>Shared by {contact.rep.name}{contact.rep.title ? `, ${contact.rep.title}` : ''}</p>}
                </div>
              )}
            </aside>
          )}
        </div>
        {(view.footer || ac) && (
          <footer className="mpo-footer" data-mp-section="footer">
            {ac && <span className="privacy">{ac.privacyNote}</span>}
            {view.footer?.helpLine && (tel ? <a href={`tel:${tel}`} style={{ color: 'var(--orange-text)', fontWeight: 700, textDecoration: 'none' }}>{view.footer.helpLine}</a> : <span>{view.footer.helpLine}</span>)}
            {view.footer?.offeredBy && <span>{view.footer.offeredBy}</span>}
            {view.footer && view.footer.links.length > 0 && <nav aria-label="Legal">{view.footer.links.map((l) => <a key={l.path} href={l.path}>{l.label}</a>)}</nav>}
          </footer>
        )}
      </div>
      {report}
    </div>
  )
}
