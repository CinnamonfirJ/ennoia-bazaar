const base = "http://127.0.0.1:4317/api/batches";
async function call(path, body) {
  const response = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", "X-Ennoia": "dashboard" }, body: JSON.stringify(body) });
  const value = await response.json();
  if (!response.ok) throw Error(JSON.stringify(value));
  return value;
}
async function wait(id) {
  for (let i = 0; i < 40; i++) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const state = await (await fetch(base)).json();
    const job = state.jobs.find((item) => item.id === id);
    if (["Paid", "Refunded"].includes(job.status)) return job;
    if (job.errors?.length) throw Error(`${id}: ${job.errors.join("; ")}`);
  }
  throw Error(`${id}: settlement timed out`);
}
const sum = await call("", { title: "Verify totals", rows: ["23, 10, 7", "9, 17"], checks: [{ index: 0, value: "40" }], kind: "number", mode: "sum", reward: "0.02" });
console.log("totals", sum.id, (await wait(sum.id)).status);
const manual = await call("", { title: "Verify manual worker", rows: ["Invoice missing", "App crashes"], checks: [{ index: 0, value: "billing" }], kind: "category", mode: "manual", reward: "0.02" });
await call(`/${manual.id}/claim`, {});
await call(`/${manual.id}/submit`, { answers: ["Billing", "Technical"] });
console.log("manual", manual.id, (await wait(manual.id)).status);
