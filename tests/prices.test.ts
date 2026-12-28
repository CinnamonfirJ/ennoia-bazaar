import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { Batches } from "../src/batches.ts";
import { publicURL, readProduct } from "../src/prices.ts";
const url = new URL("https://example.org/shop/blue");
const product = JSON.stringify({
  "@graph": [
    {
      "@type": "Product",
      name: "Blue kettle 1L",
      offers: {
        price: "22.50",
        priceCurrency: "EUR",
        availability: "https://schema.org/InStock",
      },
    },
  ],
});
test("product data takes precedence over unrelated amounts, respects search terms", () => {
  const html =
    '<h1>Shop</h1><span class="price">$8</span><script type="application/ld+json">' +
    product +
    "</script>";
  const result = readProduct(html, url, "kettle");
  assert.equal(result.amount, "22.50");
  assert.equal(result.currency, "EUR");
  assert.equal(result.availability, "InStock");
  assert.throws(() => readProduct(html, url, "chair"));
});
test("visible prices handle thousands and reject conflicting offers", () => {
  const html = '<h1>Desk</h1><div class="price">₦45,000.00</div>';
  assert.equal(readProduct(html, url, "").amount, "45000.00");
  assert.throws(
    () => readProduct(html + '<div class="price">₦30,000</div>', url, ""),
    /Multiple/,
  );
});
test("no local, private or credential-bearing targets", () => {
  for (const u of [
    "file:///etc/passwd",
    "https://127.1",
    "http://169.254.169.254",
    "https://[::1]",
    "https://user:pass@example.org",
    "http://192.168.1.2/",
  ])
    assert.throws(() => publicURL(u));
});
test("live prices stay sealed on mismatch and require all evidence", () => {
  const db = new DatabaseSync(":memory:"),
    b = new Batches(db);
  const job = b.post({
    title: "Check prices",
    rows: [url.href, "https://example.org/shop/red"],
    mode: "web",
    reward: "1",
    checks: [{ index: 0, value: "23" }],
    kind: "number",
  });
  b.action(job.id, "claim");
  assert.throws(() => b.action(job.id, "submit", ["22", "24"]), /Missing/);
  const p = readProduct('<h1>Desk</h1><div class="price">£22</div>', url, "");
  b.action(job.id, "submit", ["22", "22"], undefined, [p, p]);
  db.exec("UPDATE batches SET body=json_set(body,'$.deadline',0)");
  assert.equal(b.action(job.id, "settle").status, "Failed");
  assert.doesNotMatch(JSON.stringify(b.state()), /Desk|GBP/);
});
