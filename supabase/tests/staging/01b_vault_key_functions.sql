-- RooftopOS staging: the two Vault-reading key functions from production's spine.
-- Apply right after 01_production_spine.sql. Lovable's agent may not create
-- objects that read Vault, so a person runs this in the staging project's SQL
-- editor. STAGING ONLY; identical to production's definitions.
CREATE OR REPLACE FUNCTION public.integration_connection_secrets(p_connection_id uuid)
 RETURNS TABLE(key_id text, secret text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT k.key_id, s.decrypted_secret
  FROM public.integration_connection_keys k
  JOIN public.integration_connections c ON c.id = k.connection_id
  JOIN vault.decrypted_secrets s ON s.name = k.vault_secret_name
  WHERE k.connection_id = p_connection_id
    AND k.status IN ('active','retiring')
    AND (k.not_after IS NULL OR k.not_after > now())
    AND c.status = 'active';
$function$
;
CREATE OR REPLACE FUNCTION public.integration_key_secret(p_key_id text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'vault'
AS $function$
  SELECT s.decrypted_secret
  FROM public.integration_connection_keys k
  JOIN public.integration_connections c ON c.id = k.connection_id
  JOIN vault.decrypted_secrets s ON s.name = k.vault_secret_name
  WHERE k.key_id = p_key_id
    AND k.status IN ('active','retiring')
    AND (k.not_after IS NULL OR k.not_after > now())
    AND c.status = 'active'
  LIMIT 1;
$function$
;
REVOKE ALL ON FUNCTION integration_connection_secrets(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION integration_key_secret(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION integration_connection_secrets(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION integration_key_secret(text) TO service_role;
