import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useConsoleFixture } from "@/lib/platformConsole/dataSource";
import { adminCommand, adminRead, AdminCommandError, createSameOriginAdminTransport, studioRouteEnabled, compositionBindingWriteEnabled, type AdminTransport } from "@/lib/marketpass/adminTransport";
import { parseArtwork, parseArtworkDetail, parseCompositions, parseDiagnostics, parseRooftops, parseState, type ArtworkDetail, type CommandCenterData } from "@/lib/marketpass/commandCenter";

import { hasMatchingCompositionBindingReceipt } from "@/lib/marketpass/compositionBinding";

export const COMMAND_CENTER_VIEW = "marketpass-command-center";
export type CommandSection = "platform" | "controls" | "access" | "approvals" | "calibration" | "photographs" | "history" | "rooftops" | "artwork" | "compositions" | "readiness" | "operations" | "diagnostics" | "planning";
export interface CommandCenterFixture { transport: AdminTransport; section?: CommandSection }

export type CommandCenterStatus = "not-connected" | "loading" | "denied" | "unavailable" | "invalid" | "ready";
export interface CommandCenter {
  status: CommandCenterStatus;
  data: CommandCenterData | null;
  fixture: boolean;
  initialSection: CommandSection;
  reload: () => Promise<void>;
  /** Runs one command and resolves only on a server-confirmed result, then re-reads every projection. */
  run: (command: string, payload: Record<string, unknown>) => Promise<{ revision: string | null }>;
  readArtwork: (kind: string, id: string) => Promise<ArtworkDetail>;
  /** The same transport for the administration sections, which read and re-read their own records. */
  transport: AdminTransport | null;
}

const BASE = "/api/marketpass/admin/command-center/";
const accessToken = async (): Promise<string | null> => (await supabase.auth.getSession()).data.session?.access_token ?? null;

export function useCommandCenter(): CommandCenter {
  const fixture = useConsoleFixture()?.views[COMMAND_CENTER_VIEW] as CommandCenterFixture | undefined;
  const live = !fixture && studioRouteEnabled();
  const transport = useMemo<AdminTransport | null>(() => fixture?.transport ?? (live ? createSameOriginAdminTransport({ getAccessToken: accessToken }) : null), [fixture, live]);
  const [status, setStatus] = useState<CommandCenterStatus>(transport ? "loading" : "not-connected");
  const [data, setData] = useState<CommandCenterData | null>(null);
  const seq = useRef(0);

  const reload = useCallback(async () => {
    if (!transport) return;
    const mine = ++seq.current;
    try {
      const [s, r, a, d] = await Promise.all(["state", "rooftops", "artwork", "diagnostics"].map((p) => adminRead(transport, BASE + p)));
      if (mine !== seq.current) return;
      const state = parseState(s), rooftops = parseRooftops(r), artwork = parseArtwork(a), diagnostics = parseDiagnostics(d);
      if (!state || !rooftops || !artwork || !diagnostics) { setData(null); setStatus("invalid"); return; }
      const compositions = await adminRead(transport, BASE + "compositions").then(parseCompositions, () => null);
      if (mine !== seq.current) return;
      setData({ state, rooftops, artwork, diagnostics, compositions });
      setStatus("ready");
    } catch (e) {
      if (mine !== seq.current) return;
      setData(null);
      setStatus(e instanceof AdminCommandError && e.kind === "forbidden" ? "denied" : "unavailable");
    }
  }, [transport]);

  useEffect(() => { void reload(); return () => { seq.current++; }; }, [reload]);

  const run = useCallback(async (command: string, payload: Record<string, unknown>) => {
    if (!transport) throw new AdminCommandError("unavailable", "The command center is not connected in this build.");
    if (command === "composition-binding" && (fixture || !compositionBindingWriteEnabled())) {
      throw new AdminCommandError("forbidden", "Artwork binding is read-only in this build.");
    }
    const result = (await adminCommand(transport, BASE + command, payload)) as { revision?: unknown } | null;
    await reload();
    if (command === "composition-binding" && !hasMatchingCompositionBindingReceipt(result, payload)) {
      throw new AdminCommandError("unavailable", "No matching binding receipt was confirmed. Check the latest binding audit before retrying.");
    }
    return { revision: result && typeof result.revision === "string" ? result.revision : null };
  }, [transport, reload, fixture]);

  const readArtwork = useCallback(async (kind: string, id: string) => {
    if (!transport) throw new AdminCommandError("unavailable", "The command center is not connected in this build.");
    const d = parseArtworkDetail(await adminRead(transport, `${BASE}artwork/${kind}/${id}`));
    if (!d) throw new AdminCommandError("unavailable", "The artwork record did not pass validation.");
    return d;
  }, [transport]);

  return { status, data, fixture: !!fixture, initialSection: fixture?.section ?? "platform", reload, run, readArtwork, transport };
}
