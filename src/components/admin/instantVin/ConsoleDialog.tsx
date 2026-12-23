import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { ICON } from "@/components/admin/v2/primitives";
import { cn } from "@/lib/utils";

// The console's modal. Rendered into document.body so no spaced container can
// offset the overlay (a sibling margin left an undimmed, clickable strip above
// the stop confirmation), with a 44px close button that never shrinks. Escape
// closes, focus is trapped while open and returns to the launcher after.
export function ConsoleDialog({ title, subtitle, onClose, footer, children, className, testId }: {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
  className?: string;
  testId?: string;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const launcher = useRef<Element | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const titleId = useId();

  useEffect(() => {
    launcher.current = document.activeElement;
    const first = panel.current?.querySelector<HTMLElement>("input, select, textarea, button:not([data-dialog-close]), [href], [tabindex]:not([tabindex='-1'])");
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close.current(); return; }
      if (e.key !== "Tab" || !panel.current) return;
      const nodes = Array.from(panel.current.querySelectorAll<HTMLElement>("button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])"));
      if (!nodes.length) return;
      const firstNode = nodes[0];
      const lastNode = nodes[nodes.length - 1];
      if (e.shiftKey && document.activeElement === firstNode) { e.preventDefault(); lastNode.focus(); }
      else if (!e.shiftKey && document.activeElement === lastNode) { e.preventDefault(); firstNode.focus(); }
    };
    document.addEventListener("keydown", onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      const back = launcher.current as HTMLElement | null;
      if (back && typeof back.focus === "function") back.focus();
    };
  }, []);

  return createPortal(
    <div
      className="fixed inset-0 z-50 m-0 flex items-center justify-center bg-[#0B1526]/50 p-4 sm:p-6"
      data-testid="ivadmin-overlay"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-testid={testId}
        className={cn("flex max-h-[calc(100dvh-32px)] w-full max-w-[640px] flex-col rounded-[8px] border border-adm-border bg-adm-surface text-adm-ink shadow-xl sm:max-h-[calc(100dvh-48px)]", className)}
      >
        <header className="flex items-start justify-between gap-3 border-b border-adm-border px-5 pb-4 pt-5 sm:px-6">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-[20px] font-bold leading-[28px] [overflow-wrap:anywhere]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[13px] leading-[18px] text-adm-muted">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            data-dialog-close
            className="-mr-2 -mt-1.5 inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-md text-adm-muted hover:bg-adm-workspace focus-visible:outline focus-visible:outline-2 focus-visible:outline-adm-primary"
          >
            <X className={ICON.button} aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">{children}</div>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-adm-border bg-adm-surface px-5 py-4 sm:px-6">{footer}</footer>
      </div>
    </div>,
    document.body,
  );
}
