import { describe, expect, it } from "vitest";
import { createDwellSender, DWELL_MAX_TRIES, type DwellReply } from "./dwellSender";

type Call = { args: Record<string, unknown>; leaving: boolean; reply: (r: DwellReply | Error) => void };

const rig = (staff = false) => {
  const calls: Call[] = [];
  let n = 0;
  const sender = createDwellSender("slug-1", "sid-1", {
    staff: async () => staff,
    stamp: () => `t${n++}`,
    send: (args, leaving) => new Promise<DwellReply>((resolve, reject) => {
      calls.push({ args, leaving, reply: (r) => (r instanceof Error ? reject(r) : resolve(r)) });
    }),
  });
  return { sender, calls };
};
const settle = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };

describe("dwell sender", () => {
  it("keeps the seconds gathered while a request is outstanding when the server writes nothing", async () => {
    const { sender, calls } = rig();
    sender.add("price", 3);
    sender.flush(); await settle();
    sender.add("price", 2); sender.add("photos", 4);
    calls[0].reply({ data: { ok: false, reason: "busy" } }); await settle();
    expect(sender.gathered()).toEqual({ price: 5, photos: 4 });
    expect(sender.waiting()).toEqual([]);
    expect(sender.stats.returned).toBe(1);
  });

  it("sends a returned batch under a new key, because the first was never kept", async () => {
    const { sender, calls } = rig();
    sender.add("price", 3); sender.flush(); await settle();
    calls[0].reply({ data: { ok: false, reason: "busy" } }); await settle();
    sender.flush(); await settle();
    expect(calls[1].args._request_key).not.toBe(calls[0].args._request_key);
    expect(calls[1].args._modules).toEqual({ price: 3 });
  });

  it("a leaving page sends what it gathered beside the outstanding batch, each under its own key", async () => {
    const { sender, calls } = rig();
    sender.add("price", 3); sender.flush(); await settle();
    sender.add("photos", 7);
    sender.flush(true); await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1].leaving).toBe(true);
    expect(calls[1].args._modules).toEqual({ photos: 7 });
    expect(calls[1].args._request_key).not.toBe(calls[0].args._request_key);
    expect(sender.gathered()).toEqual({});
  });

  it("does not send the outstanding batch a second time while it is still on its way", async () => {
    const { sender, calls } = rig();
    sender.add("price", 3); sender.flush(); await settle();
    sender.flush(true); sender.flush(true); sender.flush(); await settle();
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["no body", { data: null }],
    ["a body without ok", { data: { modules: 2 } }],
    ["a body that is not an object", { data: "ok" }],
    ["nothing at all", undefined],
  ])("treats %s as not known: the batch stays and is sent again unchanged", async (_name, reply) => {
    const { sender, calls } = rig();
    sender.add("price", 3); sender.flush(); await settle();
    calls[0].reply(reply as DwellReply); await settle();
    expect(sender.stats.confirmed).toBe(0);
    expect(sender.waiting()).toHaveLength(1);
    sender.flush(); await settle();
    expect(calls[1].args._request_key).toBe(calls[0].args._request_key);
    expect(calls[1].args._modules).toEqual(calls[0].args._modules);
    calls[1].reply({ data: { ok: true, duplicate: true } }); await settle();
    expect(sender.stats.confirmed).toBe(1);
    expect(sender.waiting()).toEqual([]);
  });

  it("a request that throws is not known either, and seconds gathered meanwhile wait behind it", async () => {
    const { sender, calls } = rig();
    sender.add("price", 3); sender.flush(); await settle();
    sender.add("price", 1);
    calls[0].reply(new Error("network")); await settle();
    sender.flush(); await settle();
    expect(calls[1].args._modules).toEqual({ price: 3 });
    expect(sender.gathered()).toEqual({ price: 1 });
  });

  it("gives up on a batch after the limit and says so", async () => {
    const { sender, calls } = rig();
    sender.add("price", 3);
    for (let i = 0; i < DWELL_MAX_TRIES; i++) { sender.flush(); await settle(); calls[i].reply({ error: { code: "500" } }); await settle(); }
    expect(sender.waiting()).toEqual([]);
    expect(sender.stats.gaveUp).toBe(1);
    expect(sender.stats.confirmed).toBe(0);
  });

  it("drops what the server says can never be kept, without counting it as kept", async () => {
    for (const reason of ["not_found", "bad_input", "ambiguous"]) {
      const { sender, calls } = rig();
      sender.add("price", 3); sender.flush(); await settle();
      calls[0].reply({ data: { ok: false, reason } }); await settle();
      expect(sender.waiting()).toEqual([]);
      expect(sender.gathered()).toEqual({});
      expect(sender.stats.refused).toBe(1);
      expect(sender.stats.confirmed).toBe(0);
    }
  });

  it("without a request key, an outcome that is not known is never sent again", async () => {
    const { sender, calls } = rig();
    sender.add("price", 3); sender.flush(); await settle();
    calls[0].reply({ error: { code: "PGRST202" } }); await settle();
    sender.flush(); await settle();
    expect(calls[1].args).not.toHaveProperty("_request_key");
    expect(calls[1].args._modules).toEqual({ price: 3 });
    calls[1].reply(undefined); await settle();
    sender.flush(); await settle();
    expect(calls).toHaveLength(2);
    expect(sender.stats.notKnown).toBe(1);
  });

  it("a staff browser sends nothing and keeps nothing", async () => {
    const { sender, calls } = rig(true);
    sender.add("price", 3); sender.flush(); await settle();
    expect(calls).toHaveLength(0);
    expect(sender.gathered()).toEqual({});
    expect(sender.waiting()).toEqual([]);
  });

  it("adds up to the seconds gathered: nothing lost and nothing twice across refusals, repeats and leaving", async () => {
    const { sender, calls } = rig();
    const kept: Record<string, number> = {};
    const keys = new Set<string>();
    const keep = (c: Call) => {
      const k = String(c.args._request_key);
      if (!keys.has(k)) { keys.add(k); for (const [m, s] of Object.entries(c.args._modules as Record<string, number>)) kept[m] = (kept[m] || 0) + s; }
      c.reply({ data: { ok: true } });
    };
    sender.add("price", 3); sender.flush(); await settle();
    sender.add("photos", 2);
    calls[0].reply({ data: { ok: false, reason: "busy" } }); await settle();      // returned: price 3 joins photos 2
    sender.flush(); await settle();
    sender.add("price", 1);
    calls[1].reply(undefined); await settle();                                    // not known
    sender.flush(); await settle();
    sender.add("specs", 6);
    sender.flush(true); await settle();                                           // leaving beside the outstanding repeat
    keep(calls[1]); keep(calls[2]); keep(calls[3]); await settle();
    expect(kept).toEqual({ price: 4, photos: 2, specs: 6 });
    expect(sender.waiting()).toEqual([]);
  });
});
