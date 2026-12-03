import React, { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeftRight, ArrowRight, Calendar, Car, ChartNoAxesColumnIncreasing, ChevronLeft, ChevronRight, FileText, Maximize, MessageCircle,
  Phone, Printer, Share2, ShieldCheck, Star, TrendingUp, Layers, Clock, Tag, X, Info,
} from 'lucide-react'
import { scrollMotion } from '../motion'
import {
  Card, CT, CopyVin, rangeOf, HIGHLIGHT_ICON, fillBg, Hold, I, PriceBody, PriceProof, Slashes, StepChart, cols, featIcon, useLayoutShell, type LayoutProps,
} from './shared'
import { AssessmentCard, CheckList, ContactCard } from './report'
import { OfferLink } from '../OfferLink'
import './overview.css'
import './scenic.css'

/* THE "04 SCENIC SHOWCASE" MARKETPASS LAYOUT (desktop and tablet).
 * A twilight hero behind the title, with the vehicle's own listing photo
 * drawn over it. The scene is a stylesheet gradient and the shipped
 * decorative mountain art: no generated vehicle or dealership image is ever
 * drawn as the car. The verification numbers are the contract's tile counts
 * as given. The room exposes no way to open its player, so there is no
 * walkaround tile. Same data rules as the other layouts. */

