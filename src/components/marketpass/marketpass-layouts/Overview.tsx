import React, { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowRight, Calendar, Car, ChevronLeft, ChevronRight, CircleCheck, FileText, Flag, House, Info, Layers, MessageCircle,
  Phone, Share2, ShieldCheck, Star, Tag, TrendingUp, Users, X, ArrowLeftRight, ChartNoAxesColumnIncreasing, Fuel,
} from 'lucide-react'
import type { PvAction } from '@/lib/marketPass/pageViewTypes'
import { scrollMotion } from '../motion'
import {
  Card, CT, CHECK_FACT, CopyVin, Dot, factOf, rangeOf, stockOf, Gallery, HIGHLIGHT_ICON, Hold, I, Masthead, Pill, PriceBody, PriceProof, Slashes, StepChart, cols, featIcon, useLayoutShell,
  type LayoutProps,
} from './shared'
import { ContactCard, firstSentence } from './report'
import { OfferLink } from '../OfferLink'
import './overview.css'

/* THE "01 OVERVIEW" MARKETPASS LAYOUT (desktop and tablet).
 *
 * Draws the same auto(LABELS) page contract as the existing page, in the
 * supplied Overview composition. Every value is a contract string rendered as
 * given. No price, count, percentage or status is derived here: the only
 * arithmetic is chart scale and a marker position the contract already sized.
 * A section whose contract field is null is not drawn. Green marks a check the
 * contract calls verified; savings are orange. Market Desirability and Data
 * Confidence are dealer-only and are not in the public contract, so they
 * cannot be drawn here. A control exists only where onAction or a contract
 * document URL can answer it. */

