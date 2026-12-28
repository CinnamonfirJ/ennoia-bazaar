import test from "node:test";
import assert from "node:assert/strict";
import { Market, prices, type Rail } from "../src/market.ts";
const rail: Rail = {
  name: "test",
  async invoke(a) {
    return a;
  },
  async purchase(j) {
    return {
      quote: {
        id: j.id,
        symbol: j.symbol,
        usd: prices[j.symbol],
        time: Date.now(),
      },
      receipt: "purchase",
    };
  },
};
test("one escrow, one payment, one release even when retried", async () => {
  const m = new Market(":memory:", rail);
  const j = await m.post("XLM", "1");
  assert.equal((await m.post("XLM", "1", j.id)).id, j.id);
  assert.equal(m.state().held, 100);
  for (const stage of ["claimed", "paid", "submitted", "completed"])
    assert.equal((await m.step())?.stage, stage);
  await assert.rejects(m.step(j.id), /closed/);
  const s = m.state();
  assert.deepEqual([s.held, s.released, s.fees, s.jobs.length], [0, 100, 1, 1]);
});
test("spending cap survives refund and concurrent posts", async () => {
  const m = new Market(":memory:", rail);
  const result = await Promise.allSettled([
    m.post("BTC", "7"),
    m.post("ETH", "7"),
  ]);
  assert.equal(result.filter((r) => r.status === "fulfilled").length, 1);
  await m.step(m.jobs()[0].id, "cancel");
  assert.equal(m.state().held, 0);
  await assert.rejects(m.post("BTC", "3.01"), /limit/);
  await m.post("ETH", "3.00");
  assert.equal(m.state().spent, 1000);
});
test("invalid quote cannot release and timeout refunds", async () => {
  const m = new Market(":memory:", rail);
  const j = await m.post("BTC", "1");
  await m.step();
  await assert.rejects(m.step(j.id, "cancel"), /expiry/);
  await m.step();
  await m.step();
  const bad = m.jobs()[0];
  bad.quote!.usd = "0";
  m.save(bad, "test", "tamper");
  await assert.rejects(m.step(), /verification/);
  assert.equal(m.state().released, 0);
  bad.created -= 3600001;
  m.save(bad, "test", "expire");
  assert.equal((await m.step())?.stage, "cancelled");
  assert.equal(m.state().held, 0);
});
test("failed purchase pauses until retry, then resumes", async () => {
  let down = true;
  const m = new Market(":memory:", {
    ...rail,
    async purchase(j) {
      if (down) throw Error("offline");
      return rail.purchase(j);
    },
  });
  const j = await m.post("ETH", "2");
  await m.step();
  await assert.rejects(m.step(), /offline/);
  assert.equal(await m.step(), undefined);
  down = false;
  assert.equal((await m.step(j.id))?.stage, "paid");
});
test("invalid input never funds escrow", async () => {
  const m = new Market(":memory:", rail);
  for (const amount of ["-1", "0", "0.001", "NaN", "1e2", "11"])
    await assert.rejects(m.post("ETH", amount));
  await assert.rejects(m.post("USD", "2"));
  assert.equal(m.jobs().length, 0);
});
