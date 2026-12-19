-- R: on a table with only verified proofs, the rollback restores 20261217130000 exactly.
INSERT INTO public.tenants VALUES ('11111111-1111-1111-1111-111111111111');
INSERT INTO public.install_proofs (tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data) VALUES
  ('11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Tint', 'p/0.jpg', 'sig');
\ir c.sql
CREATE TEMP TABLE before_fix AS SELECT p.proname, md5(p.prosrc) h FROM pg_proc p WHERE p.proname IN ('review_install_proof', 'install_proof_review_on_insert');
CREATE TEMP TABLE before_reg AS SELECT mutable_columns, set_once_columns FROM public.evidence_integrity_tables WHERE table_name = 'install_proofs';
CREATE TEMP TABLE before_expr AS SELECT pg_get_expr(d.adbin, d.adrelid) e FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
  WHERE d.adrelid = 'public.install_proofs'::regclass AND a.attname = 'is_verified';
\ir fix.sql
\ir rollback.sql
SELECT pg_temp.ok(NOT EXISTS (SELECT p.proname, md5(p.prosrc) FROM pg_proc p WHERE p.proname IN ('review_install_proof', 'install_proof_review_on_insert') EXCEPT SELECT * FROM before_fix), 'R1 functions restored byte for byte');
SELECT pg_temp.ok((SELECT (mutable_columns, set_once_columns) FROM public.evidence_integrity_tables WHERE table_name = 'install_proofs') = (SELECT (mutable_columns, set_once_columns) FROM before_reg), 'R1 registry restored');
SELECT pg_temp.ok((SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
  WHERE d.adrelid = 'public.install_proofs'::regclass AND a.attname = 'is_verified') = (SELECT e FROM before_expr), 'R1 is_verified expression restored');
SELECT pg_temp.ok(to_regprocedure('public.install_proof_review_guard()') IS NULL, 'R1 guard removed');
SELECT pg_temp.ok((SELECT bool_and(is_verified) FROM public.install_proofs), 'R1 existing proof still verified');
