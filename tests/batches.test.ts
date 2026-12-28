import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Batches } from "../src/batches.ts";
function setup() {
  const db = new DatabaseSync(":memory:");
  const service = new Batches(db);
  const job = service.post({
    title: "Route these requests",
    rows: ["Broken link", "Wrong invoice", "Missing export"],
    mode: "manual",
    reward: "2.00",
    kind: "category",
    checks: [{ index: 1, value: "Billing" }],
  });
  service.action(job.id, "claim");
  return { service, id: job.id, db };
}
test("locks results, hides checks and releases answers only with payment", () => {
  const { service, id } = setup();
  assert.throws(() => service.action(id, "submit", ["a"]));
  service.action(id, "submit", ["Web", "BILLING", "Reports"]);
  assert.doesNotMatch(JSON.stringify(service.state()), /billing|reports|salt/i);
  assert.throws(() =>
    service.action(id, "submit", ["other", "other", "other"]),
  );
  assert.throws(() => service.action(id, "cancel"));
  const paid = service.action(id, "settle");
  assert.equal(paid.status, "Paid");
  assert.equal(paid.answers?.[2], "Reports");
  assert.throws(() => service.action(id, "settle"));
});
test("refund after mismatch never discloses results", () => {
  const { service, id, db } = setup();
  service.action(id, "submit", ["Secret", "Wrong", "Secret"]);
  assert.equal(service.action(id, "settle").status, "Failed");
  assert.throws(() => service.action(id, "settle"));
  db.exec("UPDATE batches SET body=json_set(body,'$.deadline',0)");
  assert.equal(service.action(id, "settle").status, "Refunded");
  assert.doesNotMatch(JSON.stringify(service.state()), /secret/i);
});
test("silent requester timeout pays the worker", () => {
  const { service, id, db } = setup();
  service.action(id, "submit", ["a", "b", "c"]);
  db.exec("UPDATE batches SET body=json_set(body,'$.deadline',0)");
  assert.equal(service.action(id, "settle").status, "Paid");
});
test("changed commitments stop settlement", () => {
  for (const key of ["checks[0].value", "answers[0]"]) {
    const { service, id, db } = setup();
    service.action(id, "submit", ["a", "billing", "c"]);
    db.prepare("UPDATE batches SET body=json_set(body,?,'replaced')").run(
      "$." + key,
    );
    assert.throws(() => service.action(id, "settle"), /commitment/);
  }
});
