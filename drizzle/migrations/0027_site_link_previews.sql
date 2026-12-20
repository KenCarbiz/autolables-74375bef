-- AUTOLABELS HOMEPAGE LINK PREVIEWS (Ken, 4 Dec 2026).
-- WRITTEN, NOT APPLIED. Apply once, only with the owner's approval. ADDITIVE:
-- two new tables, nothing existing is altered. Idempotent.
--
-- site_link_previews: ONE global row (`singleton` is always true) saying which
--   homepage share artwork a fresh crawl sees: Manual (start_id stays) or Rotate
--   (rotation_ids in order, one step per cadence, counted from anchor_at in UTC).
--   No row = Manual / campaign. Revision-checked writes, made only by a platform
--   super admin through the link-previews function.
-- site_link_preview_history: append-only record of every change (actor,
--   before, after). No update or delete privilege exists.
--
-- Service role only: RLS on, no policy, client privileges revoked. The
-- link-previews function answers the public read; no browser reads these tables.

CREATE TABLE IF NOT EXISTS public.site_link_previews (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  mode text NOT NULL DEFAULT 'manual' CHECK (mode IN ('manual', 'rotate')),
  start_id text NOT NULL DEFAULT 'campaign'
    CHECK (start_id IN ('brand', 'marketpass', 'campaign', 'labels', 'buyers-guide', 'marketpass-value', 'ftc-alignment')),
  rotation_ids text[] NOT NULL
    DEFAULT ARRAY['brand', 'marketpass', 'campaign', 'labels', 'buyers-guide', 'marketpass-value', 'ftc-alignment']
    CHECK (rotation_ids <@ ARRAY['brand', 'marketpass', 'campaign', 'labels', 'buyers-guide', 'marketpass-value', 'ftc-alignment']),
  cadence text NOT NULL DEFAULT '24h' CHECK (cadence IN ('24h', '3d', '7d')),
  anchor_at timestamptz NULL,
  timezone text NOT NULL DEFAULT 'America/New_York',
  revision integer NOT NULL DEFAULT 1 CHECK (revision >= 1),
  updated_by uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (mode = 'manual' OR (cardinality(rotation_ids) >= 2 AND start_id = ANY (rotation_ids) AND anchor_at IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS public.site_link_preview_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid NULL REFERENCES auth.users(id) ON DELETE SET NULL,
  previous jsonb NOT NULL,
  next jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.site_link_previews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_link_preview_history ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_link_previews FROM anon, authenticated;
REVOKE ALL ON public.site_link_preview_history FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.site_link_previews TO service_role;
-- Append-only: no update and no delete is granted, so a change cannot be erased.
GRANT SELECT, INSERT ON public.site_link_preview_history TO service_role;

NOTIFY pgrst, 'reload schema';