export default function ScenicLayout({ view, theme, title, byline, fallbackDealer, onClose, onAction, onTrack, solidCta, rep, assessment }: LayoutProps) {
  const { rootRef, Btn, priceShown, tel, contact, eqv, heroTiles, idFacts, notes, openReport, report, share, track } = useLayoutShell('04-scenic', view, { onAction, onTrack, solidCta, theme, fallbackDealer, rep, assessment })
  const [i, setI] = useState(() => (view.hero?.gallery.cutoutUrl ? -1 : 0))
  const stage = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const cmpRef = useRef<HTMLDivElement>(null)
  const [fs, setFs] = useState(false)
  useEffect(() => {
    const h = () => setFs(!!document.fullscreenElement)
    document.addEventListener('fullscreenchange', h)
    return () => document.removeEventListener('fullscreenchange', h)
  }, [])
  const hero = view.hero, ac = view.actionCenter, v = view.verification, mi = view.marketIntelligence, mc = view.marketComparison
  const eq = view.equipment, sv = view.similarVehicles, docs = view.documents, av = view.availability
  const dealer = contact.dealer || fallbackDealer
  const idn = hero?.identity
  const imgs = hero?.gallery.images ?? []
  const n = imgs.length
  const cut = hero?.gallery.cutoutUrl || null
  const tiles = heroTiles.slice(0, 4)
  const subline = idFacts.filter((f) => f.key === 'miles' || f.key === 'stock' || f.key === 'cond').map((f) => f.value)
  const checks = v?.checks ?? []
  const vtiles = hero?.verifiedCard?.tiles ?? []
  const pp = mi?.pricePosition ?? null
  const eqList = eqv.highlights.slice(0, 6)
  const hasDocs = !!docs?.windowSticker || (docs?.links.length ?? 0) > 0
  const showCmp = !!sv && sv.items.length > 0
  const hist = mc && mc.mode === 'trend' && mc.listingSeries.length >= 2

  const miRows: { key: string; icon: ReactNode; label: string; value: string }[] = []
  if (mi && !mi.unavailable) {
    const rg = rangeOf(view)
    if (rg) miRows.push({ key: 'range', icon: <Tag size={22} {...I} />, label: 'Market Price Range', value: `${rg.low.display} – ${rg.high.display}` })
    else if (pp) miRows.push({ key: 'range', icon: <Tag size={22} {...I} />, label: 'Market Price Range', value: `${pp.lowLabel} – ${pp.highLabel}` })
    const avg = rg?.average ?? mi.estimatedMarketValue
    if (avg) miRows.push({ key: 'avg', icon: <Layers size={22} {...I} />, label: 'Estimated Market Value', value: avg.display })
    if (mi.daysListed && mi.daysListed.value != null) miRows.push({ key: 'days', icon: <Clock size={22} {...I} />, label: mi.daysListed.caption, value: `${mi.daysListed.value} days` })
  }
  const showMi = miRows.length > 0 || !!mi?.vsMarket
  const rowA = [checks.length ? { fr: 390 } : null, showMi || assessment || notes.market ? { fr: 321 } : null, eqList.length ? { fr: 320 } : null].filter((x): x is { fr: number } => !!x)
  const rowB = [hist ? { fr: 498 } : null, showCmp ? { fr: 899 } : null].filter((x): x is { fr: number } => !!x)
  const showRail = !!ac

  return (
    <div role="dialog" aria-modal="true" aria-label={`${title}, ${byline}`} data-marketpass-page="ready" data-mp-layout="04-scenic" data-theme={theme} className="mpo mpsc" ref={rootRef}>
      <header className="mpsc-top" data-mp-region="header">
        <div className="mpsc-brand">
          <span className="af"><Slashes /><b>AutoLabels</b></span>
          <span className="sep" aria-hidden="true" />
          <b className="mp" tabIndex={-1} data-dialog-focus="" data-mpo-title>{title}</b>
        </div>
        <div className="mpsc-topr">
          {view.header?.dealerLogoUrl && <img src={view.header.dealerLogoUrl} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}
          <span data-mp-dealer>{dealer}{view.header?.dealerAddress ? <small>{view.header.dealerAddress}</small> : null}</span>
          {tel && <a href={`tel:${tel}`}><Phone size={20} {...I} />{ac?.dealerCard?.phone ?? view.footer?.dealerPhone}</a>}
          <button type="button" aria-label="Close MarketPASS" onClick={onClose}><X size={18} {...I} /></button>
        </div>
      </header>

      <div className="mpsc-page">
        <div className="mpsc-bg" aria-hidden="true" />
        {av && !av.purchasable && (
          <div role="status" data-mp-availability={av.disposition} className="mpo-avail mpsc-avail"><b>{av.label}</b><p>{av.message}</p>{av.asOfDisplay && <p>As of {av.asOfDisplay}</p>}</div>
        )}
        <div className={`mpsc-grid${showRail ? '' : ' norail'}`}>
          <div className="mpsc-hero" data-mp-section="hero" data-mp-region="scenic-stage" ref={stage}>
            {idn && (
              <div className="mpsc-copy" data-mp-region="identity">
                <p className="mpsc-kick">{title} Vehicle Details</p>
                <h1 data-len={idn.title.length > 60 ? "xl" : idn.title.length > 38 ? "l" : undefined}>{idn.title}</h1>
                <div className="mpsc-vinrow">
                  {idn.vin && <CopyVin vin={idn.vin} />}
                  {subline.length > 0 && <p className="mpsc-idl" data-mp-identity>{subline.join(' · ')}</p>}
                </div>
                {tiles.length > 0 && <ul className="mpsc-facts">{tiles.map((t) => <li key={t.key}>{HIGHLIGHT_ICON[t.key] ?? <Car size={22} {...I} />}<b>{t.label}</b>{t.sub && <span>{t.sub}</span>}</li>)}</ul>}
              </div>
            )}
            {(cut || n > 0) && <div className={`mpsc-photo${cut && i < 0 ? ' cut' : ''}`} data-mp-region="vehicle-art-stage">{cut && i < 0 ? <img data-mp-cutout src={cut} alt={idn?.title ?? title} decoding="async" /> : <img data-mp-photo src={imgs[i]} alt={`${idn?.title ?? title}, photo ${i + 1} of ${n}`} decoding="async" />}</div>}
            {n > 0 && (
              <div className="mpsc-strip" data-mp-region="thumbnails">
                <div className="mpsc-ths" ref={strip}>
                  {imgs.map((src, k) => <button type="button" key={k} className="mpsc-th mp-fill" style={fillBg(src)} aria-label={`Photo ${k + 1}`} aria-current={k === i} onClick={() => setI(k)}><img src={src} alt="" loading="lazy" decoding="async" /></button>)}
                </div>
                <div className="mpsc-cnt"><span>{i < 0 ? `${hero?.gallery.count ?? n} photos` : `${i + 1} / ${hero?.gallery.count ?? n}`}</span>
                  {typeof document !== 'undefined' && document.fullscreenEnabled && <button type="button" aria-label={fs ? 'Exit full screen' : 'View full screen'} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void stage.current?.requestFullscreen() }}><Maximize size={20} {...I} /></button>}
                </div>
              </div>
            )}
          </div>

          {showRail && ac && (
            <aside className="mpsc-rail" data-mp-region="action-rail" id="mp-action-center" data-mp-section="actionCenter" aria-label={ac.heading}>
              <div className="mpsc-rh"><Slashes w={32} /><div><b>{title}</b><small>{ac.heading}</small></div></div>
              {priceShown && <div className="mpsc-price"><PriceBody ac={ac} mi={mi} top="save" /></div>}
              {priceShown && <PriceProof pp={view.priceProof} taxNote={ac.taxNote} />}
              {ac.payment.state === 'available' && ac.payment.monthly && <div className="mpo-pay" data-mp-payment="available"><b>{ac.payment.monthly.display}</b> /mo est.{ac.payment.assumptions && <p className="mpo-note">{ac.payment.assumptions}</p>}{ac.payment.disclaimer && <p className="mpo-note">{ac.payment.disclaimer}</p>}</div>}
              {ac.payment.state === 'unavailable' && ac.payment.unavailableMessage && <p className="mpo-note" data-mp-payment="unavailable">{ac.payment.unavailableMessage}</p>}
              {ac.taxNote && priceShown && <p className="mpsc-tax"><Info size={20} {...I} />{ac.taxNote}</p>}
              {!priceShown && notes.price && <p className="mpsc-tax" data-mp-price-note><Info size={20} {...I} />{notes.price}</p>}
              <div className="mpsc-btns">
                <Btn k="test_drive" cls="p" icon={<Calendar size={22} {...I} />} trail={<ArrowRight size={22} {...I} />} />
                <Btn k="reserve" cls="s" icon={<Hold size={22} />} />
                <div className="pair">
                  <Btn k="ask_question" cls="f" icon={<MessageCircle size={22} {...I} />} />
                  <Btn k="value_trade" cls="f" icon={<ArrowLeftRight size={22} {...I} />} />
                </div>
                <Btn k="build_payment" cls="f" icon={<FileText size={22} {...I} />} />
                <div className="tri">
                  {hasDocs && <button type="button" data-mp-action="documents" onClick={() => openReport('documents')}><FileText size={24} {...I} />Documents</button>}
                  {view.header?.actions.includes('share') && <button type="button" data-mp-action="share" onClick={share}><Share2 size={24} {...I} />Share</button>}
                  <button type="button" data-mp-action="print" onClick={() => { track('marketpass_action', { action: 'print', layout: '04-scenic' }); window.print() }}><Printer size={24} {...I} />Print</button>
                </div>
              </div>
            </aside>
          )}

          <div className="mpsc-body">
            {rowA.length > 0 && (
              <div className="mpsc-rowa" style={{ gridTemplateColumns: cols(rowA, 1056) }}>
                {checks.length > 0 && v && (
                  <Card id="verification" label="Vehicle Verification" className="mpsc-ver" region="verification">
                    <div className="hd"><CT icon={<ShieldCheck {...I} />}>Vehicle Verification</CT><span className="chip">{v.verifiedChecks} of {v.totalChecks} checks verified</span></div>
                    {vtiles.length > 0 && <div className="nums" style={{ gridTemplateColumns: `repeat(${vtiles.length}, minmax(0, 1fr))` }}>{vtiles.map((t) => <div key={t.status}><b>{t.count}</b><span>{t.label}</span></div>)}</div>}
                    <CheckList view={view} limit={3} rowsOpen onDetails={() => openReport('verification')} />
                  </Card>
                )}
                {assessment && !showMi && <AssessmentCard mp={assessment} region="market-intelligence" compact onDetails={() => openReport('assessment')} />}
                {!assessment && !showMi && notes.market && (
                  <Card id="marketNote" label="Market Intelligence" className="mpsc-mi" region="market-intelligence">
                    <CT icon={<ChartNoAxesColumnIncreasing {...I} />}>Market Intelligence</CT>
                    <p className="mpr-note" data-mp-market-note>{notes.market}</p>
                  </Card>
                )}
                {showMi && mi && (
                  <Card id="marketIntelligence" label="Market Intelligence" className="mpsc-mi" region="market-intelligence">
                    <CT icon={<ChartNoAxesColumnIncreasing {...I} />}>Market Intelligence</CT>
                    <p className="mpo-sub">See how this vehicle compares in today&apos;s market.</p>
                    <ul>{miRows.map((r) => <li key={r.key} data-mp-range={r.key === 'range' && rangeOf(view) ? '' : undefined}><span className="ic">{r.icon}</span><b>{r.label}</b><span className="val">{r.value}</span></li>)}</ul>
                    {mi.vsMarket && !mi.unavailable && <div className="ev" data-mp-diff={mi.vsMarket.tone}><div>{pp && <b>{pp.label}</b>}<span>{mi.vsMarket.display} {mi.vsMarket.caption}</span></div></div>}
                    {mi.retrievedLabel && <p className="mpr-note">{mi.retrievedLabel}</p>}
                  </Card>
                )}
                {eqList.length > 0 && eq && (
                  <Card id="features" label="Equipment Highlights" className="mpsc-eq" region="equipment">
                    <CT icon={<Layers {...I} />}>Equipment Highlights</CT>
                    {eq.card.sub && <p className="mpo-sub">{eq.card.sub}</p>}
                    <div className="g">{eqList.map((f) => <div className="mpo-fi" key={f.label}>{featIcon(f.label)}<span>{f.label}</span></div>)}</div>
                    {eqv.count > eqList.length && <button type="button" className="mpo-link mpo-all" data-mp-detail="equipment" onClick={() => openReport('equipment')}>{`View All Equipment (${eqv.count})`}<ArrowRight size={18} {...I} /></button>}
                  </Card>
                )}
              </div>
            )}
          </div>
          {rowB.length > 0 && (
              <div className="mpsc-rowb" style={{ gridTemplateColumns: rowB.length === 2 ? "498fr 899fr" : cols(rowB, 1411) }}>
                {hist && mc && (
                  <Card id="priceHistory" label="Price History" region="price-history">
                    <CT icon={<TrendingUp {...I} />}>Price History</CT>
                    <p className="mpo-sub">{mc.periodLabel ?? ''}</p>
                    <StepChart c={mc} generatedAt={view.generatedAt} points />
                  </Card>
                )}
                {showCmp && sv && (
                  <Card id="similarVehicles" label="Comparable Vehicles" region="comparables">
                    <CT icon={<Car {...I} />} extra={<> <small>({sv.count})</small></>}>Comparable Vehicles</CT>
                    <div className="mpsc-cw">
                      <div className="row" ref={cmpRef}>
                        {sv.items.map((c) => (
                          <article className="mpsc-cv" key={c.ref} data-mp-similar onClick={() => track('marketpass_comparable', { ref: c.ref })}>
                            <div className={`im${c.image ? ' mp-fill' : ''}`} style={fillBg(c.image)}>{c.image && <img src={c.image} alt={c.title} loading="lazy" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}<em>{c.matchLabel}</em></div>
                            <b><OfferLink href={c.href}>{c.title}{c.trim ? ` ${c.trim}` : ''}</OfferLink></b>
                            <span>{c.detailLine}</span>
                            <p>{c.price?.display}<small>{c.priceDeltaLabel}</small></p>
                          </article>
                        ))}
                      </div>
                      <button type="button" className="mpo-circ" aria-label="Next vehicles" onClick={() => cmpRef.current?.scrollBy({ left: 330, behavior: scrollMotion() })}><ChevronRight size={18} {...I} /></button>
                    </div>
                  </Card>
                )}
              </div>
            )}
            <div className="mpsc-rowc">
              {assessment && showMi && <AssessmentCard mp={assessment} onDetails={() => openReport('assessment')} />}
              <div className="mpo-card mpsc-cc">
                <ContactCard c={contact} />
                <button type="button" className="mpr-full" data-mp-detail="report" onClick={() => openReport(assessment ? 'assessment' : 'verification')}><ShieldCheck size={20} {...I} />Full vehicle report</button>
              </div>
            </div>
            {(view.footer || ac) && (
              <footer className="mpo-footer mpsc-foot" data-mp-section="footer">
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
