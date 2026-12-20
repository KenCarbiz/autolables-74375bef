-- Hosted user_notifications has read_at; the shared isolation stub does not.
ALTER TABLE public.user_notifications ADD COLUMN IF NOT EXISTS read_at timestamptz;
