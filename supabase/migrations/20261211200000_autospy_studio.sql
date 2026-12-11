-- AutoSpy Demo Studio: snapshots and private prospect links.
-- Service-role only: the autospy-studio function is the one reader and
-- writer, and it re-checks has_role(uid,'admin') for every admin action.
-- No policies are granted to anon or authenticated on purpose.

CREATE TABLE IF NOT EXISTS public.autospy_studio_snapshots (
  id text PRIMARY KEY,
  fingerprint text NOT NULL,
  body jsonb NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.autospy_studio_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  snapshot_id text NOT NULL REFERENCES public.autospy_studio_snapshots(id) ON DELETE CASCADE,
  demo_id text NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  label text NOT NULL DEFAULT 'Private link' CHECK (char_length(label) <= 80),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  revoked_by uuid,
  CONSTRAINT autospy_studio_links_expiry_ck CHECK (expires_at > created_at AND expires_at <= created_at + interval '30 days 1 minute')
);
CREATE INDEX IF NOT EXISTS autospy_studio_links_demo_idx ON public.autospy_studio_links (demo_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.autospy_studio_access_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  link_id uuid REFERENCES public.autospy_studio_links(id) ON DELETE SET NULL,
  allowed boolean NOT NULL,
  reason text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.autospy_studio_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_studio_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.autospy_studio_access_log ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.autospy_studio_snapshots, public.autospy_studio_links, public.autospy_studio_access_log FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
