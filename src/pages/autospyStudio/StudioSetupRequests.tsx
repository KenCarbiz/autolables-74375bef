import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PageBody, PageHeader } from "@/components/product";
import { Button } from "@/components/ui/button";
import { when } from "@/components/autospyStudio/format";
import type { StudioOnboardingQueueItem } from "@/lib/autospyStudio/onboardingQueue";
import { useStudioSource } from "./studioSource";
import { useStudioStore } from "./studioStore";

/** Global private review queue remains discoverable after an unsaved local draft is closed. */
export default function StudioSetupRequests() {
  const source = useStudioSource();
  const { base } = useStudioStore();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ source: typeof source; items: StudioOnboardingQueueItem[]; error: string | null } | null>(null);
  useEffect(() => {
    let active = true;
    setState(null);
    const timeout = setTimeout(() => { if (active) { active = false; setState({ source, items: [], error: "The request list timed out. Try refreshing it." }); } }, 15_000);
    source.listOnboardingRequests().then(result => {
      if (!active) return;
      active = false; clearTimeout(timeout);
      setState({ source, items: result.ok ? result.requests : [], error: result.ok ? null : "Setup requests are unavailable. Check the intake deployment and your platform access." });
    }, () => { if (active) { active = false; clearTimeout(timeout); setState({ source, items: [], error: "Setup requests are unavailable. Try refreshing the list." }); } });
    return () => { active = false; clearTimeout(timeout); };
  }, [source, attempt]);
  const current = state?.source === source ? state : null;
  return <PageBody width="wide">
    <PageHeader scope="Platform · AutoSpy" title="Dealership setup requests" description="Review the latest 50 requests across your private demos. Verify the person and dealership before using the existing administrator account setup flow." actions={<Button variant="outline" onClick={() => setAttempt(n => n + 1)}>Refresh requests</Button>} />
    <p className="mb-4 text-sm text-adm-muted">An existing AutoLabels dealership keeps its current account, physical store, and inventory connection. A request does not activate AutoSpy.</p>
    {!current ? <p role="status">Loading requests…</p> : current.error ? <p role="alert">{current.error}</p> : current.items.length === 0 ? <p>No setup requests yet.</p> : <ul className="divide-y divide-adm-divider rounded-xl border border-adm-border bg-adm-surface">
      {current.items.map(item => <li key={item.requestId} className="flex min-w-0 flex-col gap-2 p-4">
        <p className="break-words text-lg font-semibold">{item.dealerName}</p>
        <p className="break-words text-sm">{item.contactName} · {item.role}</p>
        <p className="break-all text-sm">{item.email}</p>
        <p className="text-sm text-adm-muted">{when(item.submittedAt)} · Verification pending{item.sample ? " · From a sample demo" : ""}</p>
      </li>)}
    </ul>}
    <Link to={base} className="mt-6 inline-flex min-h-11 items-center font-semibold text-adm-primary underline">Return to Demo Studio</Link>
  </PageBody>;
}
