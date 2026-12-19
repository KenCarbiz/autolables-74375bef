import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { STUDIO_TEMPLATES, buildConfig, templateFromConfig, type StudioTemplate, type StickerType } from "./templates";
import { STUDIO_SATURDAY_TEMPLATES, premiumTemplateFromConfig } from "./saturdayTemplates";
import { STUDIO_MARKETPASS_ADDENDUMS } from "./marketPassAddendums";

const BUILT_IN_TEMPLATES: StudioTemplate[] = [...STUDIO_MARKETPASS_ADDENDUMS, ...STUDIO_TEMPLATES, ...STUDIO_SATURDAY_TEMPLATES];

// Database-backed template catalog with a resilient code fallback. Reads active
// rows from sticker_templates (the archive) and rebuilds each template's config
// from its stored override + the code base config for its type. Until the
// migration is applied (or on any error) it returns the built-in registry, so
// the Sticker Studio always works.
export function useStickerCatalog(): { templates: StudioTemplate[]; loading: boolean; byId: (id: string) => StudioTemplate | undefined } {
  const [templates, setTemplates] = useState<StudioTemplate[]>(BUILT_IN_TEMPLATES);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // deno-lint-ignore no-explicit-any
        const { data, error } = await (supabase as any)
          .from("sticker_templates")
          .select("template_key, name, type, size, style_tags, config, is_active")
          .eq("is_active", true);
        if (!cancelled) setLoading(false);
        if (error || !Array.isArray(data) || data.length === 0) return; // keep fallback
        // deno-lint-ignore no-explicit-any
        const built: StudioTemplate[] = data.map((r: any) => {
          const over = (r.config || {}) as Partial<{ id: string; name: string }>;
          const cfg = buildConfig(r.type as StickerType, { ...(r.config || {}), id: over.id || r.template_key, name: over.name || r.name });
          return premiumTemplateFromConfig(cfg) || templateFromConfig(cfg);
        });
        // MERGE, never replace. A DB row overrides the built-in of the same id;
        // a built-in with no DB row survives. Replacing outright meant any
        // template whose sticker_templates row had not been seeded vanished
        // from the picker even though its renderer shipped in the build — the
        // dealer simply could not see a template that existed.
        const byKey = new Map(BUILT_IN_TEMPLATES.map((t) => [t.config.id, t]));
        for (const t of built) byKey.set(t.config.id, t);
        if (!cancelled) setTemplates([...byKey.values()]);
      } catch {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  return { templates, loading, byId: (id: string) => templates.find((t) => t.config.id === id) };
}
