import { Link, Route, Routes, useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { PageBody, PageHeader } from "@/components/product";
import { Button } from "@/components/ui/button";
import { SampleBadge } from "@/components/autospyStudio/SampleBadge";
import { day } from "@/components/autospyStudio/format";
import { useStudioStore } from "./studioStore";
import StudioWizard from "./StudioWizard";
import { DealerPreview } from "./DealerPreview";
import StudioSetupRequests from "./StudioSetupRequests";

export default function StudioRoutes() {
  return (
    <Routes>
      <Route index element={<DemoLibrary />} />
      <Route path="setup-requests" element={<StudioSetupRequests />} />
      <Route path="demos/:demoId/preview/*" element={<DealerPreview />} />
      <Route path="demos/:demoId/:step?" element={<StudioWizard />} />
    </Routes>
  );
}

function DemoLibrary() {
  const { demos, create, base } = useStudioStore();
  const navigate = useNavigate();
  return (
    <PageBody width="wide">
      <PageHeader
        scope="Platform · auto(SPY)"
        title="Demo Studio"
        description="Build a private AutoSpy demo for a prospect dealer from one immutable snapshot."
        meta={<SampleBadge />}
        actions={<><Button variant="outline" asChild><Link to={`${base}/setup-requests`}>Setup requests</Link></Button><Button onClick={() => navigate(`${base}/demos/${create()}/dealer`)} className="h-10 gap-2"><Plus className="h-5 w-5" aria-hidden="true" />New demo</Button></>}
      />
      <section aria-labelledby="library-h" className="rounded-2xl border border-adm-border bg-adm-surface">
        <h2 id="library-h" className="border-b border-adm-divider px-5 py-3 text-[15px] font-semibold">Demo library</h2>
        <ul className="divide-y divide-adm-divider">
          {demos.map((d) => {
            const status = d.snapshot ? "Generated" : d.generation.kind === "failed" ? "Output failed" : d.dealer ? "In progress" : "New";
            return (
              <li key={d.id}>
                <Link to={`${base}/demos/${d.id}/${d.snapshot ? "review" : d.dealer ? "competitors" : "dealer"}`} className="flex items-center gap-4 px-5 py-4 hover:bg-adm-workspace focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-adm-primary">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold">{d.dealer?.name ?? "Untitled demo"}</span>
                    <span className="block text-[13px] text-adm-muted">{d.dealer ? `${d.dealer.oem} · ${d.competitorIds.length} competitors · ${d.vins.length} vehicles` : "No dealer chosen"}</span>
                  </span>
                  <span className="text-[13px] text-adm-muted tabular-nums">{day(d.updatedAt)}</span>
                  <span className="w-[120px] text-right text-[13px] font-semibold">{status}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </PageBody>
  );
}
