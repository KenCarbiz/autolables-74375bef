// Deployed as supabase/functions/marketpass-manual-intake/index.ts on AutoLabels
// STAGING only (verify_jwt = false: the worker verifies aal2 tokens itself).
// See MANUAL-ARTWORK-INTAKE-STAGING.md, "Staging edge function".
import "./staging-intake-globals.mjs";
import postgres from "npm:postgres@3.4.9";
import { createIntakeApp, STAGING_REF } from "./staging-intake-app.mjs";
import { createStagingWorkerQuery } from "./staging-intake-connect.mjs";

const env = Deno.env.toObject();
Deno.serve(createIntakeApp({ env, fetch: globalThis.fetch.bind(globalThis), query: createStagingWorkerQuery(env, postgres, STAGING_REF) }));
