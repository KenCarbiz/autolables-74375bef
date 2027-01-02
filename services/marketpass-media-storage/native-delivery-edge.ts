// PROPOSED, NOT DEPLOYED. The same host as one single-purpose Supabase Edge Function (verify_jwt = false: every request
// carries its own signature). The function has no name yet: the owner chooses it. package-native-delivery-edge.mjs
// writes this file as index.ts together with the modules it needs. NATIVE-DELIVERY-PINS.md, "Running the host", says
// what has to be settled before this could work.
import postgres from "npm:postgres@3.4.9";
import { createNativeDeliveryApp } from "./native-delivery-app.mjs";

const app = createNativeDeliveryApp({ env: Deno.env.toObject(), postgres, fetch: globalThis.fetch.bind(globalThis), report: (m: string) => console.error(`[native-delivery] ${m}`) });
Deno.serve((request: Request) => app.fetch(request));
