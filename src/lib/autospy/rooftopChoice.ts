// Which rooftop the AutoSpy screens address. The server names the rooftops this
// member may open; the browser never invents one. A single openable rooftop is
// used directly. With several, the store picked in the tenant switcher wins when
// it is one of them, then the member's own saved pick; otherwise the member must
// choose, and nothing AutoSpy is read until they do.

export interface OpenableRooftop {
  id: string;
  name: string | null;
  city: string | null;
  state: string | null;
}

export type RooftopChoice =
  | { kind: "loading" }
  | { kind: "none" }
  | { kind: "chosen"; rooftopId: string; options: OpenableRooftop[] }
  | { kind: "choose"; options: OpenableRooftop[] };

export function chooseRooftop(
  options: OpenableRooftop[] | null | undefined,
  switcherStoreId: string | null | undefined,
  savedId: string | null | undefined,
): RooftopChoice {
  if (options === undefined) return { kind: "loading" };
  if (!options || options.length === 0) return { kind: "none" };
  if (options.length === 1) return { kind: "chosen", rooftopId: options[0].id, options };
  const has = (id: string | null | undefined) => Boolean(id && options.some((o) => o.id === id));
  if (has(switcherStoreId)) return { kind: "chosen", rooftopId: switcherStoreId as string, options };
  if (has(savedId)) return { kind: "chosen", rooftopId: savedId as string, options };
  return { kind: "choose", options };
}

export const rooftopChoiceStorageKey = (userId: string, tenantId: string) => `autospy:rooftop:${userId}:${tenantId}`;

export function parseOpenableRooftops(data: unknown): OpenableRooftop[] | null {
  const list = (data as { rooftops?: unknown } | null)?.rooftops;
  if (!Array.isArray(list)) return null;
  const out: OpenableRooftop[] = [];
  for (const r of list) {
    const o = r as Record<string, unknown>;
    if (!o || typeof o.id !== "string" || !o.id) return null;
    const s = (v: unknown) => (typeof v === "string" && v ? v : null);
    out.push({ id: o.id, name: s(o.name), city: s(o.city), state: s(o.state) });
  }
  return out;
}
