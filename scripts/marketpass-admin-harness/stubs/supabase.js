// TEST ONLY. The signed-in session is the persona named in the page address; no hosted project exists.
export const persona = () => new URLSearchParams(window.location.search).get("as") ?? "";
export const supabase = {
  auth: { getSession: async () => ({ data: { session: { access_token: `test.session.${persona().replaceAll("-", "")}` } } }) },
  rpc: async () => ({ data: null, error: { message: "not part of this harness" } }),
};
