import { supabase } from "@/integrations/supabase/client";
import type { AdminLinkPreview, AssetId, Cadence, Mode } from "../../../supabase/functions/link-previews/policy";

export interface LinkPreviewState extends AdminLinkPreview {
  source: "saved" | "default";
  server_now: string;
  changed?: boolean;
}

export interface LiveCheck {
  checked_at: string;
  url: string;
  expected_id: string | null;
  page?: { status: number; final_url?: string; og_image_count?: number; og_image?: string | null; error?: string };
  image?: { status: number; content_type?: string; bytes?: number; served_id?: string | null; error?: string };
  matches?: boolean;
}

export class LinkPreviewError extends Error {
  constructor(public code: string, public status: number, public current: LinkPreviewState | null = null) {
    super(code);
  }
}

async function call<T>(name: string, method: "GET" | "PUT" | "POST", body?: unknown): Promise<T> {
  const { data, error } = await supabase.functions.invoke(name, { method, body: body as Record<string, unknown> | undefined });
  if (!error) return data as T;
  const ctx = (error as { context?: Response }).context;
  if (ctx && typeof ctx.json === "function") {
    const payload = await ctx.json().catch(() => null);
    throw new LinkPreviewError(payload?.error ?? "request_failed", ctx.status, payload?.current ?? null);
  }
  throw new LinkPreviewError("network", 0);
}

export const loadLinkPreviews = () => call<LinkPreviewState>("link-previews", "GET");

export const saveLinkPreviews = (draft: { mode: Mode; cadence: Cadence; rotation_ids: AssetId[]; active_id: AssetId | null; expected_revision: number }) =>
  call<LinkPreviewState>("link-previews", "PUT", draft);

export const checkLivePreview = () => call<LiveCheck>("link-previews/check", "POST", {});
