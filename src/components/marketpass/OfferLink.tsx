import type { ReactNode } from "react";

export function OfferLink({ href, children }: { href?: string; children: ReactNode }) {
  return href && /^\/v\/[\w-]+$/.test(href) ? <a href={href}>{children}</a> : <>{children}</>;
}
