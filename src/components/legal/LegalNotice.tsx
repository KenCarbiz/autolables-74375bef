import { LEGAL_LINKS } from "./legalLinks";

const byPath = (p: string) => LEGAL_LINKS.find((l) => l.path === p)!;

export default function LegalNotice({ sms = false, className = "text-[11px] text-slate-400 text-center mt-2 leading-snug" }: { sms?: boolean; className?: string }) {
  const links = [byPath("/privacy"), byPath("/terms"), ...(sms ? [byPath("/sms-terms")] : []), byPath("/privacy-choices")];
  return (
    <p className={className} data-legal-notice>
      {"See our "}
      {links.map((l, i) => (
        <span key={l.path}>
          {i > 0 ? (i === links.length - 1 ? ", and " : ", ") : ""}
          <a href={l.path} className="underline underline-offset-2">{l.label}</a>
        </span>
      ))}
      .
    </p>
  );
}
