// Read-only reader for OpenAI's organization costs endpoint. Its output feeds
// reconcileDaily() in openai-image-provider.mjs. It sends no generation request,
// so it needs no REAL_DISPATCH gate, but it uses an admin key and therefore only
// talks to https (or 127.0.0.1 through the test factory).
import {boundedFetch, checkBaseUrl, DEFAULT_BASE_URL} from "./openai-transport.mjs";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PAGES = 20;
const unixOf = (day) => {
  if (!DAY.test(day ?? "")) throw new TypeError("day must be YYYY-MM-DD");
  const ms = Date.parse(day + "T00:00:00Z");
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day) throw new TypeError("day must be a real date");
  return ms / 1000;
};
const failure = (message) => Object.assign(new Error(message), {transportError: true});

function make({fetchImpl, baseUrl = DEFAULT_BASE_URL, adminKey, projectId, timeoutMs = 60000, limit = 31}, loopback) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl");
  if (typeof adminKey !== "string" || adminKey.length < 1) throw new TypeError("adminKey");
  if (typeof projectId !== "string" || projectId.length < 1) throw new TypeError("projectId");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 180) throw new TypeError("limit");
  const base = checkBaseUrl(baseUrl, {loopback});
  // endDay is inclusive: the window closes at the start of the following UTC day.
  async function readDailyBuckets({startDay, endDay}, {signal} = {}) {
    const start = unixOf(startDay), end = unixOf(endDay) + 86400;
    if (end <= start) throw new RangeError("endDay before startDay");
    const out = [];
    let page;
    for (let n = 0; ; n++) {
      if (n >= MAX_PAGES) throw failure("openai costs pagination exceeded " + MAX_PAGES + " pages");
      const q = new URLSearchParams({start_time: String(start), end_time: String(end), bucket_width: "1d", project_ids: projectId, limit: String(limit)});
      if (page) q.set("page", page);
      const answer = await boundedFetch(fetchImpl, base + "/organization/costs?" + q, {method: "GET", headers: {authorization: "Bearer " + adminKey}}, {signal, timeoutMs});
      if (answer.status !== 200 || !answer.body || !Array.isArray(answer.body.data)) throw failure("openai costs read failed with status " + answer.status);
      for (const b of answer.body.data) {
        if (!Number.isSafeInteger(b?.start_time) || !Array.isArray(b.results)) throw failure("openai costs bucket malformed");
        let usd = 0;
        for (const r of b.results) {
          const a = r?.amount;
          if (!a || String(a.currency).toLowerCase() !== "usd") throw failure("openai costs bucket is not in usd");
          const v = Number(a.value);
          if (!Number.isFinite(v) || v < 0) throw failure("openai costs amount invalid");
          usd += v;
        }
        out.push({day: new Date(b.start_time * 1000).toISOString().slice(0, 10), usd});
      }
      if (answer.body.has_more !== true) return out;
      if (typeof answer.body.next_page !== "string" || !answer.body.next_page) throw failure("openai costs has_more without next_page");
      page = answer.body.next_page;
    }
  }
  return Object.freeze({readDailyBuckets});
}

export const createOpenAICostsReader = (opts) => make(opts ?? {}, false);
// Test-only: restricted to http://127.0.0.1:<port>.
export const createOpenAICostsReaderForTest = (opts) => make(opts ?? {}, true);
