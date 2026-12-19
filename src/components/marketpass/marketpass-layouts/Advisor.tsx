import React, { useRef, type ReactNode } from 'react'
import {
  ArrowLeft, ArrowLeftRight, ArrowRight, Calendar, Car, ChevronLeft, ChevronRight, Download, FileText, Flag, Gauge, ChartNoAxesColumnIncreasing, MapPin, MessageCircle,
  Phone, Printer, Share2, Star, Tag, Cpu, Settings2, ListChecks, ShieldCheck, Users, Wrench,
} from 'lucide-react'
import type { PvAction } from '@/lib/marketPass/pageViewTypes'
import { scrollMotion } from '../motion'
import { Card, CT, CHECK_FACT, CopyVin, cols, factOf, rangeOf, stockOf, Dot, fillBg, Gallery, Hold, I, Masthead, PriceBody, PriceProof, featIcon, useLayoutShell, type LayoutProps } from './shared'
import { AssessmentCard, firstSentence } from './report'
import { documentItems } from './model'
import { OfferLink } from '../OfferLink'
import './overview.css'
import './advisor.css'

/* THE "02 ADVISOR CONNECT" MARKETPASS LAYOUT (desktop and tablet).
 * Same contract, same data rules as the Overview layout: every value is a
 * contract string rendered as given, a null section is not drawn, green marks
 * a check the contract calls verified, savings are orange. The advisor is the
 * AutoFilm rep who sent the video, as the room knows them (name, role, photo,
 * the number the room's Call button dials); a field the room lacks is omitted
 * and nothing is invented. The room exposes no way to open its player from
 * here, so there is no walkaround control. */

const factIcon = (t: string): ReactNode => {
  const s = t.toLowerCase()
  const p = { size: 20, ...I }
  if (/\bmi\b|mile|odometer/.test(s)) return <Gauge {...p} />
  if (/wd|awd|drive/.test(s)) return <Settings2 {...p} />
  if (/v\d|cyl|turbo|engine|hybrid|electric/.test(s)) return <Cpu {...p} />
  if (/auto|manual|cvt|speed|trans/.test(s)) return <Settings2 {...p} />
  return <Car {...p} />
}

