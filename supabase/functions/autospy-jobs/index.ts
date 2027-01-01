// AutoSpy scheduled jobs, kept out of the staff API function so each upload
// stays inside the per-function budget. POST /autospy-jobs/collect runs the
// daily collection pass; POST /autospy-jobs/deliver drains the outbox. Each
// checks the cron/service secret and its own switches before doing anything.
import { json, preflight } from "../_shared/http.ts";
import { runCollect } from "./collectJob.ts";
import { runCollectV2 } from "./collectV2Job.ts";
import { runDeliver } from "./deliverJob.ts";
import { runCycle } from "./cycleJob.ts";

Deno.serve(async (req) => {
  const pf = preflight(req);
  if (pf) return pf;
  if (req.method !== "POST") return json(404, { error: "not_found" });
  const path = new URL(req.url).pathname;
  if (path.endsWith("/collect-v2")) return runCollectV2(req);
  if (path.endsWith("/collect")) return runCollect(req);
  if (path.endsWith("/deliver")) return runDeliver(req);
  if (path.endsWith("/cycle")) return runCycle(req);
  return json(404, { error: "not_found" });
});
