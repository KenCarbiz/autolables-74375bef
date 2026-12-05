import React, { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeftRight, ArrowRight, Calendar, ChevronLeft, ChevronRight, ChevronDown, FileText, Gauge, Maximize, MapPin, MessageCircle, Phone, Share2, ShieldCheck,
  User, Wrench, X, Calendar as CalIcon, ListChecks, Palette, CircleCheck,
} from 'lucide-react'
import { scrollMotion } from '../motion'
import {
  CHECK_FACT, CT, CopyVin, Dot, fillBg, HIGHLIGHT_ICON, Hold, I, PriceBody, PriceProof, Slashes, StepChart, featIcon, factOf, rangeOf, stockOf, useLayoutShell, type LayoutProps,
} from './shared'
import { CheckList, ContactCard } from './report'
import { checkRows } from './model'
import { OfferLink } from '../OfferLink'
import './overview.css'
import './intelligence.css'

/* THE "05 INTELLIGENCE DASHBOARD" MARKETPASS LAYOUT (desktop and tablet).
 * Same contract and data rules as the other layouts. Owner override (see
 * docs/marketpass/LAYOUT-OVERRIDES.md): the board's customer-facing market
 * demand card is not drawn; its place holds Vehicle Confidence, the contract's
 * own verified-check count, green only when the contract says every check is
 * verified. Fair Price and Savings shows the price block and the market read
 * exactly as the contract gives them. The hero scene is a stylesheet gradient
 * and the shipped decorative mountain art with the listing's own photo over it. */

const SLASH = <Slashes w={22} />
const Title = ({ children }: { children: ReactNode }) => <h2 className="mpi-t">{SLASH}<span>{children}</span></h2>
const splitTitle = (t: string): [string, string] => {
  const w = t.split(/\s+/)
  return w.length > 3 ? [w.slice(0, 3).join(' '), w.slice(3).join(' ')] : [t, '']
}

