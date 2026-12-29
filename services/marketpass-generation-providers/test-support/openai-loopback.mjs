// Test-only seams. Nothing here is imported by production code: the HTTP path
// can be exercised only against http://127.0.0.1:<port>, so no request or key
// can reach a real provider, and the OpenAI port reaches the worker only
// through the explicit registration below.
import {buildSend} from "../openai-transport.mjs";
import {buildCostsReader} from "../openai-costs.mjs";
import {OPENAI_PORT} from "../openai-worker-port.mjs";
import {registerMockProvider} from "../../marketpass-media-storage/generation-worker.mjs";

export const createOpenAISendForTest = (opts) => buildSend(opts ?? {}, {loopback: true, requireRealDispatch: false});
export const createOpenAICostsReaderForTest = (opts) => buildCostsReader(opts ?? {}, true);

export function registerOpenAIPortForTest(port) {
  if (!port || port[OPENAI_PORT] !== true) throw new TypeError("not an OpenAI provider port");
  return registerMockProvider({generate: port.generate, lookup: port.lookup, lookupSupported: port.lookupSupported});
}
