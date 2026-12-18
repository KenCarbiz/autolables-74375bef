import { useEffect, useState } from "react";
import { Truck } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RECEIPT_MAX } from "@/lib/lifecycle/handover";

interface Props {
  vehicle: string | null;
  open: boolean;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (receipt: string) => void;
}

export default function HandoverDialog({ vehicle, open, pending, error, onCancel, onConfirm }: Props) {
  const [receipt, setReceipt] = useState("");
  useEffect(() => { if (open) setReceipt(""); }, [open]);
  const ref = receipt.trim();
  const valid = ref.length > 0 && ref.length <= RECEIPT_MAX;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !pending) onCancel(); }}>
      <DialogContent className="rounded-2xl sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="font-display">Record vehicle handover</DialogTitle>
          <DialogDescription>
            {vehicle ? `${vehicle}. ` : ""}The server checks delivery clearance, the customer's signature on the current deal and your role before anything is recorded.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-2"
          onSubmit={(e) => { e.preventDefault(); if (valid && !pending) onConfirm(ref); }}
        >
          <Label htmlFor="handover-receipt">Delivery receipt number</Label>
          <Input
            id="handover-receipt"
            value={receipt}
            maxLength={RECEIPT_MAX}
            autoFocus
            onChange={(e) => setReceipt(e.target.value)}
            placeholder="e.g. DR-10482"
          />
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <DialogFooter className="pt-3">
            <button
              type="button"
              onClick={onCancel}
              disabled={pending}
              className="inline-flex items-center justify-center text-sm font-semibold px-4 h-10 rounded-lg border border-border hover:bg-muted transition-colors disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!valid || pending}
              className="inline-flex items-center justify-center gap-2 text-sm font-semibold px-4 h-10 rounded-lg text-white bg-gradient-to-b from-emerald-500 to-emerald-600 hover:to-emerald-700 shadow-sm disabled:opacity-50"
            >
              <Truck className="w-5 h-5 stroke-2" /> {pending ? "Recording…" : "Record handover"}
            </button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
