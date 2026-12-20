-- AutoFilm employees can ask for a manager price review. They have no
-- AutoLabels user, so a request carries who asked from AutoFilm instead.
-- Idempotent.
ALTER TABLE public.autospy_review_requests ALTER COLUMN requested_by DROP NOT NULL;
ALTER TABLE public.autospy_review_requests ADD COLUMN IF NOT EXISTS requested_via text NOT NULL DEFAULT 'autolabels';
ALTER TABLE public.autospy_review_requests ADD COLUMN IF NOT EXISTS external_requester_id text;
ALTER TABLE public.autospy_review_requests ADD COLUMN IF NOT EXISTS requester_name text;
ALTER TABLE public.autospy_review_requests ADD COLUMN IF NOT EXISTS requester_role text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'autospy_review_requester_ck') THEN
    ALTER TABLE public.autospy_review_requests ADD CONSTRAINT autospy_review_requester_ck CHECK (
      (requested_via = 'autolabels' AND requested_by IS NOT NULL)
      OR (requested_via = 'autofilm' AND external_requester_id IS NOT NULL AND length(external_requester_id) <= 200
          AND requester_name IS NOT NULL AND length(requester_name) BETWEEN 1 AND 120
          AND (requester_role IS NULL OR length(requester_role) <= 60))
    );
  END IF;
END $$;

-- One open request per vehicle, so a double tap cannot queue two.
CREATE UNIQUE INDEX IF NOT EXISTS autospy_review_one_open_idx
  ON public.autospy_review_requests (tenant_id, rooftop_id, listing_id) WHERE status = 'open';
