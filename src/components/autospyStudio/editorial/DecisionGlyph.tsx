import type { SVGProps } from "react";
export type DecisionKind = "Review" | "Hold" | "Feature";

/** One original vector icon family, usable in HTML and report capture. */
export function DecisionGlyph({ kind, ...props }: SVGProps<SVGSVGElement> & { kind: DecisionKind }) {
  return <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" focusable="false" {...props}>
    <circle cx="20" cy="20" r="19" fill="#123F2A" />
    {kind === "Review" && <g stroke="#fff" strokeWidth="2.4" strokeLinecap="round"><circle cx="17" cy="17" r="7.5"/><path d="m22.5 22.5 7 7"/></g>}
    {kind === "Hold" && <g fill="#fff"><rect x="13" y="10" width="5" height="20" rx="1"/><rect x="22" y="10" width="5" height="20" rx="1"/></g>}
    {kind === "Feature" && <path fill="#fff" d="m20 7 3.8 8.4 9.2 1-6.8 6.3 1.8 9.1-8-4.6-8 4.6 1.8-9.1L7 16.4l9.2-1Z"/>}
  </svg>;
}
