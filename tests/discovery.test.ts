import test from "node:test";
import assert from "node:assert/strict";
import { discover, relevant } from "../src/discovery.ts";
test("avoid confusing a product with accessories, rentals or other models", () => {
  for (const [title, query] of [
    ["Protective case for iPhone 15", "iphone 15"],
    ["iPhone 13 running iOS 15", "iphone 15"],
    ["PS5 FIFA 23", "ps5"],
    ["2 bedroom apartment with PS5", "PS5"],
    ["Paper liners for air fryer", "air fryer"],
  ])
    assert.equal(relevant(title, query), false);
  assert.ok(relevant("Sony PlayStation 5 Slim console 1TB", "PS5"));
  assert.ok(relevant("Protective case for iPhone 15", "iphone 15 case"));
});
test("compare local and online listings with distinct prices and ignore off-site links", async (t) => {
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const u = new URL(input);
    if (u.hostname === "jiji.ng" && u.pathname === "/ikeja")
      return new Response(
        '<script id="__NUXT_DATA__">[{"slug":1,"id":2},"ikeja",146]</script>',
      );
    if (u.hostname === "jiji.ng" && u.searchParams.get("region_id") === "146")
      return new Response(
        '<title>Jiji.ng in Ikeja</title><div class="js-advert-list-item"><a href="/ikeja/audio/item"><span class="qa-advert-title">Studio microphone</span><span class="qa-advert-price">₦ 55,500</span><span class="b-list-advert__region__text">Ikeja</span></a></div>',
      );
    if (u.hostname === "www.jumia.com.ng")
      return new Response(
        ["/microphone", "https://other.example/x"]
          .map(
            (h) =>
              '<article class="prd"><a class="core" href="' +
              h +
              '"><span class="name">Studio microphone</span><span class="prc">₦ 45,500</span></a></article>',
          )
          .join(""),
      );
    return new Response("", { status: 503 });
  });
  const result = await discover("studio microphone", "Ikeja, Lagos");
  assert.deepEqual(
    result.results.map((x) => [x.price, x.area]),
    [
      [45500, ""],
      [55500, "Ikeja"],
    ],
  );
  assert.ok(result.unavailable.includes("Supermart"));
});