export function OverviewLayout({ view, theme, title, byline, fallbackDealer, onClose, onAction, onTrack, solidCta, rep, assessment }: LayoutProps) {
  const { rootRef, scrollTo, byKey, Btn, priceShown, tel, contact, eqv, heroTiles, notes, openReport, report, share, track } = useLayoutShell('01-overview', view, { onAction, onTrack, solidCta, theme, fallbackDealer, rep, assessment })
  const [specsOpen, setSpecsOpen] = useState(false)
  const [active, setActive] = useState('overview')
  const cmpRef = useRef<HTMLDivElement>(null)

  const hero = view.hero, ac = view.actionCenter, v = view.verification, mi = view.marketIntelligence, mc = view.marketComparison
  const hist = view.history, eq = view.equipment, sv = view.similarVehicles, docs = view.documents, av = view.availability
  const dealer = contact.dealer || fallbackDealer

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const on = () => {
      let cur = 'overview'
      for (const el of root.querySelectorAll<HTMLElement>('[data-mpo-tab]')) {
        if (el.getBoundingClientRect().top - root.getBoundingClientRect().top <= 140) cur = el.getAttribute('data-mpo-tab') || cur
      }
      setActive(cur)
    }
    root.addEventListener('scroll', on, { passive: true })
    return () => root.removeEventListener('scroll', on)
  }, [rootRef])

  const hasDocs = !!docs?.windowSticker || (docs?.links.length ?? 0) > 0

  const tabs: { id: string; label: string }[] = [{ id: 'overview', label: 'Overview' }]
  if ((mi || mc) && (mi || (mc && mc.mode !== 'unavailable'))) tabs.push({ id: 'pricing', label: 'Pricing & Market Analysis' })
  if (hist || v) tabs.push({ id: 'history', label: 'Vehicle History' })
  if (eq && eq.items.length) tabs.push({ id: 'features', label: 'Features & Equipment' })
  if (sv && sv.items.length) tabs.push({ id: 'similar', label: 'Similar Vehicles' })

  const idn = hero?.identity
  const tiles = heroTiles.slice(0, 4)
  const positive = mi?.vsMarket?.tone === 'positive'

  const row1: { key: string; fr: number; node: ReactNode }[] = []
  row1.push({ key: 'summary', fr: 329, node: (
    <Card id="vehicleSummary" region="vehicle-summary" label="Vehicle Summary">
      <CT icon={<Car {...I} />}>Vehicle Summary</CT>
      <dl className="mpo-kv">
        {idn && <div><dt>Condition</dt><dd><span className="mpo-pill or">{idn.conditionLabel}</span></dd></div>}
        {idn?.mileageDisplay && <div><dt>Mileage</dt><dd>{idn.mileageDisplay}</dd></div>}
        {stockOf(view) && <div data-mp-stock><dt>Stock #</dt><dd>{stockOf(view)}</dd></div>}
        {idn?.vin && <div><dt>VIN</dt><dd style={{ fontSize: 11.5 }}>{idn.vin}</dd></div>}
        {view.header?.dealerAddress && <div><dt>Location</dt><dd style={{ maxWidth: '65%' }}>{view.header.dealerAddress}</dd></div>}
      </dl>
    </Card>
  ) })
  if (mi) {
    const pp = mi.pricePosition
    row1.push({ key: 'fair', fr: 347, node: (
      <Card id="fairPrice" region="fair-price" label="Fair Price Analysis">
        <CT icon={<Tag {...I} />} extra={assessment ? <span className="mpo-mprate" data-marketpass-indicator={assessment.priceFairness.name} data-state={assessment.priceFairness.state}>{assessment.priceFairness.label}</span> : undefined}>Fair Price Analysis</CT>
        {mi.unavailable || !pp ? <p className="mpo-none">{assessment ? firstSentence(assessment.priceFairness.explanation) : mi.unavailableMessage ?? 'Market comparison is not available.'}</p> : (
          <>
            <div className="mpo-fair">
              <div>
                {ac && ac.price.mode !== 'last_advertised' && ac.price.total && <p className="mpo-big" style={{ margin: 0 }}>{ac.price.total.display}</p>}
                {ac && ac.price.mode !== 'last_advertised' && ac.price.total && <small>{ac.price.heading}</small>}
              </div>
              {mi.vsMarket && (
                <div className="mpo-below" data-mp-diff={mi.vsMarket.tone}>
                  <b>{mi.vsMarket.display}</b><span>{mi.vsMarket.caption}</span>
                  {mc?.diffPercent != null && <span>({mc.diffPercent}%)</span>}
                </div>
              )}
            </div>
            <div className="mpo-bar" data-mp-position><span className="mpo-mark" role="img" aria-label={pp.label} style={{ left: `${Math.max(0, Math.min(1, pp.fraction)) * 100}%` }} /></div>
            <div className="mpo-ends">
              <div data-mp-range-low={rangeOf(view) ? '' : undefined}>{rangeOf(view) ? <b>{rangeOf(view)?.low.display}</b> : null}{pp.lowLabel}</div>
              <div className="mpo-here">{mi.estimatedMarketValue ? <><b>{mi.estimatedMarketValue.display}</b></> : null}{pp.label}</div>
              <div data-mp-range-high={rangeOf(view) ? '' : undefined}>{rangeOf(view) ? <b>{rangeOf(view)?.high.display}</b> : null}{pp.highLabel}</div>
            </div>
            {mi.sample?.count != null && <p className="mpo-foot">{mi.sample.label}: {mi.sample.count} {mi.sample.caption}</p>}
          </>
        )}
      </Card>
    ) })
  }
  if (mc && mc.mode === 'trend' && mc.listingSeries.length >= 2) {
    row1.push({ key: 'history', fr: 360, node: (
      <Card id="priceHistory" region="price-history" label="Price History">
        <CT icon={<TrendingUp {...I} />}>Price History</CT>
        {mc.periodLabel && <p className="mpo-sub">{mc.periodLabel}</p>}
        <StepChart c={mc} generatedAt={view.generatedAt} />
      </Card>
    ) })
  }
  if (rangeOf(view) || (mc && mc.mode !== 'unavailable')) {
    row1.push({ key: 'market', fr: 329, node: (
      <Card id="marketComparison" region="market-comparison" label="Market Comparison">
        <CT icon={<ChartNoAxesColumnIncreasing {...I} />}>Market Comparison</CT>
        {mi?.sample?.count != null ? <p className="mpo-sub">{mi.sample.count} listings analyzed · {mi.sample.caption}</p> : mc?.sampleLine && <p className="mpo-sub">{mc.sampleLine}</p>}
        <dl className="mpo-kv">
          {rangeOf(view) && <div style={{ minHeight: 32 }} data-mp-range><dt>Lowest Price</dt><dd>{rangeOf(view)?.low.display}</dd></div>}
          {rangeOf(view)?.average && <div style={{ minHeight: 32 }} data-mp-range-avg><dt>Estimated Market Value</dt><dd>{rangeOf(view)?.average?.display}</dd></div>}
          {rangeOf(view) && <div style={{ minHeight: 32 }}><dt>Highest Price</dt><dd>{rangeOf(view)?.high.display}</dd></div>}
          {mc?.thisVehicle && !rangeOf(view) && <div style={{ minHeight: 32 }}><dt>This vehicle</dt><dd>{mc.thisVehicle.display}</dd></div>}
          {mc?.marketValue && !rangeOf(view)?.average && <div style={{ minHeight: 32 }}><dt>{mc.marketValueLabel ?? 'Market value'}</dt><dd>{mc.marketValue.display}</dd></div>}
          {mc?.diffText && <div style={{ minHeight: 32 }}><dt style={{ color: positive ? 'var(--orange-text)' : undefined }}>{mc.diffText}</dt></div>}
        </dl>
        {mc?.mode === 'static' && mc.staticPositionNote && <p className="mpo-foot">{mc.staticPositionNote}</p>}
        {(mi?.retrievedLabel || mc?.retrievedLine) && <p className="mpo-foot">{mi?.retrievedLabel || mc?.retrievedLine}</p>}
        {mc?.limitation && <p className="mpo-foot">{mc.limitation}</p>}
      </Card>
    ) })
  } else if (mc && mc.mode === 'unavailable' && mc.unavailableMessage) {
    row1.push({ key: 'market', fr: 329, node: <Card id="marketComparison" region="market-comparison" label="Market Comparison"><CT icon={<ChartNoAxesColumnIncreasing {...I} />}>Market Comparison</CT><p className="mpo-none">{mc.unavailableMessage}</p></Card> })
  }

  const checks = v?.checks ?? []
  const attn = (k: string) => hero?.verifiedCard?.attention.find((a) => a.key === k)?.line ?? null
  const chk = (k: string) => checks.find((c) => c.key === k)
  const histKeys = ['title', 'history', 'recall'].map(chk).filter((c): c is NonNullable<ReturnType<typeof chk>> => !!c)
  const reportLink = docs?.links.find((l) => l.availability !== 'Not yet available' && /carfax|autocheck|history/i.test(`${l.key} ${l.title}`)) ?? null
  const row2: { key: string; fr: number; node: ReactNode }[] = []
  if (histKeys.length || hist) {
    row2.push({ key: 'hr', fr: 365, node: (
      <Card id="historyReports" region="history" label="Vehicle History & Reports">
        <CT icon={<ShieldCheck {...I} />}>Vehicle History &amp; Reports</CT>
        {histKeys.length > 0
          ? <ul className="mpo-rows">{histKeys.map((c) => (
              <li key={c.key} data-mp-fact={factOf(view, CHECK_FACT[c.key])?.key}><Dot ok={factOf(view, CHECK_FACT[c.key]) ? !!factOf(view, CHECK_FACT[c.key])?.verified : c.status === 'verified'} /><div className="txt"><b>{c.name}</b>{(factOf(view, CHECK_FACT[c.key])?.sub || attn(c.key)) && <span>{factOf(view, CHECK_FACT[c.key])?.sub || attn(c.key)}</span>}</div><Pill ok={c.status === 'verified'}>{c.statusLabel}</Pill></li>
            ))}</ul>
          : hist && <ul className="mpo-rows">{hist.timeline.slice(0, 3).map((t, k) => <li key={k}><Dot ok={false} /><div className="txt"><b>{t.title}</b><span>{t.detail}</span></div><Pill ok={false}>{t.when}</Pill></li>)}</ul>}
        {reportLink && <a className="mpo-link mpo-all" href={reportLink.url} target="_blank" rel="noopener noreferrer">{reportLink.title}<ArrowRight size={16} {...I} /></a>}
      </Card>
    ) })
  }
  const svc = hist?.timeline.find((t) => /service|maintenance|usage/i.test(t.title))
  const odo = chk('odometer')
  if (hist || odo) {
    row2.push({ key: 'own', fr: 321, node: (
      <Card id="ownership" region="ownership" label="Ownership & Usage">
        <CT icon={<Users {...I} />}>Ownership &amp; Usage</CT>
        <ul className="mpo-rows">
          {hist && hist.ownerCount != null && <li data-mp-fact={factOf(view, 'owners')?.key}><Dot ok={factOf(view, 'owners') ? !!factOf(view, 'owners')?.verified : chk('ownership')?.status === 'verified'} /><div className="txt"><b>Ownership History</b><span>{factOf(view, 'owners')?.sub || hist.card.sub}</span></div><Pill ok={false}>{hist.ownerCount} {hist.ownerCount === 1 ? 'Owner' : 'Owners'}</Pill></li>}
          {odo && <li><Dot ok={odo.status === 'verified'} /><div className="txt"><b>{odo.name}</b>{attn('odometer') && <span>{attn('odometer')}</span>}</div><Pill ok={odo.status === 'verified'}>{odo.statusLabel}</Pill></li>}
          {svc && <li><Dot ok={false} /><div className="txt"><b>{svc.title}</b><span>{svc.detail}</span></div><Pill ok={false}>{svc.when}</Pill></li>}
        </ul>
      </Card>
    ) })
  }
  if (eq && eqv.highlights.length) {
    const list = eqv.highlights.slice(0, 6)
    row2.push({ key: 'feat', fr: 404, node: (
      <Card id="features" region="equipment" label="Features & Equipment Highlights">
        <CT icon={<Star {...I} />}>Features &amp; Equipment Highlights</CT>
        <div className="mpo-feat">{list.map((f) => <div className="mpo-fi" key={f.label}>{featIcon(f.label)}<span>{f.label}</span></div>)}</div>
        {eqv.count > list.length && <button type="button" className="mpo-link mpo-all" data-mp-detail="equipment" onClick={() => openReport('equipment')}>{`View All ${eqv.count} Features & Equipment`}<ArrowRight size={16} {...I} /></button>}
      </Card>
    ) })
  }
  if ((v && checks.length) || assessment) {
    const vc = assessment?.vehicleConfidence
    row2.push({ key: 'conf', fr: 285, node: (
      <Card id="confidence" region="confidence" label="Confidence & Data Quality">
        <CT icon={<Layers {...I} />}>Confidence &amp; Data Quality</CT>
        {vc ? (
          <div className="mpo-conf mpo-conf-mp" data-marketpass-indicator={vc.name} data-state={vc.state}>
            {vc.state === 'assessed' && v?.allVerified ? <CircleCheck color="var(--ok)" {...I} /> : <Info color="var(--meta)" {...I} />}
            <div><b>{vc.label}</b><span>{firstSentence(vc.explanation)}</span></div>
          </div>
        ) : v && (
          <div className="mpo-conf">
            {v.allVerified ? <CircleCheck color="var(--ok)" {...I} /> : <Info color="var(--meta)" {...I} />}
            <b>{v.summaryLine}</b>
          </div>
        )}
        {checks.length > 0 && <ul className="mpo-checks">{checks.slice(0, vc ? 3 : 4).map((c) => <li key={c.key}><Dot ok={c.status === 'verified'} />{c.name}</li>)}</ul>}
        <button type="button" className="mpo-link" data-mp-detail={vc ? 'assessment' : 'verification'} onClick={() => openReport(vc ? 'assessment' : 'verification')}>{vc ? 'Evidence, gaps and all checks' : `View all ${checks.length} checks with sources`}<ArrowRight size={16} {...I} /></button>
      </Card>
    ) })
  }

  if (!row1.length && notes.market) row1.push({ key: 'market', fr: 329, node: <Card id="marketIntelligence" label="Market"><CT icon={<ChartNoAxesColumnIncreasing {...I} />}>Market</CT><p className="mpo-none" data-mp-market-note>{notes.market}</p></Card> })

  const nextBtns = ['reserve', 'value_trade', 'ask_question'].map((k) => byKey(k as PvAction['key'])).filter(Boolean)
  const showNext = !!byKey('test_drive') || nextBtns.length > 0
  const showCmp = !!sv && sv.items.length > 0

  return (
    <div role="dialog" aria-modal="true" aria-label={`${title}, ${byline}`} data-marketpass-page="ready" data-mp-layout="01-overview" data-theme={theme} className="mpo" ref={rootRef}>
      <Masthead title={title} dealer={dealer} logo={view.header?.dealerLogoUrl} tel={tel} phone={ac?.dealerCard?.phone ?? view.footer?.dealerPhone} onClose={onClose} />
      <div className="mpo-wrap">
        <div className="mpo-crumbs">
          <span className="mpo-home" aria-hidden="true"><House size={17} {...I} /></span>
          <span>{title}</span><ChevronRight size={14} {...I} /><b aria-current="page">Vehicle Details</b>
          {view.header?.actions.includes('share') && <button type="button" className="mpo-share" aria-label="Share this vehicle" onClick={share}><Share2 size={15} {...I} />Share</button>}
        </div>
        {av && !av.purchasable && (
          <div role="status" data-mp-availability={av.disposition} className="mpo-avail"><b>{av.label}</b><p>{av.message}</p>{av.asOfDisplay && <p>As of {av.asOfDisplay}</p>}</div>
        )}
        <div className="mpo-hero" data-mpo-tab="overview" data-mp-section="hero">
          {hero && (
            <div className="mpo-lead">
              <Gallery g={hero.gallery} title={hero.identity.title} />
              <div className="mpo-id" data-mp-region="identity">
                <div className="mpo-idrow">
                  <span className="mpo-chip" data-mp-condition>{hero.identity.conditionLabel}</span>
                  {hero.identity.vin && <CopyVin vin={hero.identity.vin} />}
                </div>
                <h1 className="mpo-h1">{hero.identity.title}</h1>
                {hero.identity.trustBadgesDesktop.length > 0 && <p className="mpo-spec">{hero.identity.trustBadgesDesktop.join('  •  ')}</p>}
                {tiles.length > 0 && <div className="mpo-tiles">{tiles.map((t) => <div className="mpo-tile" key={t.key}>{HIGHLIGHT_ICON[t.key] ?? <Car size={22} {...I} />}<b>{t.label}</b>{t.sub && <span>{t.sub}</span>}</div>)}</div>}
                {view.overview?.text && <p className="mpo-desc">{view.overview.text}</p>}
                {view.specs && view.specs.rows.length > 0 && <button type="button" className="mpo-link" aria-expanded={specsOpen} onClick={() => setSpecsOpen((x) => !x)}>{specsOpen ? 'Hide Specifications' : 'View Full Specifications'}<ArrowRight size={16} {...I} /></button>}
                {specsOpen && view.specs && <dl className="mpo-specs">{view.specs.rows.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>}
              </div>
            </div>
          )}
          {ac && (
            <section className={`mpo-price${priceShown ? '' : ' nopr'}`} id="mp-action-center" data-mp-section="actionCenter" data-mp-region="action-rail" aria-label={ac.heading}>
              <div className="mpo-plock"><Slashes w={27} /><div><b>{title}</b><small>{byline.replace(/AutoLabels$/i, '')}<i>AutoLabels</i></small></div></div>
              {priceShown && <PriceBody ac={ac} mi={mi} top="market" />}
              {priceShown && <PriceProof pp={view.priceProof} taxNote={ac.taxNote} />}
              {ac.payment.state === 'available' && ac.payment.monthly && <div className="mpo-pay" data-mp-payment="available"><b>{ac.payment.monthly.display}</b> /mo est.{ac.payment.assumptions && <p className="mpo-note">{ac.payment.assumptions}</p>}{ac.payment.disclaimer && <p className="mpo-note">{ac.payment.disclaimer}</p>}</div>}
              {ac.payment.state === 'unavailable' && ac.payment.unavailableMessage && <p className="mpo-note" data-mp-payment="unavailable">{ac.payment.unavailableMessage}</p>}
              {ac.taxNote && priceShown && <p className="mpo-note">{ac.taxNote}</p>}
              {!priceShown && notes.price && <p className="mpo-note" data-mp-price-note>{notes.price}</p>}
              <div className="mpo-btns">
                <Btn k="test_drive" cls="p" icon={<Calendar size={19} {...I} />} trail={<ArrowRight size={19} {...I} />} />
                <Btn k="reserve" cls="s" icon={<Hold size={19} />} />
                <div className="mpo-pair">
                  <Btn k="value_trade" cls="f" icon={<ArrowLeftRight size={17} {...I} />} />
                  <Btn k="ask_question" cls="f" icon={<MessageCircle size={17} {...I} />} />
                </div>
                <Btn k="build_payment" cls="f" icon={<Fuel size={17} {...I} />} />
                <div className={hasDocs ? 'mpo-pair' : undefined}>
                  {hasDocs && <button type="button" className="mpo-btn f" data-mp-action="documents" onClick={() => openReport('documents')}><FileText size={17} {...I} />Documents</button>}
                  <button type="button" className="mpo-btn f" data-mp-detail="report" onClick={() => openReport(assessment ? 'assessment' : 'verification')}><ShieldCheck size={17} {...I} />Full vehicle report</button>
                </div>
              </div>
            </section>
          )}
        </div>

        <nav className="mpo-tabs" aria-label="Sections" data-mp-region="tabs">
          {tabs.map((t) => <button type="button" key={t.id} className="mpo-tab" aria-current={active === t.id} onClick={() => { setActive(t.id); scrollTo(t.id === 'overview' ? '' : t.id) }}>{t.label}</button>)}
        </nav>

        {row1.length > 0 && <div className="mpo-row" data-mpo-tab="pricing" data-mpo-sec="pricing" style={{ gridTemplateColumns: cols(row1) }}>{row1.map((c) => <React.Fragment key={c.key}>{c.node}</React.Fragment>)}</div>}
        {row2.length > 0 && <div className="mpo-row" data-mpo-tab="history" data-mpo-sec="history" style={{ gridTemplateColumns: cols(row2) }}>{row2.map((c) => <React.Fragment key={c.key}>{c.node}</React.Fragment>)}</div>}
        {(showCmp || showNext) && (
          <div className="mpo-row mpo-r3" style={{ gridTemplateColumns: showCmp && showNext ? '908fr 487fr' : '1fr' }}>
            {showCmp && sv && (
              <Card id="similarVehicles" region="comparables" label="Comparable Vehicles">
                <span data-mpo-tab="similar" data-mpo-sec="similar" />
                <CT icon={<Car {...I} />} extra={<> <small>({sv.count})</small></>}>Comparable Vehicles</CT>
                <div className="mpo-cmp-wrap">
                  <button type="button" className="mpo-circ" aria-label="Previous vehicles" onClick={() => cmpRef.current?.scrollBy({ left: -300, behavior: scrollMotion() })}><ChevronLeft size={16} {...I} /></button>
                  <div className="mpo-cmp" ref={cmpRef}>
                    {sv.items.map((c) => (
                      <article className="mpo-cv" key={c.ref} data-mp-similar onClick={() => track('marketpass_comparable', { ref: c.ref })}>
                        <div className="im">{c.image && <img src={c.image} alt={c.title} loading="lazy" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}</div>
                        <div>
                          <h4><OfferLink href={c.href}>{c.title}{c.trim ? ` ${c.trim}` : ''}</OfferLink></h4>
                          <div className="pm"><div><p className="pr">{c.price?.display}</p><p className="mi">{c.detailLine}</p></div><span className="dl"><b>{c.priceDeltaLabel}</b>{c.matchLabel}</span></div>
                        </div>
                      </article>
                    ))}
                  </div>
                  <button type="button" className="mpo-circ" aria-label="Next vehicles" onClick={() => cmpRef.current?.scrollBy({ left: 300, behavior: scrollMotion() })}><ChevronRight size={16} {...I} /></button>
                </div>
              </Card>
            )}
            {showNext && ac && (
              <Card id="nextSteps" region="next-steps" label="Next Steps" className="mpo-next">
                <CT icon={<Flag {...I} />}>Next Steps</CT>
                <p className="mpo-sub">Ready to move forward? Choose your next step.</p>
                <div className="mpo-btns">
                  <Btn k="test_drive" cls="p" icon={<Calendar size={19} {...I} />} trail={<ArrowRight size={19} {...I} />} />
                  <div className="trio">
                    <Btn k="value_trade" cls="f" icon={<ArrowLeftRight size={17} {...I} />} />
                    <Btn k="reserve" cls="f" icon={<Hold size={17} />} />
                    <Btn k="ask_question" cls="f" icon={<MessageCircle size={17} {...I} />} />
                  </div>
                </div>
              </Card>
            )}
          </div>
        )}
        {(contact.rep || contact.tel) && <div className="mpo-card mpo-cc"><ContactCard c={contact} /></div>}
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

export default OverviewLayout
