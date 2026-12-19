import { LegalFooterLinks } from "./LegalPage";

export default function PublicLegalFooter({ className = "", dark = false }: { className?: string; dark?: boolean }) {
  return (
    <footer className={`px-4 py-5 text-center text-[11px] leading-relaxed ${dark ? "text-white/60" : "text-slate-500"} ${className}`} data-public-legal-footer>
      <LegalFooterLinks
        className="mx-auto flex max-w-xl flex-wrap justify-center gap-x-4 gap-y-1.5"
        linkClassName={dark ? "hover:text-white" : "hover:text-slate-800"}
      />
      <p className="mt-2">AutoLabels.io is operated by AutoCurb LLC.</p>
    </footer>
  );
}
