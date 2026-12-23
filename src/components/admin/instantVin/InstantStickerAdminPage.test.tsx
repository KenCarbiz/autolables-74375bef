import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

const state = vi.hoisted(() => ({ isAdmin: false, rpc: [] as string[] }));

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAdmin: state.isAdmin, loading: false }) }));
vi.mock("@/components/Seo", () => ({ default: () => null }));
vi.mock("@/components/admin/v3/AdminV3", () => ({
  V3Header: ({ title, badge }: { title: string; badge?: unknown }) => <header><h1>{title}</h1>{badge as never}</header>,
}));
vi.mock("@/components/admin/v2/AdminShell", () => ({ AdminPageContainer: ({ children }: { children: unknown }) => <div>{children as never}</div> }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: (fn: string) => {
      state.rpc.push(fn);
      return Promise.resolve({ data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } });
    },
  },
}));

import InstantStickerAdmin from "@/pages/InstantStickerAdmin";

beforeEach(() => { state.isAdmin = false; state.rpc = []; });

describe("/admin/instant-sticker", () => {
  it("does not call the admin functions for an account that is not a platform admin", () => {
    render(<MemoryRouter><InstantStickerAdmin /></MemoryRouter>);
    expect(screen.getByText("Platform administrators only")).toBeInTheDocument();
    expect(state.rpc).toEqual([]);
  });

  it("asks the live overview for a platform admin and degrades when the migration is pending", async () => {
    state.isAdmin = true;
    render(<MemoryRouter><InstantStickerAdmin /></MemoryRouter>);
    expect(await screen.findByText("Controls not installed (migration pending)")).toBeInTheDocument();
    expect(state.rpc).toEqual(["instant_vin_admin_overview"]);
    expect(screen.getByRole("heading", { name: "Template coverage" })).toBeInTheDocument();
  });
});
