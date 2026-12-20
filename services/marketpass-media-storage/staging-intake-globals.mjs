// The intake modules use Node's Buffer; the Deno edge runtime does not define it
// globally. Imported first by the edge entry point.
import { Buffer } from "node:buffer";
if (!globalThis.Buffer) globalThis.Buffer = Buffer;
