-- Read-only checks after each step.
SELECT tenant_id, backfilled_at, enforced_at, backfill_report->'by_table' AS by_table
  FROM public.vehicle_instance_isolation_rollout WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142';
SELECT count(*) AS listings_without_episode FROM public.vehicle_listings l
 WHERE l.tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142' AND upper(trim(l.vin)) ~ '^[A-HJ-NPR-Z0-9]{17}$'
   AND NOT EXISTS (SELECT 1 FROM public.vehicle_instances vi WHERE vi.tenant_id = l.tenant_id AND vi.vin = upper(trim(l.vin)));
SELECT 'safety_inspections' t, vehicle_instance_link, count(*) FROM public.safety_inspections WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142' GROUP BY 1, 2
UNION ALL SELECT 'get_ready_records', vehicle_instance_link, count(*) FROM public.get_ready_records WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142' GROUP BY 1, 2
UNION ALL SELECT 'addendums', vehicle_instance_link, count(*) FROM public.addendums WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142' GROUP BY 1, 2
ORDER BY 1, 2;
SELECT state, count(*) FROM public.vehicle_delivery_clearance WHERE tenant_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142' GROUP BY 1;
SELECT action, count(*), max(created_at) FROM public.audit_log
 WHERE store_id = '3f0f97f5-4151-4e32-88ef-e2d6fc5a3142' AND created_at > now() - interval '1 hour'
   AND action IN ('vehicle_instance_backfill_applied', 'vehicle_instance_isolation_enforced',
                  'get_ready_linked_to_episode', 'get_ready_reset_for_new_episode', 'get_ready_episode_sync_failed')
 GROUP BY 1;
