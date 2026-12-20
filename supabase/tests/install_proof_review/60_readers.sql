-- The readers follow-up (20261220100000): applied before and after the review, then rolled back to the hosted definitions.
INSERT INTO public.vehicle_listings (tenant_id, vin, slug) VALUES
  ('11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'car-a'), ('22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'car-b');
\ir ../../proposed/20261220100000_install_proof_review_readers.sql
\if :guarded
\ir ../../proposed/20261217130000_install_proof_review.sql
\endif
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data) VALUES
  ('f0000000-0000-0000-0000-0000000000c1', '11111111-1111-1111-1111-111111111111', '5N1DL1FS0TC330815', 'Tint', 'p/c1.jpg', 'sig');
SELECT pg_temp.ok(public.equipment_has_verified_proof('5N1DL1FS0TC330815', 'Tint', NULL)
  AND (SELECT count(*) FROM public.get_install_proofs_public('car-a')) = 1, 'D1 readers work (plain: before the review exists)');
\ir ../../proposed/20261217130000_install_proof_review.sql
\ir ../../proposed/20261220100000_install_proof_review_readers.sql
SELECT pg_temp.ok(public.equipment_has_verified_proof('5N1DL1FS0TC330815', 'Tint', NULL)
  AND (SELECT count(*) FROM public.get_install_proofs_public('car-a')) = 1, 'D2 review off: unchanged');
INSERT INTO public.dealer_profiles VALUES ('22222222-2222-2222-2222-222222222222', '{"require_install_review": true}');
INSERT INTO public.tenant_members (tenant_id, user_id, role) VALUES ('22222222-2222-2222-2222-222222222222', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'service_manager');
INSERT INTO public.install_proofs (id, tenant_id, vehicle_vin, product_name, photo_path, installer_signature_data) VALUES
  ('f0000000-0000-0000-0000-0000000000c2', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Paint protection', 'p/c2.jpg', 'sig'),
  ('f0000000-0000-0000-0000-0000000000c3', '22222222-2222-2222-2222-222222222222', '5N1DL1FS0TC330816', 'Wheel locks', 'p/c3.jpg', 'sig');
SELECT pg_temp.ok(NOT public.equipment_has_verified_proof('5N1DL1FS0TC330816', 'Paint protection', NULL)
  AND (SELECT count(*) FROM public.get_install_proofs_public('car-b')) = 0, 'D3 pending proofs do not count and are not shown');
SELECT pg_temp.as_user('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');
SELECT public.review_install_proof('f0000000-0000-0000-0000-0000000000c2', 'verify') IS NOT NULL;
SELECT public.review_install_proof('f0000000-0000-0000-0000-0000000000c3', 'reject', 'Wrong car') IS NOT NULL;
SELECT pg_temp.ok(public.equipment_has_verified_proof('5N1DL1FS0TC330816', 'Paint protection', NULL)
  AND NOT public.equipment_has_verified_proof('5N1DL1FS0TC330816', 'Wheel locks', NULL), 'D4 verified counts, rejected does not');
SELECT pg_temp.ok((SELECT array_agg(product_name) FROM public.get_install_proofs_public('car-b')) = ARRAY['Paint protection'], 'D4 the passport lists only the verified proof');
\ir ../../proposed/20261220100000_install_proof_review_readers.rollback.sql
SELECT pg_temp.ok((SELECT md5(prosrc) FROM pg_proc WHERE proname = 'equipment_has_verified_proof') = 'f4f8bb5602d2d17d5ea18967d9b9de13'
  AND (SELECT md5(prosrc) FROM pg_proc WHERE proname = 'get_install_proofs_public') = 'a43462b1519333f2229bef41b2aff84c', 'D5 rollback restores the hosted definitions exactly');
