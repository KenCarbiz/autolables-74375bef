// Deno runner for the shared messaging-compliance cases. No remote imports.
//
//   deno test supabase/functions/_tests/messagingCompliance_test.ts
//
// Named `_test.ts` so vitest does not also pick it up.

import { registerMessagingComplianceCases } from "./messagingComplianceCases.ts";

const fail = (msg: string) => { throw new Error(msg); };
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);

registerMessagingComplianceCases(
  (name, fn) => Deno.test(name, fn),
  {
    equal: (actual, expected, msg) => {
      if (!same(actual, expected)) fail(`${msg ?? "not equal"}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
    },
    ok: (value, msg) => { if (!value) fail(msg ?? "expected truthy"); },
  },
);
