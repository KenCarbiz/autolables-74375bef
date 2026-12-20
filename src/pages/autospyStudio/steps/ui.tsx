import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export const Panel = ({ title, description, action, children, className, id }: { title: ReactNode; description?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; id?: string }) => (
  <section aria-labelledby={id} className={cn("rounded-2xl border border-adm-border bg-adm-surface", className)}>
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-adm-divider px-5 py-4">
      <div className="min-w-0">
        <h2 id={id} className="text-[16px] font-semibold leading-6">{title}</h2>
        {description && <p className="mt-0.5 text-[13px] leading-5 text-adm-muted">{description}</p>}
      </div>
      {action}
    </header>
    <div className="p-5">{children}</div>
  </section>
);

export const StepFooter = ({ back, next, nextLabel = "Continue", blocked, note }: { back?: string; next?: string; nextLabel?: string; blocked?: string | null; note?: ReactNode }) => (
  <div className="flex flex-col gap-3 border-t border-adm-divider pt-4 sm:flex-row sm:items-center sm:justify-between">
    <div className="text-[13px] text-adm-muted" role="status">{blocked ?? note}</div>
    <div className="flex gap-2">
      {back && <Button asChild variant="outline" className="h-10"><Link to={back}>Back</Link></Button>}
      {next && (blocked ? <Button className="h-10" disabled>{nextLabel}</Button> : <Button asChild className="h-10"><Link to={next}>{nextLabel}</Link></Button>)}
    </div>
  </div>
);

export const Pill = ({ tone, children }: { tone: "ok" | "warn" | "bad" | "info"; children: ReactNode }) => (
  <span className={cn(
    "inline-flex items-center rounded-full px-2 py-0.5 text-[12px] font-semibold leading-[18px]",
    tone === "ok" && "bg-adm-success-bg text-adm-success",
    tone === "warn" && "bg-adm-warning-bg text-adm-warning",
    tone === "bad" && "bg-adm-danger-bg text-adm-danger",
    tone === "info" && "bg-adm-selected text-adm-primary",
  )}>{children}</span>
);
