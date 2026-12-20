/** A row of install_proofs as the release path reads it. */
export interface InstallEvidence {
  id: string;
  tenantId: string;
  vehicleInstanceId: string | null;
  productId: string | null;
  productName: string;
  installedAt: string | null;
  /** Server verification time. Absent, null or undefined is unverified: never treated as verified. */
  verifiedAt?: string | null;
  removedAt?: string | null;
}

export interface VerifiedEquipment {
  productId: string;
  productName: string;
  installedAt: string | null;
  verifiedAt: string;
  proofId: string;
}

/**
 * Equipment truth for the current inventory episode only. Evidence from a prior
 * episode of the same VIN, another tenant, without a catalog product, unverified
 * or removed is excluded. Duplicate proofs of one product collapse to the first
 * verification, so a replayed submission changes nothing.
 */
export function verifiedEquipment(evidence: InstallEvidence[], tenantId: string, instanceId: string): VerifiedEquipment[] {
  const byProduct = new Map<string, VerifiedEquipment>();
  for (const e of evidence) {
    if (e.tenantId !== tenantId || e.vehicleInstanceId !== instanceId) continue;
    if (!e.productId || typeof e.verifiedAt !== "string" || !e.verifiedAt || e.removedAt) continue;
    const prior = byProduct.get(e.productId);
    if (prior && Date.parse(prior.verifiedAt) <= Date.parse(e.verifiedAt)) continue;
    byProduct.set(e.productId, {
      productId: e.productId,
      productName: e.productName,
      installedAt: e.installedAt,
      verifiedAt: e.verifiedAt,
      proofId: e.id,
    });
  }
  return [...byProduct.values()].sort((a, b) => a.productId.localeCompare(b.productId));
}

export interface LabelLine {
  productId: string;
  name: string;
  priceCents: number | null;
  disclosure?: string | null;
}

export interface LabelContent {
  vehicleInstanceId: string;
  stock: string | null;
  vin: string;
  lines: LabelLine[];
  totalCents: number | null;
  templateVersion: string;
}

/** Print-visible fields only, in a fixed order, so photos or proof ids never change the result. */
export function canonicalLabel(c: LabelContent): string {
  const lines = [...c.lines]
    .sort((a, b) => a.productId.localeCompare(b.productId))
    .map((l) => [l.productId, l.name.trim(), l.priceCents, (l.disclosure ?? "").trim()]);
  return JSON.stringify([c.vehicleInstanceId, (c.stock ?? "").trim(), c.vin.trim().toUpperCase(), lines, c.totalCents, c.templateVersion]);
}

/** FNV-1a 64-bit over the canonical form. Deterministic and synchronous for client and test use. */
export function labelFingerprint(c: LabelContent): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (const ch of new TextEncoder().encode(canonicalLabel(c))) {
    h ^= BigInt(ch);
    h = (h * prime) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}

export interface ConfirmedPrint {
  vehicleInstanceId: string;
  documentId: string;
  version: number;
  fingerprint: string;
  confirmedAt: string;
}

export interface ReplacementTask {
  id: string;
  vehicleInstanceId: string;
  reason: string;
  targetVersion: number;
  targetFingerprint: string;
  owner: string;
  printConfirmedAt: string | null;
  replacedAt: string | null;
}

export type LabelAction =
  | { kind: "first_print" }
  | { kind: "none" }
  | { kind: "hold"; reason: string; owner: string }
  | { kind: "create_task"; reason: string; targetVersion: number; fingerprint: string }
  | { kind: "update_task"; taskId: string; reason: string; targetVersion: number; fingerprint: string };

export interface PlanInput {
  instanceId: string;
  content: LabelContent;
  /** The latest human-confirmed print, from any episode; only the current episode's counts. */
  lastConfirmed: ConfirmedPrint | null;
  openTask: ReplacementTask | null;
  /** A price or policy approval the new content is waiting on. */
  pendingApproval?: { reason: string; owner: string } | null;
  changeReason: string;
}

/**
 * The single decision for one vehicle. A changed eligible label after a confirmed
 * print yields exactly one open task: a second change updates it, an identical
 * replay does nothing, and an old episode's print never counts as this one's.
 */
export function planLabelAction(input: PlanInput): LabelAction {
  if (input.content.vehicleInstanceId !== input.instanceId) return { kind: "none" };
  if (input.pendingApproval) return { kind: "hold", ...input.pendingApproval };
  const fingerprint = labelFingerprint(input.content);
  const printed = input.lastConfirmed && input.lastConfirmed.vehicleInstanceId === input.instanceId ? input.lastConfirmed : null;
  if (!printed) return { kind: "first_print" };
  if (printed.fingerprint === fingerprint) return { kind: "none" };
  const open = input.openTask && input.openTask.vehicleInstanceId === input.instanceId && !input.openTask.replacedAt ? input.openTask : null;
  if (open) {
    if (open.targetFingerprint === fingerprint) return { kind: "none" };
    return { kind: "update_task", taskId: open.id, reason: input.changeReason, targetVersion: Math.max(open.targetVersion, printed.version + 1), fingerprint };
  }
  return { kind: "create_task", reason: input.changeReason, targetVersion: printed.version + 1, fingerprint };
}

export type ReplacementStep = "print_new_version" | "replace_on_vehicle" | "done";

export function replacementStep(task: ReplacementTask): ReplacementStep {
  if (task.replacedAt) return "done";
  return task.printConfirmedAt ? "replace_on_vehicle" : "print_new_version";
}

export interface ConfirmResult {
  ok: boolean;
  task: ReplacementTask;
  error?: string;
}

/** Print confirmation counts only for the task's exact version. */
export function confirmReplacementPrint(task: ReplacementTask, print: ConfirmedPrint): ConfirmResult {
  if (task.replacedAt) return { ok: false, task, error: "already_replaced" };
  if (print.vehicleInstanceId !== task.vehicleInstanceId || print.fingerprint !== task.targetFingerprint) {
    return { ok: false, task, error: "stale_version" };
  }
  if (task.printConfirmedAt) return { ok: true, task };
  return { ok: true, task: { ...task, printConfirmedAt: print.confirmedAt } };
}

/** Physical replacement is its own event and cannot precede a confirmed print of the new version. */
export function confirmPhysicalReplacement(task: ReplacementTask, at: string): ConfirmResult {
  if (!task.printConfirmedAt) return { ok: false, task, error: "print_not_confirmed" };
  if (task.replacedAt) return { ok: true, task };
  return { ok: true, task: { ...task, replacedAt: at } };
}
