import { createContext, useContext, type ReactNode } from "react";
import type { StaffCapabilities } from "@/lib/autospy/contracts";

// A stand-in for the autospy edge function. Only the development design
// fixture provides one; in the product this context is empty and every read
// goes to the server, which decides access.
export interface AutospySourceValue {
  caps: StaffCapabilities;
  call: (op: string, body: Record<string, unknown>) => Promise<unknown>;
}

const Ctx = createContext<AutospySourceValue | null>(null);

export function AutospySourceProvider({ value, children }: { value: AutospySourceValue; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAutospySource = () => useContext(Ctx);
