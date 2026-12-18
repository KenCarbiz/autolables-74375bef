import { cn } from "@/lib/utils";

export const SampleBadge = ({ className, tone = "admin" }: { className?: string; tone?: "admin" | "editorial" }) => (
  <span
    className={cn(
      "inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-semibold leading-[18px] uppercase tracking-[0.04em]",
      tone === "admin" ? "bg-adm-warning-bg text-adm-warning" : "bg-[#F3EBDD] text-[#7A5A2B]",
      className,
    )}
  >
    Sample data
  </span>
);