export default function IntelligenceLayout({ view, theme, title, byline, fallbackDealer, onClose, onAction, onTrack, solidCta, rep, assessment }: LayoutProps) {
  const { rootRef, byKey, Btn, priceShown, tel, contact, eqv, heroTiles, notes, openReport, report, share, track } = useLayoutShell('05-intelligence', view, { onAction, onTrack, solidCta, theme, fallbackDealer, rep, assessment })
  const [i, setI] = useState(() => (view.hero?.gallery.cutoutUrl ? -1 : 0))
  const stage = useRef<HTMLDivElement>(null)
  const cmpRef = useRef<HTMLDivElement>(null)
  const [fs, setFs] = useState(false)
  useEffect(() => {
    const h = () => setFs(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])
  const hero = view.hero, ac = view.actionCenter, v = view.verification, mi = view.marketIntelligence, mc = view.marketComparison
  const hist = view.history, eq = view.equipment, sv = view.similarVehicles, docs = view.documents, av = view.availability
  const dealer = contact.dealer || fallbackDealer
  const idn = hero?.identity
  const imgs = hero?.gallery.images ?? []
  const n = imgs.length
  const cut = hero?.gallery.cutoutUrl || null
  const [l1, l2] = idn ? splitTitle(idn.title) : ['', '']
  const tiles = heroTiles.slice(0, 4)
  const checks = checkRows(view)
  const attn = (k: string) => checks.find((c) => c.key === k)?.finding ?? null
  const chk = (k: string) => checks.find((c) => c.key === k)
  const pp = mi?.pricePosition ?? null
  const rg = rangeOf(view)
  const hasDocs = !!docs?.windowSticker || (docs?.links ?? []).some((l) => l.availability !== 'Not yet available')
  const reportLink = docs?.links.find((l) => l.availability !== 'Not yet available' && /carfax|autocheck|history/i.test(`${l.key} ${l.title}`)) ?? null
  const price = ac?.price && ac.price.mode !== 'last_advertised' ? ac.price : null
  const save = price && price.mode === 'breakdown' ? price.youSave : null
  const histRows = ['history', 'title', 'recall', 'odometer'].map((k) => {
    const c = chk(k), f = factOf(view, CHECK_FACT[k])
    if (!c && !f) return null
    return { key: k, name: c?.name ?? f?.label ?? '', right: c ? (c.finding && c.finding.length <= 26 ? c.finding : c.statusLabel) : f?.sub || '', ok: f ? f.verified : c?.tone === 'ok', fact: f?.key }
  }).filter((x): x is NonNullable<typeof x> => !!x)
  const odo = chk('odometer')
  const usage = (hist?.timeline ?? []).slice(0, 3)
  const hasOwn = !!hist && (hist.ownerCount != null || usage.length > 0)
  const eqList = eqv.highlights.map((f) => f.label)
  const showCmp = !!sv && sv.items.length > 0
  const trend = mc && mc.mode === 'trend' && mc.listingSeries.length >= 2 ? mc : null
  const vFrac = v && v.totalChecks > 0 ? v.verifiedChecks : 0
  const priceFair = !!price?.total || !!mi?.vsMarket || !!rg

  return (
    <div role="dialog" aria-modal="true" aria-label={`${title}, ${byline}`} data-marketpass-page="ready" data-mp-layout="05-intelligence" data-theme={theme} className="mpo mpi" ref={rootRef}>
      <header className="mpi-top" data-mp-region="header">
        <div className="mpi-brand">
          <span className="af"><Slashes /><b>AutoLabels</b></span>
          <span className="sep" aria-hidden="true" />
          <b className="mp" tabIndex={-1} data-dialog-focus="" data-mpo-title>{title}</b>
        </div>
        <div className="mpi-topr">
          {view.header?.dealerLogoUrl && <img src={view.header.dealerLogoUrl} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}
          <span data-mp-dealer>{dealer}</span>
          {tel && <a href={`tel:${tel}`}><Phone size={18} {...I} />{ac?.dealerCard?.phone ?? view.footer?.dealerPhone}</a>}
          <button type="button" aria-label="Close MarketPASS" onClick={onClose}><X size={18} {...I} /></button>
        </div>
      </header>
      <div className="mpi-page">
        <div className="mpi-bg" aria-hidden="true" />
        {av && !av.purchasable && (
          <div role="status" data-mp-availability={av.disposition} className="mpo-avail mpi-avail"><b>{av.label}</b><p>{av.message}</p>{av.asOfDisplay && <p>As of {av.asOfDisplay}</p>}</div>
        )}
        <div className={`mpi-grid${ac ? '' : ' norail'}`}>
          <div className="mpi-hero" data-mp-section="hero" data-mp-region="hero-stage" ref={stage}>
            <p className="mpi-crumb"><button type="button" aria-label="Back" onClick={onClose}><ChevronLeft size={16} {...I} /></button>{title}<span aria-hidden="true">/</span>Vehicle Details</p>
            {idn && (
              <div className="mpi-copy" data-mp-region="identity">
                <h1><i aria-hidden="true" /><span>{l1}</span>{l2 && <em>{l2}</em>}</h1>
                <p className="mpi-vinrow">
                  {idn.vin && <CopyVin vin={idn.vin} />}
                  {stockOf(view) && <span data-mp-stock>Stock {stockOf(view)}</span>}
                  {hero?.verifiedCard?.allVerified && hero.verifiedCard.badge && <span className="mpi-vbadge" data-mp-verified="all"><Dot ok />{title} {hero.verifiedCard.badge}</span>}
                </p>
                {tiles.length > 0 && <ul className="mpi-facts">{tiles.map((t) => <li key={t.key}>{HIGHLIGHT_ICON[t.key] && <i className="ic" aria-hidden="true">{t.key === 'ext' ? <Palette size={22} {...I} /> : HIGHLIGHT_ICON[t.key]}</i>}<span className="tx"><span>{t.sub}</span><b>{t.label}</b></span></li>)}</ul>}
              </div>
            )}
            {(cut || n > 0) && <div className={`mpi-photo${cut && i < 0 ? ' cut' : ''}`} data-mp-region="vehicle-art-stage">{cut && i < 0 ? <img data-mp-cutout src={cut} alt={idn?.title ?? title} decoding="async" /> : <img src={imgs[i]} alt={`${idn?.title ?? title}, photo ${i + 1} of ${n}`} decoding="async" />}</div>}
            {n > 0 && (
              <div className="mpi-cnt"><span>{i < 0 ? `${hero?.gallery.count ?? n} photos` : `${i + 1} / ${hero?.gallery.count ?? n}`}</span>
                {typeof document !== 'undefined' && document.fullscreenEnabled && <button type="button" aria-label={fs ? 'Exit full screen' : 'View full screen'} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void stage.current?.requestFullscreen() }}><Maximize size={18} {...I} /></button>}
              </div>
            )}
            {n > 0 && (
              <div className="mpi-strip" data-mp-region="thumbnails">
                {n > 1 && <button type="button" className="mpi-arr" aria-label="Previous photo" onClick={() => setI((x) => (x - 1 + n) % n)}><ChevronLeft size={18} {...I} /></button>}
                <div className="ths">{imgs.map((src, k) => <button type="button" key={k} className="th mp-fill" style={fillBg(src)} aria-label={`Photo ${k + 1}`} aria-current={k === i} onClick={() => setI(k)}><img src={src} alt="" loading="lazy" decoding="async" /></button>)}</div>
                {n > 1 && <button type="button" className="mpi-arr" aria-label="Next photo" onClick={() => setI((x) => (x + 1) % n)}><ChevronRight size={18} {...I} /></button>}
              </div>
            )}
          </div>

          {ac && (
            <aside className="mpi-rail" id="mp-action-center" data-mp-section="actionCenter" data-mp-region="action-rail" aria-label={ac.heading}>
              <div className="rh"><Slashes w={32} /><div><b>{title}</b><small>{ac.heading}</small></div></div>
              {priceShown && <div className="mpi-price"><PriceBody ac={ac} mi={mi} top="save" /></div>}
              {priceShown && <PriceProof pp={view.priceProof} taxNote={ac.taxNote} />}
              {ac.payment.state === 'available' && ac.payment.monthly && <div className="mpo-pay" data-mp-payment="available"><b>{ac.payment.monthly.display}</b> /mo est.{ac.payment.assumptions && <p className="mpo-note">{ac.payment.assumptions}</p>}{ac.payment.disclaimer && <p className="mpo-note">{ac.payment.disclaimer}</p>}</div>}
              {!priceShown && notes.price && <p className="mpo-note" data-mp-price-note>{notes.price}</p>}
              {ac.payment.state === 'unavailable' && ac.payment.unavailableMessage && <p className="mpo-note" data-mp-payment="unavailable">{ac.payment.unavailableMessage}</p>}
              <div className="mpi-btns">
                <Btn k="test_drive" cls="p" icon={<Calendar size={20} {...I} />} trail={<ArrowRight size={20} {...I} />} />
                <div className="pair">
                  {tel && <a className="mpo-btn f" data-mp-action="call_dealer" href={`tel:${tel}`}><Phone size={18} {...I} />Call Dealer</a>}
                  <Btn k="ask_question" cls="f" icon={<MessageCircle size={18} {...I} />} />
                </div>
                <div className="pair">
                  <Btn k="value_trade" cls="f" icon={<ArrowLeftRight size={18} {...I} />} />
                  <Btn k="reserve" cls="f" icon={<Hold size={18} />} />
                </div>
                <Btn k="build_payment" cls="f" icon={<FileText size={18} {...I} />} />
                <div className="pair">
                  {hasDocs && <button type="button" className="mpo-btn f" data-mp-action="documents" onClick={() => openReport('documents')}><FileText size={18} {...I} />Documents</button>}
                  {view.header?.actions.includes('share') && <button type="button" className="mpo-btn f" data-mp-action="share" onClick={share}><Share2 size={18} {...I} />Share</button>}
                </div>
              </div>
            </aside>
          )}

          <div className="mpi-r1">
            <section className="mpi-card mpi-dem" data-mp-section="marketSnapshot" data-mp-region="rating" aria-label="Market snapshot">
              <Title>Market Snapshot</Title>
              {mi?.sample?.count != null && !mi.unavailable ? <>
                <p className="big">{mi.sample.count.toLocaleString()} listings</p>
                <p className="txt">{mi.sample.label} · {mi.sample.caption}</p>
                {mi.retrievedLabel && <p className="txt">{mi.retrievedLabel}</p>}
              </> : <p className="txt">{mi?.unavailableMessage || 'Market data is unavailable for this vehicle.'}</p>}
            </section>
            {!priceFair && notes.market && (
              <section className="mpi-card mpi-fair" data-mp-section="marketNote" data-mp-region="fair-price" aria-label="Market comparison">
                <Title>Market Comparison</Title>
                <p className="txt" data-mp-market-note>{notes.market}</p>
              </section>
            )}
            {priceFair && (
              <section className="mpi-card mpi-fair" data-mp-section="fairPrice" data-mp-region="fair-price" aria-label="Fair Price and Savings">
                <Title>Fair Price &amp; Savings</Title>
                <div className="cols">
                  <div>
                    {price?.total && <p className="amt"><b>{price.total.display}</b>{assessment ? <button type="button" className="pill" data-marketpass-indicator={assessment.priceFairness.name} data-state={assessment.priceFairness.state} data-mp-detail="assessment" aria-label={`MarketPASS assessment: ${assessment.priceFairness.label}. Why, evidence and gaps`} onClick={() => openReport('assessment')}>{assessment.priceFairness.label}</button> : pp && <span className="pill" data-mp-position-label>{pp.label}</span>}</p>}
                    {rg && <p className="rng" data-mp-range><span>Est. Market Range</span><b>{rg.low.display} – {rg.high.display}</b>{rg.average && <small data-mp-range-avg>Estimated value {rg.average.display}</small>}</p>}
                    {!rg && mi?.estimatedMarketValue && <p className="rng"><span>Est. Market Value</span><b>{mi.estimatedMarketValue.display}</b></p>}
                  </div>
                  {(mi?.vsMarket || save) && (
                    <div className="sv">
                      {mi?.vsMarket && <p data-mp-diff={mi.vsMarket.tone}><b>{mi.vsMarket.display}</b><span>{mi.vsMarket.caption}</span></p>}
                      {save && <p data-mp-you-save><b>{save.display}</b><span>Total Savings</span></p>}
                    </div>
                  )}
                </div>
              </section>
            )}
            {checks.length > 0 && v && (
              <section className="mpi-card mpi-ver" data-mp-section="verification" data-mp-region="verification" aria-label="Verification and Condition">
                <Title>Verification &amp; Condition</Title>
                {v && v.totalChecks > 0 && (
                  <div className="mpi-conf" data-mp-section="vehicleConfidence">
                    <p className="big"><b>{v.verifiedChecks}</b> of {v.totalChecks} checks verified</p>
                    <div className={`seg${v.allVerified ? ' ok' : ''}`} role="img" aria-label={`${v.verifiedChecks} of ${v.totalChecks} checks verified`}>
                      {Array.from({ length: v.totalChecks }, (_, k) => <span key={k} className={k < vFrac ? 'on' : ''} />)}
                    </div>
                  </div>
                )}
                <CheckList view={view} limit={3} rowsOpen link={false} onDetails={() => openReport('verification')} />
              </section>
            )}
          </div>

          <div className="mpi-r2">
            {histRows.length > 0 && (
              <section className="mpi-card mpi-hist" data-mp-section="historyReports" data-mp-region="history" aria-label="Vehicle History">
                <Title>Vehicle History</Title>
                <ul>{histRows.map((r) => <li key={r.key} data-mp-fact={r.fact}><Dot ok={r.ok} /><b>{r.name}</b><span>{r.right}</span></li>)}</ul>
                {reportLink ? <a className="mpi-btnl" onClick={() => track('marketpass_document', { doc: reportLink.key })} href={reportLink.url} target="_blank" rel="noopener noreferrer"><FileText size={18} {...I} />{reportLink.title}<ArrowRight size={16} {...I} /></a>
                  : <button type="button" className="mpi-btnl" data-mp-detail="report" onClick={() => openReport(assessment ? 'assessment' : 'verification')}><ShieldCheck size={18} {...I} />Full vehicle report<ArrowRight size={16} {...I} /></button>}
              </section>
            )}
            {hasOwn && hist && (
              <section className="mpi-card mpi-own" data-mp-section="ownership" data-mp-region="ownership" aria-label="Ownership and Usage">
                <Title>Ownership &amp; Usage</Title>
                <ul>
                  {hist.ownerCount != null && <li data-mp-fact={factOf(view, 'owners')?.key}><User size={26} {...I} /><div><span>Previous Owners</span><b>{hist.ownerCount}</b>{factOf(view, 'owners')?.sub && <small>{factOf(view, 'owners')?.sub}</small>}</div></li>}
                  {usage.map((u, k) => <li key={k}>{k === 0 ? <Wrench size={26} {...I} /> : k === 1 ? <MapPin size={26} {...I} /> : <CalIcon size={26} {...I} />}<div><span>{u.title}</span><b>{u.detail}</b></div></li>)}
                </ul>
              </section>
            )}
            {odo ? (
              <section className="mpi-card mpi-odo" data-mp-section="odometer" data-mp-region="odometer" aria-label="Odometer Confidence">
                <Title>Odometer Confidence</Title>
                <div className={`g${odo.status === 'verified' ? ' ok' : ''}`}>
                  <svg viewBox="0 0 120 70" role="img" aria-label={odo.statusLabel}><path d="M10 62 A50 50 0 0 1 110 62" fill="none" stroke="var(--mpi-line)" strokeWidth="11" strokeLinecap="round" />{odo.status === 'verified' && <path d="M10 62 A50 50 0 0 1 110 62" fill="none" stroke="var(--ok)" strokeWidth="11" strokeLinecap="round" />}</svg>
                  <div className="in">{odo.status === 'verified' && <CircleCheck size={26} {...I} />}<b>{odo.statusLabel}</b>{idn?.mileageDisplay && <span>{idn.mileageDisplay}</span>}</div>
                </div>
                {attn('odometer') && <p className="txt">{attn('odometer')}</p>}
              </section>
            ) : (
              <section className="mpi-card mpi-odo" data-mp-section="odometer" data-mp-region="odometer" data-mp-unavailable="" aria-label="Odometer Confidence">
                <Title>Odometer Confidence</Title>
                <div className="g">
                  <svg viewBox="0 0 120 70" role="img" aria-label="Not available"><path d="M10 62 A50 50 0 0 1 110 62" fill="none" stroke="var(--mpi-line)" strokeWidth="11" strokeLinecap="round" /></svg>
                  <div className="in"><b>Not available</b>{idn?.mileageDisplay && <span>{idn.mileageDisplay}</span>}</div>
                </div>
                <p className="txt">No odometer record was checked for this vehicle.</p>
              </section>
            )}
            {trend && mc && (
              <section className="mpi-card mpi-ph" data-mp-section="priceHistory" data-mp-region="price-history" aria-label="Price History">
                <Title>Price History</Title>
                <StepChart c={mc} generatedAt={view.generatedAt} points />
                {mc.diffText && <p className={`chg${mc.diffTone === 'positive' ? ' pos' : ''}`}><b>{mc.diffText}</b>{mc.periodLabel ? ` ${mc.periodLabel}` : ''}</p>}
              </section>
            )}
          </div>

          <div className="mpi-r3">
            {eqList.length > 0 && eq && (
              <section className="mpi-card mpi-feat" data-mp-section="features" data-mp-region="features" aria-label="Features and Equipment Highlights">
                <Title>Features &amp; Equipment Highlights</Title>
                <div className="g">{eqList.map((f) => <div className="mpo-fi" key={f}>{featIcon(f)}<span>{f}</span></div>)}</div>
                {eqv.count > eqList.length && <button type="button" className="mpi-btnl" data-mp-detail="equipment" onClick={() => openReport('equipment')}><ListChecks size={18} {...I} />{`View Full Specifications & Features (${eqv.count})`}<ArrowRight size={16} {...I} /></button>}
              </section>
            )}
            {showCmp && sv && (
              <section className="mpi-card mpi-cmp" data-mp-section="similarVehicles" data-mp-region="comparables" aria-label="Comparable Listings">
                <Title>Comparable Listings</Title>
                <div className="cw">
                  <div className="row" ref={cmpRef}>
                    {sv.items.map((c) => (
                      <article className="cv" key={c.ref} data-mp-similar onClick={() => track('marketpass_comparable', { ref: c.ref })}>
                        <div className={`im${c.image ? ' mp-fill' : ''}`} style={fillBg(c.image)}>{c.image && <img src={c.image} alt={c.title} loading="lazy" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}<em>{c.matchLabel}</em></div>
                        <b><OfferLink href={c.href}>{c.title}{c.trim ? ` ${c.trim}` : ''}</OfferLink></b>
                        <p>{c.price?.display}<small>{c.priceDeltaLabel}</small></p>
                        <span>{c.detailLine}</span>
                      </article>
                    ))}
                  </div>
                  <button type="button" className="mpi-arr" aria-label="Next vehicles" onClick={() => cmpRef.current?.scrollBy({ left: 330, behavior: scrollMotion() })}><ChevronRight size={18} {...I} /></button>
                </div>
              </section>
            )}
          </div>
          {(contact.rep || contact.tel) && <div className="mpi-card mpi-cc"><ContactCard c={contact} /></div>}
          {(view.footer || ac) && (
            <footer className="mpo-footer mpi-foot" data-mp-section="footer">
              {ac && <span className="privacy">{ac.privacyNote}</span>}
              {view.footer?.helpLine && (tel ? <a href={`tel:${tel}`} style={{ color: 'var(--orange-text)', fontWeight: 700, textDecoration: 'none' }}>{view.footer.helpLine}</a> : <span>{view.footer.helpLine}</span>)}
              {view.footer?.offeredBy && <span>{view.footer.offeredBy}</span>}
              {view.footer && view.footer.links.length > 0 && <nav aria-label="Legal">{view.footer.links.map((l) => <a key={l.path} href={l.path}>{l.label}</a>)}</nav>}
            </footer>
          )}
        </div>
      </div>
      {report}
    </div>
  )
}
