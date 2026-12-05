/* Script scrolls are smooth only for a customer who has not asked the system
 * for reduced motion: the stylesheets' scroll-behavior rules do not reach a
 * scrollIntoView or scrollTo that names its own behaviour. */
export function scrollMotion(): ScrollBehavior {
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
}
