import { useCallback, useEffect, useRef, useState } from "react";
import { adminCommand, adminRead, AdminCommandError, type AdminTransport } from "@/lib/marketpass/adminTransport";
import { confirmed, noticeFromError, type Notice } from "../controls";

export const ADMIN_BASE = "/api/marketpass/admin/";

export interface Resource<T> {
  status: "loading" | "denied" | "unavailable" | "invalid" | "ready";
  data: T | null;
  message: string | null;
  reload: () => Promise<void>;
}

/** One read of one route. A failed re-read drops the old records rather than showing them as current. */
export function useAdminResource<T>(transport: AdminTransport | null, path: string | null, parse: (raw: unknown) => T | null): Resource<T> {
  const [state, setState] = useState<{ path: string | null; status: Resource<T>["status"]; data: T | null; message: string | null }>({ path, status: "loading", data: null, message: null });
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!transport || !path) return;
    const mine = ++seq.current;
    try {
      const data = parse(await adminRead(transport, ADMIN_BASE + path));
      if (mine === seq.current) setState({ path, status: data === null ? "invalid" : "ready", data, message: null });
    } catch (e) {
      if (mine !== seq.current) return;
      const denied = e instanceof AdminCommandError && e.kind === "forbidden";
      setState({ path, status: denied ? "denied" : "unavailable", data: null, message: e instanceof AdminCommandError ? e.message : null });
    }
  }, [transport, path, parse]);
  useEffect(() => { void reload(); return () => { seq.current++; }; }, [reload]);
  // Another path's records are never shown under this one, even for one render.
  return state.path === path ? { status: state.status, data: state.data, message: state.message, reload } : { status: "loading", data: null, message: null, reload };
}

/**
 * One command at a time. Success is reported only from a server-confirmed answer, after which the
 * affected records are read again.
 */
export function useAdminWrite(transport: AdminTransport | null, reload: () => Promise<unknown>) {
  const [notice, setNotice] = useState<Notice>(null);
  const [pending, setPending] = useState<string | null>(null);
  const write = useCallback(async (what: string, path: string, body: unknown, done?: (result: unknown) => Notice): Promise<boolean> => {
    if (!transport) return false;
    setPending(path); setNotice(null);
    try {
      const result = await adminCommand(transport, ADMIN_BASE + path, body);
      const revision = result && typeof result === "object" && typeof (result as { revision?: unknown }).revision === "string" ? (result as { revision: string }).revision : null;
      await reload();
      setNotice(done?.(result) ?? confirmed(what, revision));
      return true;
    } catch (e) {
      setNotice(noticeFromError(e));
      return false;
    } finally { setPending(null); }
  }, [transport, reload]);
  return { notice, setNotice, pending, write };
}
