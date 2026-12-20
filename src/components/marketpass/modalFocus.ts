import { useEffect, useRef, type RefObject } from 'react'

/* THE ROOM'S MODALS TAKE THE KEYBOARD (WAI-ARIA dialog pattern). On open the
 * sheet's own title (or its first control) takes focus, everything outside the
 * sheet is made inert so Tab cannot reach the page behind it, Tab and Shift+Tab
 * wrap inside the sheet, Escape closes the top sheet only, and on close focus
 * goes back to the control that opened it. One stack, so a sheet opened over
 * MarketPASS owns the keyboard until it closes and MarketPASS then has it back.
 *
 * The dialog's own backdrop stays live (data-dialog-backdrop): inert would also
 * stop the tap outside the sheet that closes it. */

type Entry = { el: HTMLElement; escape: () => boolean }
const stack: Entry[] = []

const TABBABLE = 'a[href], area[href], button, input:not([type=hidden]), select, textarea, iframe, summary, audio[controls], video[controls], [contenteditable]:not([contenteditable=false]), [tabindex]'
const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT', 'TITLE'])

function tabbables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(TABBABLE)].filter((el) =>
    el.tabIndex >= 0 && !el.matches(':disabled') && !el.closest('[inert]')
    && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden')
}

/* Safari does not focus a button on click, so the control that opened a sheet
 * is not always document.activeElement; the last activated control is kept
 * here as the fallback. Modality is kept for the title's focus ring: Chromium
 * matches :focus-visible on a script-focused title even after a tap, so a
 * title focused after a tap is marked quiet and draws none; after a key press
 * it draws the ring. */
let lastActivated: { el: HTMLElement; at: number } | null = null
let modality: 'pointer' | 'keyboard' = 'pointer'
/* Focus that leaves a framed document (the window sticker, the passport) goes
 * to the next focusable node after it; with the page inert that is this guard
 * at the end of <body>, which hands focus back to the sheet's first control. */
let guard: HTMLElement | null = null

if (typeof document !== 'undefined') {
  document.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('a[href], button, input, select, textarea, summary, [role=button], [tabindex]:not([tabindex="-1"])') : null
    if (el) lastActivated = { el, at: Date.now() }
  }, true)
  document.addEventListener('pointerdown', () => { modality = 'pointer' }, true)
  document.addEventListener('keydown', (e) => {
    if (!e.metaKey && !e.ctrlKey && !e.altKey) modality = 'keyboard'
    const top = stack[stack.length - 1]
    if (!top) return
    // The top sheet owns Escape: the event goes no further, so a handler
    // registered for the page underneath (App.tsx's, for MarketPASS) never
    // closes that too once React has re-rendered between the two listeners.
    if (e.key === 'Escape') { if (top.escape()) e.stopPropagation(); return }
    if (e.key !== 'Tab') return
    const d = top.el
    const list = tabbables(d)
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!list.length) { e.preventDefault(); focusStart(d); return }
    const first = list[0]
    const last = list[list.length - 1]
    if (!active || !d.contains(active)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return }
    if (e.shiftKey) {
      if (active === first || active === d || (first.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_PRECEDING)) { e.preventDefault(); last.focus() }
    } else if (active === last || ((last.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING) && !last.contains(active))) {
      e.preventDefault(); first.focus()
    }
  }, true)
  // Anything that still lands outside the top sheet (the guard, a node added
  // after it opened, a browser without inert) is brought back in.
  document.addEventListener('focusin', (e) => {
    const top = stack[stack.length - 1]
    if (!top || !(e.target instanceof Node) || top.el.contains(e.target)) return
    const first = e.target === guard ? tabbables(top.el)[0] : null
    if (first) first.focus()
    else focusStart(top.el)
  }, true)
}

function focusStart(d: HTMLElement) {
  const target = d.querySelector<HTMLElement>('[data-dialog-focus]') ?? tabbables(d)[0] ?? d
  if (target === d && !d.hasAttribute('tabindex')) d.setAttribute('tabindex', '-1')
  if (target.tabIndex < 0 && modality === 'pointer') {
    target.setAttribute('data-focus-quiet', '')
    target.addEventListener('blur', () => target.removeAttribute('data-focus-quiet'), { once: true })
  } else target.removeAttribute('data-focus-quiet')
  target.focus({ preventScroll: true })
}

function usable(el: Element | null | undefined, dialog: HTMLElement): el is HTMLElement {
  return el instanceof HTMLElement && el !== document.body && el.isConnected && !dialog.contains(el)
}

function openerOf(dialog: HTMLElement): HTMLElement | null {
  if (usable(document.activeElement, dialog)) return document.activeElement
  const recent = lastActivated && Date.now() - lastActivated.at < 10_000 ? lastActivated.el : null
  return usable(recent, dialog) ? recent : null
}

/* Everything outside the dialog: the siblings of the dialog and of each of its
 * ancestors up to <body>. Only what this call made inert is released again. */
function inertOutside(dialog: HTMLElement): HTMLElement[] {
  const own = dialog.previousElementSibling?.hasAttribute('data-dialog-backdrop') ? dialog.previousElementSibling : null
  const added: HTMLElement[] = []
  for (let node: HTMLElement = dialog; node.parentElement && node !== document.body; node = node.parentElement) {
    for (const sib of node.parentElement.children) {
      if (sib === node || sib === own || sib === guard || !(sib instanceof HTMLElement) || SKIP.has(sib.tagName) || sib.hasAttribute('inert')) continue
      sib.setAttribute('inert', '')
      added.push(sib)
    }
  }
  return added
}

export type ModalFocusOptions = {
  /** Escape on the top sheet. Leave out where a handler of its own closes it. */
  onEscape?: () => void
  /** Where focus returns when the opener is gone or another control is the
   * logical place (the photo viewer returns to the slide it closed on). */
  returnFocus?: () => HTMLElement | null | undefined
}

export function useModalFocus(ref: RefObject<HTMLElement>, open: boolean, opts: ModalFocusOptions = {}) {
  const optsRef = useRef(opts)
  optsRef.current = opts
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const opener = openerOf(dialog)
    const trail: HTMLElement[] = []
    for (let n = opener?.parentElement; n && n !== document.body; n = n.parentElement) trail.push(n)
    const entry: Entry = { el: dialog, escape: () => { const f = optsRef.current.onEscape; if (f) f(); return Boolean(f) } }
    stack.push(entry)
    if (!guard) {
      guard = document.createElement('div')
      guard.tabIndex = 0
      guard.setAttribute('data-focus-guard', '')
      guard.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;overflow:hidden;opacity:0;pointer-events:none'
    }
    document.body.append(guard)
    const added = inertOutside(dialog)
    focusStart(dialog)
    return () => {
      const at = stack.indexOf(entry)
      if (at >= 0) stack.splice(at, 1)
      if (!stack.length) guard?.remove()
      for (const el of added) el.removeAttribute('inert')
      const now = document.activeElement
      if (now && now !== document.body && !dialog.contains(now) && now.isConnected) return
      const back = optsRef.current.returnFocus?.()
        ?? (opener?.isConnected ? opener : null)
        ?? trail.filter((n) => n.isConnected).map((n) => tabbables(n)[0]).find(Boolean)
      back?.focus({ preventScroll: true })
    }
  }, [open])
}