export default function AdvisorLayout({ view, theme, title, byline, fallbackDealer, onClose, onAction, onTrack, solidCta, rep, assessment }: LayoutProps) {
  const { rootRef, byKey, Btn, priceShown, tel, contact, eqv, notes, openReport, report, share, track } = useLayoutShell('02-advisor', view, { onAction, onTrack, solidCta, theme, fallbackDealer, rep, assessment })
  const hero = view.hero, ac = view.actionCenter, v = view.verification, mi = view.marketIntelligence
  const hist = view.history, eq = view.equipment, sv = view.similarVehicles, av = view.availability, mc = view.marketComparison
  const dealer = contact.dealer || fallbackDealer
  const idn = hero?.identity
  const checks = v?.checks ?? []
  const attn = (k: string) => hero?.verifiedCard?.attention.find((a) => a.key === k)?.line ?? null
  const chk = (k: string) => checks.find((c) => c.key === k)
  const spec = (re: RegExp) => view.specs?.rows.find((r) => re.test(r.label))?.value ?? null
  const extColor = spec(/^exterior color/i), intColor = spec(/^interior color/i)
  const facts = [idn?.mileageDisplay, ...(idn?.trustBadgesDesktop ?? [])].filter((x): x is string => !!x)
  const dealerTel = tel
  const dc = ac?.dealerCard ?? null
  const adv = rep && (rep.name || rep.first) ? rep : null
  const advName = adv ? (adv.first || adv.name) : ''
  const pp = mi?.pricePosition ?? null
  const marketRange = rangeOf(view)
  const cmpRows = sv?.items.slice(0, 3) ?? []
  const featList = eqv.highlights
  const STEP_SUB: Partial<Record<string, (model: string) => string>> = {
    test_drive: (m) => { const short = m.replace(/^\d{4}\s+\S+\s+/, ''); return short ? `Experience the ${short} in person.` : 'See it in person.' },
    value_trade: () => 'See what your current vehicle is worth.',
    reserve: () => 'Ask the dealership to hold it while you decide.',
    build_payment: () => 'Work out financing and payment with the dealership.',
  }
  const steps = (['test_drive', 'value_trade', 'reserve', 'build_payment'] as PvAction['key'][]).map((k) => byKey(k)).filter((x): x is NonNullable<ReturnType<typeof byKey>> => !!x)

  const tiles: { key: string; icon: ReactNode; name: string; status: string | null; ok: boolean; sub: string | null; fact?: string }[] = []
  if (hist && hist.ownerCount != null) tiles.push({ key: 'ownership', icon: <Users size={26} {...I} />, name: 'Ownership History', status: `${hist.ownerCount} ${hist.ownerCount === 1 ? 'Owner' : 'Owners'}`, ok: false, sub: factOf(view, 'owners')?.sub || hist.card.sub, fact: factOf(view, 'owners')?.key })
  const tileIcon: Record<string, ReactNode> = { history: <Car size={26} {...I} />, title: <FileText size={26} {...I} />, recall: <ShieldCheck size={26} {...I} />, odometer: <Gauge size={26} {...I} /> }
  for (const k of ['history', 'title', 'recall', 'odometer']) {
    const c = chk(k)
    const f = factOf(view, CHECK_FACT[k])
    if (c) tiles.push({ key: k, icon: tileIcon[k], name: c.name, status: c.statusLabel, ok: f ? f.verified : c.status === 'verified', sub: f?.sub || attn(k), fact: f?.key })
  }

  const cmpOn = cmpRows.length > 0
  const showMid = !!(pp || marketRange || cmpOn || dc || adv)
  const docItems = documentItems(view).filter((l) => l.availability !== 'Not yet available')
  const lowRow = featList.length > 0 || !!view.specs?.rows.length || docItems.length > 0
  const cmpRef = useRef<HTMLDivElement>(null)
  const midCols = [(pp || marketRange) && mi ? { fr: 457 } : null, cmpOn ? { fr: 592 } : null, dc || adv ? { fr: 340 } : null].filter((x): x is { fr: number } => !!x)

  return (
    <div role="dialog" aria-modal="true" aria-label={`${title}, ${byline}`} data-marketpass-page="ready" data-mp-layout="02-advisor" data-theme={theme} className="mpo mpa" ref={rootRef}>
      <Masthead title={title} sub="Vehicle Details" dealer={dealer} logo={view.header?.dealerLogoUrl} tel={dealerTel} phone={dc?.phone ?? view.footer?.dealerPhone} onClose={onClose} />
      <div className="mpo-wrap mpa-wrap">
        <div className="mpo-crumbs">
          <button type="button" className="mpa-back" aria-label="Back" onClick={onClose}><ArrowLeft size={20} {...I} /></button>
          <span>{title}</span><span aria-hidden="true">/</span><b aria-current="page">Vehicle Details</b>
          <span className="mpa-utils">
            {view.header?.actions.includes('share') && <button type="button" onClick={share}><Share2 size={17} {...I} />Share</button>}
            <button type="button" onClick={() => window.print()}><Printer size={17} {...I} />Print</button>
          </span>
        </div>
        {av && !av.purchasable && (
          <div role="status" data-mp-availability={av.disposition} className="mpo-avail"><b>{av.label}</b><p>{av.message}</p>{av.asOfDisplay && <p>As of {av.asOfDisplay}</p>}</div>
        )}
        <div className="mpa-hero" data-mp-section="hero">
          {hero && (
            <div className="mpa-gal"><Gallery g={hero.gallery} title={hero.identity.title} horizontal fill /></div>
          )}
          {hero && idn && (
            <div className="mpa-id">
              <div className="mpa-idt" data-mp-region="identity">
              <div className="mpa-badges">
                <span className="mpo-chip" data-mp-condition>{idn.conditionLabel}</span>
                {hero.verifiedCard?.badge && <span className="mpa-cert" data-mp-verified={hero.verifiedCard.allVerified ? 'all' : 'partial'}>{hero.verifiedCard.allVerified && <Dot ok />}{hero.verifiedCard.badge}</span>}
              </div>
              <h1 className="mpa-h1">{idn.title}</h1>
              {idn.vin && <p className="mpa-vin"><CopyVin vin={idn.vin} />{stockOf(view) && <span data-mp-stock> | Stock {stockOf(view)}</span>}</p>}
              {facts.length > 0 && <ul className="mpa-facts">{facts.map((f) => <li key={f}>{factIcon(f)}<span>{f}</span></li>)}</ul>}
              {(extColor || intColor) && (
                <p className="mpa-colors">
                  {extColor && <span><i className="sw" aria-hidden="true" />{extColor}</span>}
                  {intColor && <span><i className="sw dk" aria-hidden="true" />{intColor} Interior</span>}
                </p>
              )}
              </div>
              <div className="mpa-acts" data-mp-region="primary-actions">
              <div className="mpa-cta">
                <Btn k="test_drive" cls="p" icon={<Calendar size={20} {...I} />} trail={<ArrowRight size={20} {...I} />} />
                {dealerTel && <a className="mpo-btn f mpa-call" href={`tel:${dealerTel}`} data-mp-action="call_dealer"><Phone size={20} {...I} />Call Dealer</a>}
              </div>
              <div className="mpa-cta3">
                <Btn k="value_trade" cls="f" icon={<ArrowLeftRight size={20} {...I} />} />
                <Btn k="ask_question" cls="f" icon={<MessageCircle size={20} {...I} />} />
                <Btn k="reserve" cls="f" icon={<Hold size={20} />} />
              </div>
              </div>
            </div>
          )}
          {ac && !priceShown && ac.payment.state === 'off' && notes.price && (
            <section className="mpo-price mpa-price nopr" id="mp-action-center" data-mp-section="actionCenter" data-mp-region="pricing" aria-label={ac.heading}>
              <p className="mpo-eyebrow">{ac.heading}</p>
              <p className="mpo-note" data-mp-price-note>{notes.price}</p>
            </section>
          )}
          {ac && (priceShown || ac.payment.state !== 'off') && (
            <section className={`mpo-price mpa-price${priceShown ? '' : ' nopr'}`} id="mp-action-center" data-mp-section="actionCenter" data-mp-region="pricing" aria-label={ac.heading}>
              {priceShown ? <PriceBody ac={ac} mi={mi} top="save" /> : <p className="mpo-eyebrow">{ac.heading}</p>}
              {priceShown && <PriceProof pp={view.priceProof} taxNote={ac.taxNote} />}
              {ac.payment.state === 'available' && ac.payment.monthly && <div className="mpo-pay" data-mp-payment="available"><b>{ac.payment.monthly.display}</b> /mo est.{ac.payment.assumptions && <p className="mpo-note">{ac.payment.assumptions}</p>}{ac.payment.disclaimer && <p className="mpo-note">{ac.payment.disclaimer}</p>}</div>}
              {ac.payment.state === 'unavailable' && ac.payment.unavailableMessage && <p className="mpo-note" data-mp-payment="unavailable">{ac.payment.unavailableMessage}</p>}
              {ac.taxNote && priceShown && <p className="mpo-note">{ac.taxNote}</p>}
              {byKey('build_payment') && <div className="mpo-btns"><Btn k="build_payment" cls="f" icon={<Tag size={18} {...I} />} /></div>}
            </section>
          )}
        </div>

        {showMid && (
          <div className="mpa-mid" style={{ gridTemplateColumns: cols(midCols) }}>
            {(pp || marketRange) && mi && (
              <Card id="marketRange" region="market-range" label="Market Value Range">
                <CT icon={<ChartNoAxesColumnIncreasing {...I} />}>Market Value Range</CT>
                {mi.sample?.count != null ? <p className="mpo-sub">{mi.sample.label}: {mi.sample.count} {mi.sample.caption}</p> : null}
                {mi.unavailable ? <p className="mpo-none">{mi.unavailableMessage ?? 'Market comparison is not available.'}</p> : (
                  <>
                    <div className="mpa-range">
                      <div><b>{marketRange?.low.display ?? pp?.lowLabel}</b><span>Low</span></div>
                      {pp && ac && ac.price.mode !== 'last_advertised' && ac.price.total
                        ? <div className="mid"><b>{ac.price.total.display}</b><span>{pp.label}</span></div>
                        : marketRange?.average && <div className="mid"><b>{marketRange.average.display}</b><span>Estimated market value</span></div>}
                      <div><b>{marketRange?.high.display ?? pp?.highLabel}</b><span>High</span></div>
                    </div>
                    {pp && <div className="mpa-gauge" data-mp-position>
                      <div className="trk">
                        <span className="mpo-mark" role="img" aria-label={pp.label} style={{ left: `${Math.max(0, Math.min(1, pp.fraction)) * 100}%` }} />
                      </div>
                    </div>}
                    {assessment ? <div className="mpa-aligned" data-marketpass-indicator={assessment.priceFairness.name} data-state={assessment.priceFairness.state}><b>{assessment.priceFairness.label}</b><span>{firstSentence(assessment.priceFairness.explanation)}</span></div> : mi.vsMarket && <div className={`mpa-aligned${mi.vsMarket.tone === 'positive' ? ' pos' : ''}`} data-mp-diff={mi.vsMarket.tone}><b>{mi.vsMarket.display}</b><span>{mi.vsMarket.caption}{mc?.diffPercent != null ? ` (${mc.diffPercent}%)` : ''}</span></div>}
                  </>
                )}
              </Card>
            )}
            {cmpOn && sv && (
              <Card id="similarVehicles" region="comparables" label="Comparable Vehicles" className="mpa-cmpcard">
                <CT icon={<Car {...I} />} extra={<> <small>({cmpRows.length} of {sv.count})</small></>}>Comparable Vehicles</CT>
                <div className="mpa-cmp" ref={cmpRef}>
                  {cmpRows.map((c) => (
                    <article className="mpa-cv" key={c.ref} data-mp-similar onClick={() => track('marketpass_comparable', { ref: c.ref })}>
                      <div className={`im${c.image ? ' mp-fill' : ''}`} style={fillBg(c.image)}>{c.image && <img src={c.image} alt={c.title} loading="lazy" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}</div>
                      <div className="tx"><b><OfferLink href={c.href}>{c.title}{c.trim ? ` ${c.trim}` : ''}</OfferLink></b><span>{c.detailLine}</span></div>
                      <div className="pr"><b>{c.price?.display}</b><small>{c.priceDeltaLabel} {c.matchLabel}</small></div>
                    </article>
                  ))}
                </div>
              </Card>
            )}
            {(dc || adv) && (
              <Card id="dealerAdvisor" region="advisor" label="Dealer and advisor" className="mpa-dealer">
                {dc && (
                  <div className="mpa-dl">
                    {view.whyBuy?.storefrontImageUrl && <img src={view.whyBuy.storefrontImageUrl} alt="" loading="lazy" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}
                    <div>
                      <h2>{dc.name}</h2>
                      {dc.address && <p><MapPin size={17} {...I} />{dc.address}</p>}
                      {dc.phone && <p><Phone size={17} {...I} /><a href={`tel:${dealerTel}`}>{dc.phone}</a></p>}
                    </div>
                  </div>
                )}
                {adv && (
                  <div className="mpa-adv" data-mp-advisor>
                    <div className="who">
                      {adv.photo && <img src={adv.photo} alt={adv.name || adv.first} loading="lazy" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />}
                      <div>
                        <b>{adv.first || adv.name}</b>
                        {adv.title && <span>{adv.title}</span>}
                        {adv.available && <em data-mp-available>Available now{dc?.availabilityNote ? ` ${dc.availabilityNote}` : ''}</em>}
                      </div>
                    </div>
                    <div className="act">
                      {adv.phone && <a className="mpo-btn f" href={`tel:${adv.phone}`} data-mp-action="call_advisor"><Phone size={18} {...I} />{adv.callLabel || `Call ${advName}`}</a>}
                      <button type="button" className="mpo-btn f" data-mp-action="text_advisor" onClick={() => onAction('ask')}><MessageCircle size={18} {...I} />{`Text ${advName}`}</button>
                    </div>
                  </div>
                )}
              </Card>
            )}
          </div>
        )}

        {(tiles.length > 0 || lowRow || steps.length > 0) && (
          <div className="mpa-low">
            <div className="mpa-left">
              {tiles.length > 0 && (
                <div className="mpa-vt" data-mp-section="verification" data-mp-region="check-tiles" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }}>
                  {tiles.map((t) => (
                    <button type="button" className="t" key={t.key} data-mp-check={t.key} data-mp-fact={t.fact} data-mp-detail="verification" onClick={() => openReport('verification')}>
                      <span className="ic">{t.icon}</span>
                      <b>{t.name}</b>
                      {t.status && <span className={`st${t.ok ? ' ok' : ''}`}>{t.ok && <Dot ok />}{t.status}</span>}
                      {t.sub && <small>{t.sub}</small>}
                    </button>
                  ))}
                </div>
              )}
              {lowRow && (
                <div className="mpa-3">
                  {eq && featList.length > 0 && (
                    <Card id="features" region="features" label="Key Features and Highlights" className="mpa-feat">
                      <CT icon={<Star {...I} />}>Key Features &amp; Highlights</CT>
                      <div className="g">{featList.map((f) => <div className="mpo-fi" key={f.label}>{featIcon(f.label)}<span>{f.label}</span></div>)}</div>
                      {eqv.count > featList.length && <button type="button" className="mpo-link mpo-all mpa-allf" data-mp-detail="equipment" onClick={() => openReport('equipment')}><ListChecks size={18} {...I} />{`View All ${eqv.count} Features & Equipment`}</button>}
                    </Card>
                  )}
                  {view.specs && view.specs.rows.length > 0 && (
                    <Card id="specs" region="specs" label="Vehicle Summary" className="mpa-sum">
                      <CT icon={<FileText {...I} />}>Vehicle Summary</CT>
                      <dl>{view.specs.rows.slice(0, 8).map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
                    </Card>
                  )}
                  {docItems.length > 0 && (
                    <Card id="documents" region="documents" label="Downloadable Documents" className="mpa-docs">
                      <CT icon={<FileText {...I} />}>Downloadable Documents</CT>
                      <ul>
                        {docItems.slice(0, 4).map((l) => <li key={l.key}><a data-mp-action={l.key === 'window-sticker' ? 'documents' : undefined} data-mp-doc={l.key} href={l.url} target="_blank" rel="noopener noreferrer" onClick={() => track('marketpass_document', { doc: l.key })}><FileText size={20} {...I} /><span>{l.title}</span><Download size={20} {...I} /></a></li>)}
                      </ul>
                      <button type="button" className="mpo-link" data-mp-detail="report" onClick={() => openReport(assessment ? 'assessment' : 'verification')}>Full vehicle report<ChevronRight size={18} {...I} /></button>
                    </Card>
                  )}
                </div>
              )}
            </div>
            {steps.length > 0 && (
              <aside className="mpa-next" data-mp-section="nextSteps" data-mp-region="next-steps" aria-label="Next Steps">
                <h2><Flag size={22} {...I} />Next Steps</h2>
                <ol>
                  {steps.map((x, i) => (
                    <li key={x.a.key}><button type="button" data-mp-action={x.a.key} onClick={x.go}><span className="n">{i + 1}</span><span className="tx"><b>{x.a.label}</b>{STEP_SUB[x.a.key] && <small>{STEP_SUB[x.a.key]!(hero?.identity.title ?? '')}</small>}</span><ChevronRight size={20} {...I} /></button></li>
                  ))}
                </ol>
              </aside>
            )}
          </div>
        )}
        {assessment && <div className="mpa-ass"><AssessmentCard mp={assessment} onDetails={() => openReport('assessment')} /></div>}
        {(view.footer || ac) && (
          <footer className="mpo-footer" data-mp-section="footer">
            {ac && <span className="privacy">{ac.privacyNote}</span>}
            {view.footer?.helpLine && (dealerTel ? <a href={`tel:${dealerTel}`} style={{ color: 'var(--orange-text)', fontWeight: 700, textDecoration: 'none' }}>{view.footer.helpLine}</a> : <span>{view.footer.helpLine}</span>)}
            {view.footer?.offeredBy && <span>{view.footer.offeredBy}</span>}
            {view.footer && view.footer.links.length > 0 && <nav aria-label="Legal">{view.footer.links.map((l) => <a key={l.path} href={l.path}>{l.label}</a>)}</nav>}
          </footer>
        )}
      </div>
      {report}
    </div>
  )
}
