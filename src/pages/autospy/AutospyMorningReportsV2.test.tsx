import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import type { MorningReportsV2Props } from "@/components/autospy/MorningReportsV2";
import AutospyMorningReportsV2 from "./AutospyMorningReportsV2";

const reportId = "abcdabcd-4444-4444-8444-444444444444";
const state = vi.hoisted(() => ({
  props: null as MorningReportsV2Props | null,
  scope: { tenantId: "11111111-1111-4111-8111-111111111111", rooftopId: "22222222-2222-4222-8222-222222222222" },
  invoke: vi.fn(),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "33333333-3333-4333-8333-333333333333" } }) }));
vi.mock("@/hooks/useAutospyCapabilities", () => ({ useAutospyScope: () => state.scope }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { functions: { invoke: state.invoke } } }));
vi.mock("@/components/autospy/MorningReportsV2", () => ({ MorningReportsV2: (props: MorningReportsV2Props) => { state.props = props; return <div>Authorized report component</div>; } }));

beforeEach(() => { state.props = null; state.invoke.mockReset().mockResolvedValue({ data: { response: "opaque" }, error: null }); });
afterEach(cleanup);
const mount = (query: string) => render(<MemoryRouter initialEntries={[`/autospy/chevrolet/morning-reports${query}`]}><AutospyMorningReportsV2 /></MemoryRouter>);

describe("morning report direct URL selection", () => {
  it("selects the list only when the report parameter is absent", () => {
    mount("?other=unused");
    expect(state.props?.initialReportId).toBeUndefined();
    expect(state.invoke).not.toHaveBeenCalled();
  });

  it("normalizes a valid UUID and preserves the authenticated detail request and AbortSignal", async () => {
    mount(`?report=${reportId.toUpperCase()}`);
    expect(state.props?.initialReportId).toBe(reportId);
    const signal = new AbortController().signal;
    await state.props?.loadReport(reportId, signal);
    expect(state.invoke).toHaveBeenCalledExactlyOnceWith("autospy-morning-reports", { signal, body: { op: "morning_report_read", ...state.scope, reportId } });
  });

  it.each(["?report", "?report=", "?report=not-a-uuid", `?report=${reportId}%2Fother`, `?report=%20${reportId}`, `?report=${reportId}&report=${reportId}`, `?report=${reportId}&report=`])("fails closed for invalid or ambiguous query %s", query => {
    mount(query);
    expect(state.props?.initialReportId).toBeNull();
    expect(state.invoke).not.toHaveBeenCalled();
  });
});
