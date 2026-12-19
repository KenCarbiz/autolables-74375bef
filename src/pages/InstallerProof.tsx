import { useState, useRef, useEffect } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { AlertTriangle, Camera, Check, Loader2 } from "lucide-react";
import SignaturePad from "@/components/addendum/SignaturePad";
import { fetchClientIp } from "@/lib/esign";

// Public installer proof-of-installation page. The detail shop / vendor
// scans the QR on the car, identifies themselves, confirms what protection
// they installed and when, and attaches a photo of the equipment on the
// vehicle. The token resolves the vehicle (and its tenant) server-side via
// record_install_proof, so the installer never needs a dealer login.
// Fail closed: there is no fallback RPC. The server checks the catalog
// product, the uploaded photo, the signature and the time in one call.

type CatalogItem = { id: string; name: string };

const toLocalInput = (d: Date) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);

const InstallerProof = () => {
  const { token } = useParams<{ token: string }>();
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [installerName, setInstallerName] = useState("");
  const [company, setCompany] = useState("");
  const [catalog, setCatalog] = useState<CatalogItem[] | null>(null);
  const [catalogError, setCatalogError] = useState(false);
  const [productId, setProductId] = useState("");
  const [installedAt, setInstalledAt] = useState(() => toLocalInput(new Date()));
  const [notes, setNotes] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string>("");
  const [sig, setSig] = useState<{ data: string; type: "draw" | "type" }>({ data: "", type: "draw" });
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!token) { setCatalogError(true); return; }
    let live = true;
    (async () => {
      const { data, error } = await (supabase as any).rpc("install_token_catalog", { _install_token: token });
      if (!live) return;
      if (error || !Array.isArray(data)) { setCatalogError(true); return; }
      setCatalog(data as CatalogItem[]);
    })();
    return () => { live = false; };
  }, [token]);

  const productName = catalog?.find((c) => c.id === productId)?.name || "";

  const onPickPhoto = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setPhotoFile(f);
    setPhotoPreview(URL.createObjectURL(f));
  };

  const submit = async () => {
    if (!token) { toast.error("Invalid install link."); return; }
    if (!installerName.trim()) { toast.error("Please enter your name."); return; }
    if (!productId) { toast.error("Please choose what you installed."); return; }
    const installedDate = new Date(installedAt);
    if (Number.isNaN(installedDate.getTime())) { toast.error("Please enter when you installed it."); return; }
    if (installedDate.getTime() > Date.now() + 5 * 60_000) { toast.error("The install time can't be in the future."); return; }
    // A verifiable proof needs BOTH a photo and a signature.
    if (!photoFile) { toast.error("A photo of the installed equipment is required."); return; }
    if (!sig.data) { toast.error("Please sign to certify this installation."); return; }
    setSubmitting(true);

    const safe = photoFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
    const photoPath = `${token}/${Date.now()}-${safe}`;
    const { error: upErr } = await supabase.storage
      .from("install-proofs")
      .upload(photoPath, photoFile, { upsert: false });
    if (upErr) { setSubmitting(false); toast.error("Photo upload failed. Nothing was recorded; please retry."); return; }

    const installerIp = await fetchClientIp().catch(() => null);

    const { error } = await (supabase as any).rpc("record_install_proof", {
      _install_token: token,
      _product_id: productId,
      _product_name: productName,
      _installer_name: installerName.trim(),
      _installer_company: company.trim() || null,
      _installed_at: installedDate.toISOString(),
      _photo_path: photoPath,
      _notes: notes.trim() || null,
      _installer_signature_data: sig.data,
      _installer_signature_type: sig.type,
      _installer_ip: installerIp,
    });

    setSubmitting(false);
    if (error) {
      toast.error("Nothing was recorded. Check the link and try again.");
      return;
    }
    setSubmitted(true);
  };

  if (catalogError) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="max-w-sm text-center">
          <div className="w-14 h-14 mx-auto rounded-full bg-amber-100 text-amber-700 flex items-center justify-center">
            <AlertTriangle className="w-7 h-7" strokeWidth={2.25} />
          </div>
          <h1 className="mt-4 text-2xl font-black font-display tracking-tight text-foreground">This install link can't be used</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            The link is invalid or the dealer's product list could not be loaded. Ask the dealership for a new link.
          </p>
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="max-w-sm text-center">
          <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
            <Check className="w-7 h-7" strokeWidth={2.5} />
          </div>
          <h1 className="mt-4 text-2xl font-black font-display tracking-tight text-foreground">Installation recorded</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            Thank you. The dealer has a time-stamped record with your photo and signature that
            {" "}{productName} was installed.
          </p>
          <p className="mt-6 text-[10px] font-mono uppercase tracking-wider text-muted-foreground">You can close this page.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-muted">
      <div className="max-w-md mx-auto px-5 py-8 space-y-5">
        <div>
          <p className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground font-semibold">Installer verification</p>
          <h1 className="mt-1 text-3xl font-black font-display tracking-[-0.02em] text-foreground">
            Confirm your installation
          </h1>
          <p className="mt-2 text-[13px] text-muted-foreground">
            Record what you installed on this vehicle, when, and a photo of the equipment in place.
          </p>
        </div>

        <div className="rounded-2xl border border-border bg-white p-5 space-y-4">
          <Field label="Your name">
            <input value={installerName} onChange={(e) => setInstallerName(e.target.value)} placeholder="Full name"
              className="w-full h-12 border-2 border-border rounded-xl px-4 text-base bg-white text-foreground" />
          </Field>
          <Field label="Company / shop">
            <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="e.g. ProShield Detail"
              className="w-full h-12 border-2 border-border rounded-xl px-4 text-base bg-white text-foreground" />
          </Field>
          <Field label="What did you install?">
            {catalog === null ? (
              <div className="h-12 rounded-xl border-2 border-border px-4 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-5 h-5 animate-spin" /> Loading the dealer's products
              </div>
            ) : catalog.length === 0 ? (
              <p className="text-sm text-muted-foreground">The dealer has no products set up for install proof. Ask the dealership to add them.</p>
            ) : (
              <select value={productId} onChange={(e) => setProductId(e.target.value)} aria-label="Product installed"
                className="w-full h-12 border-2 border-border rounded-xl px-4 text-base bg-white text-foreground">
                <option value="">Choose the product</option>
                {catalog.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            )}
          </Field>
          <Field label="Installed on">
            <input type="datetime-local" value={installedAt} max={toLocalInput(new Date())} onChange={(e) => setInstalledAt(e.target.value)}
              className="w-full h-12 border-2 border-border rounded-xl px-4 text-base bg-white text-foreground" />
          </Field>

          <Field label="Photo of the equipment on the vehicle">
            <input ref={fileRef} type="file" accept="image/*" capture="environment" onChange={onPickPhoto} className="hidden" />
            {photoPreview ? (
              <button onClick={() => fileRef.current?.click()} className="block w-full rounded-xl overflow-hidden border-2 border-border">
                <img src={photoPreview} alt="Install" className="w-full h-44 object-cover" />
              </button>
            ) : (
              <button onClick={() => fileRef.current?.click()}
                className="w-full h-32 rounded-xl border-2 border-dashed border-border flex flex-col items-center justify-center gap-1.5 text-muted-foreground">
                <Camera className="w-6 h-6" />
                <span className="text-sm font-semibold">Take or upload a photo</span>
              </button>
            )}
          </Field>

          <Field label="Notes (optional)">
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Anything worth recording"
              className="w-full rounded-xl border-2 border-border px-4 py-2.5 text-sm bg-white text-foreground" />
          </Field>

          <SignaturePad
            label="Installer signature"
            subtitle="Sign to certify you installed this on the vehicle"
            value={sig.data}
            type={sig.type}
            onChange={(data, type) => setSig({ data, type })}
          />
        </div>

        <button onClick={submit} disabled={submitting || !catalog?.length}
          className="w-full h-14 rounded-2xl bg-slate-950 text-white font-display font-bold text-lg disabled:opacity-50 inline-flex items-center justify-center gap-2">
          {submitting ? <><Loader2 className="w-5 h-5 animate-spin" /> Recording…</> : "Record installation"}
        </button>
        <p className="text-center text-[10px] font-mono uppercase tracking-wider text-muted-foreground">
          Time-stamped and stored as proof of installation
        </p>
      </div>
    </div>
  );
};

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div>
    <label className="block text-[11px] font-bold uppercase tracking-wider text-muted-foreground mb-1.5">{label}</label>
    {children}
  </div>
);

export default InstallerProof;
