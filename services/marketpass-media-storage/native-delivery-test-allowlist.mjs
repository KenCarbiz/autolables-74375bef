// Test helper: the database functions the native delivery host can send, read from its code and not from a list. rpc()
// sends only what NATIVE_RPC names; execute() sends only the statements written in server-authority-ports.mjs.
export function approvedFunctions(readSource, NATIVE_RPC) {
  const statements = [...readSource("./server-authority-ports.mjs").matchAll(/FROM public\.(\w+)\(/g)].map((m) => m[1]);
  // A statement this pattern cannot see would leave the list short, so count every mention of the schema too.
  if (statements.length !== (readSource("./server-authority-ports.mjs").match(/public\./g) ?? []).length) throw Error("a statement names something other than one function");
  return [...new Set([...Object.keys(NATIVE_RPC), ...statements])].sort();
}
