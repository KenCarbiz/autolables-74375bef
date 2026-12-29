import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { BadgeCheck, Camera, CircleAlert, Clock } from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import { useEntitlements } from "@/hooks/useEntitlements";
import { hasDealerCapability } from "@/lib/permissions/dealerRoleCapabilities";
import { REVIEW_REASON_MAX, reviewInstallProof, reviewStateOf, type ReviewDecision, type ReviewState } from "@/lib/lifecycle/installReview";

// Dealer-side view of vendor/detail-shop install proofs for a VIN. Photos
// live in the private install-proofs bucket, so each is fetched through a
// short-lived signed URL. Renders nothing when there are no proofs.

interface Proof {
  id: string;
  product_name: string | null;
  installer_name: string | null;
  installer_company: string | null;
  installed_at: string | null;
  photo_path: string | null;
  notes: string | null;
  created_at: string;
  review_state?: string | null;
  review_reason?: string | null;
  reviewed_at?: string | null;
}

const fmt = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, {
        month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
      })
    : "—";

export const InstallProofList = ({ vin }: { vin: string }) => {
  const [proofs, setProofs] = useState<Proof[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const { member } = useEntitlements();
  const { isAdmin } = useAuth();
  const canReview = hasDealerCapability(member?.role, "can_approve_service_work", isAdmin);

  useEffect(() => {
    if (!vin) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      const base = "id,product_name,installer_name,installer_company,installed_at,photo_path,notes,created_at";
      const query = (cols: string) => (supabase as any)
        .from("install_proofs").select(cols).eq("vehicle_vin", vin).order("created_at", { ascending: false });
      const withReview = await query(`${base},review_state,review_reason,reviewed_at`);
      const data = withReview.error ? (await query(base)).data : withReview.data;
      const rows = (data as Proof[]) || [];
      if (cancelled) return;
      setProofs(rows);
      const map: Record<string, string> = {};
      await Promise.all(
        rows
          .filter((r) => r.photo_path)
          .map(async (r) => {
            const { data: signed } = await supabase.storage
              .from("install-proofs")
              .createSignedUrl(r.photo_path as string, 3600);
            if (signed?.signedUrl) map[r.id] = signed.signedUrl;
          }),
      );
      if (!cancelled) {
        setUrls(map);
        setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [vin, reload]);

  if (loading) {
    return (
      <div className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
        Loading installer proofs…
      </div>
    );
  }
  if (proofs.length === 0) return null;

  return (
    <div className="rounded-xl border border-border bg-card overflow-hidden">
      <div className="px-4 py-2.5 border-b border-border flex items-center gap-2">
        <BadgeCheck className="w-4 h-4 text-emerald-600" />
        <p className="text-body-sm font-semibold text-foreground">Installer proof of installation</p>
        <span className="text-caption text-muted-foreground">· {proofs.length}</span>
      </div>
      <div className="divide-y divide-border">
        {proofs.map((p) => (
          <div key={p.id} className="p-4 flex gap-3">
            {urls[p.id] ? (
              <a href={urls[p.id]} target="_blank" rel="noreferrer" className="flex-shrink-0">
                <img src={urls[p.id]} alt="Installed equipment" className="w-16 h-16 rounded-lg object-cover border border-border" />
              </a>
            ) : p.photo_path ? (
              <div className="w-16 h-16 rounded-lg bg-muted flex items-center justify-center flex-shrink-0">
                <Camera className="w-5 h-5 text-muted-foreground" />
              </div>
            ) : null}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-foreground">{p.product_name || "Installed equipment"}</p>
              <p className="text-caption text-muted-foreground">
                Submitted by {p.installer_name || "installer"}{p.installer_company ? ` · ${p.installer_company}` : ""}
              </p>
              <p className="text-caption text-muted-foreground">Installed {fmt(p.installed_at)}</p>
              {p.notes && <p className="text-caption text-foreground mt-1">{p.notes}</p>}
              <ReviewLine proof={p} canReview={canReview} onReviewed={() => setReload((n) => n + 1)} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const STATE_VIEW: Record<ReviewState, { label: string; cls: string; Icon: typeof Clock }> = {
  pending: { label: "Waiting for review", cls: "text-amber-700", Icon: Clock },
  verified: { label: "Verified", cls: "text-emerald-700", Icon: BadgeCheck },
  rejected: { label: "Rejected", cls: "text-red-700", Icon: CircleAlert },
};

function ReviewLine({ proof, canReview, onReviewed }: { proof: Proof; canReview: boolean; onReviewed: () => void }) {
  const state = reviewStateOf(proof.review_state);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { label, cls, Icon } = STATE_VIEW[state];

  const decide = async (decision: ReviewDecision) => {
    setBusy(true);
    setError(null);
    const res = await reviewInstallProof(proof.id, decision, reason);
    setBusy(false);
    if (!res.ok) { setError(res.reason); return; }
    setRejecting(false);
    onReviewed();
  };

  return (
    <div className="mt-2 space-y-2">
      <p className={`inline-flex items-center gap-1.5 text-caption font-semibold ${cls}`}>
        <Icon className="w-5 h-5" /> {label}
        {state === "rejected" && proof.review_reason ? <span className="font-normal text-foreground">· {proof.review_reason}</span> : null}
      </p>
      {state === "pending" && canReview && !rejecting && (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => decide("verify")}
            className="text-xs font-semibold px-3 h-8 rounded-lg text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50"
          >
            Verify
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setRejecting(true)}
            className="text-xs font-semibold px-3 h-8 rounded-lg border border-border hover:bg-muted disabled:opacity-50"
          >
            Reject
          </button>
        </div>
      )}
      {rejecting && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void decide("reject"); }}>
          <label className="block text-caption font-semibold text-foreground" htmlFor={`reject-${proof.id}`}>Why is this proof rejected?</label>
          <textarea
            id={`reject-${proof.id}`}
            value={reason}
            maxLength={REVIEW_REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-lg border border-border bg-background p-2 text-sm"
            rows={2}
          />
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !reason.trim()} className="text-xs font-semibold px-3 h-8 rounded-lg text-white bg-red-600 hover:bg-red-700 disabled:opacity-50">
              Reject proof
            </button>
            <button type="button" disabled={busy} onClick={() => { setRejecting(false); setError(null); }} className="text-xs font-semibold px-3 h-8 rounded-lg border border-border hover:bg-muted">
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && <p role="alert" className="text-caption text-destructive">{error}</p>}
    </div>
  );
}

export default InstallProofList;
