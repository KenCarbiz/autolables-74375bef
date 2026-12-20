export interface SyncDispatchBody {
  tenant_id?: string;
  force?: boolean;
  enrich?: boolean;
}

export function shouldFanOutScheduledSync(body: SyncDispatchBody, isBatchCron: boolean): boolean {
  return isBatchCron && !body.tenant_id && !body.force;
}

export function scheduledTenantBody(tenantId: string): SyncDispatchBody {
  return { tenant_id: tenantId, enrich: false };
}
