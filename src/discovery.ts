import { load } from "cheerio";
import { publicURL } from "./prices.ts";
import { nearbyStores, nearbyWebsiteOffers, webOffers } from "./web-discovery.ts";
type Offer = {
  name: string;
  store: string;
  url: string;
  price: number;
  currency: string;
  area: string;
  time: number;
};
type Catalog = [string, string, string, string, string, string];
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
const words = (s: string): string[] =>
  s
    .toLowerCase()
    .replace(/play\s*station\s*(\d)/g, "ps$1")
    .replace(/(\d)\s+(gb|tb|ml|kg|inch|litres?)\b/g, "$1$2")
    .match(/[a-z0-9]+/g) || [];
export function relevant(name: string, query: string) {
  const parts = words(name),
    terms = words(query);
  if (
    !terms.length ||
    !terms.every(
      (t) => parts.includes(t) || (t.length >= 3 && parts.join("").includes(t)),
    )
  )
    return false;
  const model = query.match(
    /\b(iphone|galaxy|pixel|redmi|note|infinix|tecno)\s+(\d{1,3})\b/i,
  );
  if (model && !parts.join("").includes(model[1].toLowerCase() + model[2]))
    return false;
  const accessory =
    /\b(cases?|cover|protector|replacement|charger|charging|storage|wall.mount(?:ed)?|adapter|cable|remote|stand|strap|mount|pouch|bag|sleeve|skin|liners?|spare|repair|empty box|for parts|screen guard|charging pad|earpiece|film|screen replacement|pouch|protective|silicone|paper|basket|accessories|housing|bracket|dock|power bank|thumb grips?)\b/i;
  if (accessory.test(name) && !accessory.test(query)) return false;
  if (
    /\b(apartment|shortlet|bedroom|duplex|sticker|stickers|compatible with|cooling system)\b/i.test(
      name,
    ) &&
    !/\b(apartment|shortlet|bedroom|duplex|stickers?|compatible|cooling)\b/i.test(
      query,
    )
  )
    return false;
  if (
    terms.some((t) => /^ps[345]$/.test(t) || t === "xbox") &&
    !/controller|games?|pad|headset|dual.?sense/i.test(query)
  ) {
    if (
      !/\b(console|slim|digital|disc edition|[0-9]+\s*(tb|gb)|fat|standard edition|brand new)\b/i.test(
        name,
      ) &&
      !/^(sony\s+)?(playstation\s*|ps)[345]( pro)?$/i.test(name)
    )
      return false;
    if (
      /dual.?shock|dual.?sense|controller|headset|game pad/i.test(name) &&
      !/\b(extra|bundle|with|plus|includes)\b|\+/i.test(name)
    )
      return false;
  }
  return true;
}
const market = (s: string) => {
  if (/\b(kenya|nairobi|mombasa|kisumu)\b/i.test(s)) return "KE";
  if (/\b(ghana|accra|kumasi|tema)\b/i.test(s)) return "GH";
  if (/\b(uganda|kampala)\b/i.test(s)) return "UG";
  if (
    /\b(uk|united kingdom|england|london|manchester|glasgow|birmingham|scotland|wales)\b/i.test(
      s,
    )
  )
    return "GB";
  if (
    /\b(usa|us|united states|new york|nyc|chicago|los angeles|san francisco|boston|seattle|texas|california|miami|atlanta|houston)\b/i.test(
      s,
    )
  )
    return "US";
  if (
    /\b(ng|nigeria|lagos|abuja|ikeja|lekki|ajah|ibadan|enugu|port harcourt|kaduna|kano|owerri|yaba|surulere|vi|ikoyi|benin city|asaba|warri|ilorin|abeokuta|uyo|jos|calabar|aba|ilorin|oshodi|ikorodu|ogun|anambra|ondo|osun|oyo|imo|rivers|delta|akwa ibom|edo|festac|magodo|victoria island)\b/i.test(
      s,
    )
  )
    return "NG";
  return "";
};
const markets: Record<string, string[]> = {
  NG: ["Nigeria", "NGN", "jumia.com.ng", "jiji.ng"],
  KE: ["Kenya", "KES", "jumia.co.ke", "jiji.co.ke"],
  GH: ["Ghana", "GHS", "jumia.com.gh", "jiji.com.gh"],
  UG: ["Uganda", "UGX", "jumia.ug", "jiji.ug"],
  GB: ["United Kingdom", "GBP"],
  US: ["United States", "USD"],
};
async function get(url: string) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(14000),
    redirect: "follow",
  });
  if (!res.ok || !res.body) throw Error("Catalog unavailable");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of res.body) {
    length += chunk.length;
    if (length > 9000000) throw Error("Page too large");
    chunks.push(Buffer.from(chunk));
  }
  return load(Buffer.concat(chunks));
}
async function region(domain: string, location: string) {
  const place = slug(location.split(",")[0].replace(/\s+state$/i, ""));
  if (
    !place ||
    place.length > 65 ||
    ["nigeria", "kenya", "ghana", "uganda"].includes(place)
  )
    return "";
  const doc = await get("https://" + domain + "/" + place);
  const values = JSON.parse(doc("#__NUXT_DATA__").text());
  const found = values.find(
    (o: any) =>
      o?.slug &&
      o.id &&
      values[o.slug] === place &&
      Number.isInteger(values[o.id]),
  );
  return found ? String(values[found.id]) : "";
}
function catalogs(code: string, q: string): Catalog[] {
  const list: Catalog[] = [];
  const domain = markets[code][2];
  if (domain)
    list.push([
      "Jumia",
      "https://www." + domain + "/catalog/?q=" + q,
      "article.prd",
      ".name",
      ".prc",
      "a.core",
    ]);
  if (code === "NG") {
    list.push([
      "Supermart",
      "https://www.supermart.ng/search?q=" + q,
      ".card--product",
      '.card__info a[href*="/products/"]',
      ".price__current",
      'a[href*="/products/"]',
    ]);
    for (const [store, host] of [
      ["Pointek", "www.pointekonline.com"],
      ["SIMS", "www.simsng.com"],
    ])
      list.push([
        store,
        "https://" + host + "/?s=" + q + "&post_type=product",
        ".product",
        ".woocommerce-loop-product__title,h2,h3",
        ".price",
        'a[href*="/product/"]',
      ]);
  }
  if (code === "GB")
    list.push([
      "Scan",
      "https://www.scan.co.uk/search?q=" + q,
      ".product-group .product",
      ".description a",
      ".priceWishlistBuy .price",
      'a[href*="/products/"]',
    ]);
  if (code === "US")
    list.push([
      "Abt",
      "https://www.abt.com/resources/pages/search.php?keywords=" + q,
      ".category_item_container",
      'a[href*="/p/"]',
      ".pricing-item-price",
      'a[href*="/p/"]',
    ]);
  return list;
}
export async function discover(input: string, location: string) {
  if (
    typeof input !== "string" ||
    typeof location !== "string" ||
    input.length > 120 ||
    location.length > 90 ||
    !location.trim()
  )
    throw Error("Enter a product and a city or country.");
  const query = input
    .trim()
    .replace(
      /^(?:please |help me |find |show me |compare |get |buy |the |best |lowest |cheapest |prices? (?:for |of |on )?)+/i,
      "",
    )
    .replace(/\s+(?:prices?|near me|in stores|across stores)$/i, "")
    .trim();
  if (query.length < 2 || !words(query).length)
    throw Error("Enter a specific product or model.");
  let code = market(location);
  let id = "";
  if (!code) {
    id = await region("jiji.ng", location).catch(() => "");
    if (id) code = "NG";
    else
      throw Error(
        "Include a country. Available catalogs cover Nigeria, Ghana, Kenya, Uganda, the UK and the US.",
      );
  }
  const [country, currency, , domain] = markets[code],
    q = encodeURIComponent(query);
  const offers: Offer[] = [],
    checked: string[] = [],
    unavailable: string[] = [];
  async function scan(
    [store, url, card, title, amount, anchor]: Catalog,
    local = false,
  ) {
    try {
      const $ = await get(url);
      if (
        local &&
        !slug($("title").text()).includes(
          slug(location.split(",")[0].replace(/\s+state$/i, "")),
        )
      )
        throw Error("Location not confirmed");
      if (
        !$(card).length &&
        !/no results|no products|did not match|nothing found|no matches/i.test(
          $("body").text(),
        )
      )
        throw Error("No readable catalog");
      checked.push(store);
      $(card).each((_, el) => {
        const root = $(el),
          link = root.find(anchor).first(),
          href = link.attr("href");
        const name = (
          root
            .find(title)
            .map((_, n) => $(n).text().trim())
            .get()
            .find(Boolean) ||
          link.attr("aria-label") ||
          link.find("img").attr("alt") ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
        if (
          !href ||
          !relevant(name, query) ||
          root.hasClass("outofstock") ||
          /sold out|out of stock/i.test(root.text())
        )
          return;
        const cost = root.find(amount).first().clone();
        cost.find("del,s").remove();
        const value = cost.text().match(/\d[\d,]*(?:\.\d{1,2})?/g);
        if (!value || value.length !== 1) return;
        const price = Number(value[0].replaceAll(",", ""));
        if (!Number.isFinite(price) || price <= 0) return;
        let target: URL;
        try {
          target = publicURL(new URL(href, url).href);
        } catch {
          return;
        }
        if (
          target.hostname.replace(/^www\./, "") !==
          new URL(url).hostname.replace(/^www\./, "")
        )
          return;
        target.searchParams.delete("indexPosition");
        const area = local
          ? root.find(".b-list-advert__region__text").text().trim()
          : "";
        if (local && !area) return;
        offers.push({
          name: name.slice(0, 260),
          url: target.href,
          price,
          currency,
          store,
          area,
          time: Date.now(),
        });
      });
    } catch {
      unavailable.push(store);
    }
  }
  const tasks = catalogs(code, q).map((c) => scan(c));
  if (domain)
    tasks.push(
      (async () => {
        id = id || (await region(domain, location).catch(() => ""));
        if (!id) {
          unavailable.push("Jiji local");
          return;
        }
        await scan(
          [
            "Jiji",
            "https://" + domain + "/search?query=" + q + "&region_id=" + id,
            ".js-advert-list-item",
            ".qa-advert-title",
            ".qa-advert-price",
            "a[href]",
          ],
          true,
        );
      })(),
    );
  await Promise.all(tasks);
  const [web, nearby] = await Promise.all([
    webOffers(query, location, code, currency).catch(() => { unavailable.push("Web search"); return []; }),
    nearbyStores(location).catch(() => { unavailable.push("Nearby stores"); return []; }),
  ]);
  if (process.env.BRAVE_SEARCH_API_KEY) checked.push("Web search");
  offers.push(...web);
  if (nearby.length) {
    offers.push(...await nearbyWebsiteOffers(query, nearby, currency));
    checked.push("Nearby store websites");
  }
  const results = [...new Map(offers.map((o) => [o.url, o])).values()].sort(
    (a, b) => a.price - b.price,
  );
  return {
    query,
    location,
    country,
    currency,
    checked,
    unavailable,
    results,
    nearby,
    local: !!id && checked.includes("Jiji"),
  };
}
