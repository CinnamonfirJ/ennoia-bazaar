import { load } from "cheerio";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import ip from "ipaddr.js";
import { setTimeout as wait } from "node:timers/promises";

export type Price = {
  amount: string;
  currency: string;
  name: string;
  url: string;
  time: number;
  source: string;
  availability: string;
};
export function publicURL(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw Error("Enter a full store or product URL starting with https://");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port ||
    !url.hostname.includes(".") ||
    url.hostname.endsWith(".local") ||
    (ip.isValid(url.hostname) && ip.parse(url.hostname).range() !== "unicast")
  )
    throw Error("Use public website links only.");
  return url;
}
async function page(
  url: URL,
  signal: AbortSignal,
  depth = 0,
): Promise<{ html: string; url: URL }> {
  publicURL(url.href);
  if (depth > 5) throw Error("Too many redirects");
  const addresses = await lookup(url.hostname, { all: true, family: 4 });
  if (
    !addresses.length ||
    addresses.some((a) => ip.parse(a.address).range() !== "unicast")
  )
    throw Error("Not a public store");
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const transport = url.protocol === "https:" ? https : http;
    transport
      .get(
        url,
        {
          agent: false,
          signal,
          family: 4,
          lookup: (_h, _o, cb) => cb(null, addresses[0].address, 4),
          headers: {
            "User-Agent": "Ennoia/1.0 (product price lookup)",
            Accept: "text/html,application/xhtml+xml",
            "Accept-Language": "en",
            "Accept-Encoding": "identity",
          },
        },
        resolve,
      )
      .on("error", reject);
  });
  const code = res.statusCode || 0;
  if (code >= 300 && code < 400 && res.headers.location) {
    res.destroy();
    return page(new URL(res.headers.location, url), signal, depth + 1);
  }
  if (code !== 200 || !res.headers["content-type"]?.includes("html")) {
    res.destroy();
    throw Error("Store returned HTTP " + code + " or a non-HTML page");
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of res) {
    size += chunk.length;
    if (size > 6_000_000) throw Error("Page exceeds 6 MB");
    chunks.push(chunk);
  }
  return { url, html: Buffer.concat(chunks).toString("utf8") };
}
function number(raw: string) {
  const value = raw
    .replace(/[\s\u00a0]/g, "")
    .replace(/[.,](?=\d{3}(?:[,.]|$))/g, "")
    .replace(",", ".");
  if (!/^\d{1,13}(\.\d{1,8})?$/.test(value) || Number(value) <= 0)
    throw Error("No unambiguous positive price");
  return value;
}
const tokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/play\s*station\s*5/g, "ps5")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .match(/[\p{L}\p{N}]+/gu) || [];
function matches(s: string, q: string) {
  const name = tokens(s).join("");
  return tokens(q).every((t) => name.includes(t));
}
export function readProduct(html: string, url: URL, query: string): Price {
  const $ = load(html);
  const meta = (k: string) =>
    $('meta[property="' + k + '"],meta[name="' + k + '"]')
      .first()
      .attr("content") || "";
  const title = (
    $("h1").first().text().trim() ||
    meta("og:title") ||
    $("title").text()
  ).trim();
  const availability =
    $("[itemprop=availability]").first().attr("href") ||
    $(".availability,.stock").first().text().trim();
  function make(
    name: string,
    raw: string,
    currency: string,
    source: string,
    stock = availability,
  ) {
    if (!name || !matches(name, query))
      throw Error("Product title does not match your search");
    const unit = currency.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(unit) && !["$", "¥"].includes(unit))
      throw Error("Missing currency");
    return {
      amount: number(raw),
      currency: unit,
      name: name.slice(0, 300),
      url: url.href,
      time: Date.now(),
      source,
      availability: String(stock || "")
        .split("/")
        .pop()!
        .slice(0, 80),
    };
  }
  const products: any[] = [];
  function walk(o: any, depth = 0) {
    if (!o || typeof o !== "object" || depth > 10) return;
    if (Array.isArray(o)) {
      o.forEach((v) => walk(v, depth + 1));
      return;
    }
    if (
      [o["@type"]]
        .flat()
        .some((t) => typeof t === "string" && /(^|\/)Product$/i.test(t)) &&
      o.offers
    )
      products.push(o);
    for (const k of ["@graph", "mainEntity", "hasVariant"])
      walk(o[k], depth + 1);
  }
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      walk(JSON.parse($(el).text()));
    } catch {}
  });
  const options = products.filter((o) => matches(o.name || title, query));
  if (products.length && !options.length) throw Error("No matching product");
  if (options.length > 1)
    throw Error("Multiple products match. Use a specific product link.");
  if (options.length) {
    const item = options[0],
      offers = [item.offers].flat();
    const found = offers.map((o) => {
      if (o.lowPrice != null && Number(o.lowPrice) !== Number(o.highPrice))
        throw Error("Choose one product variant");
      const spec = o.priceSpecification || {};
      return make(
        item.name || title,
        String(o.price ?? spec.price ?? o.lowPrice),
        o.priceCurrency || spec.priceCurrency || meta("product:price:currency"),
        "Product offer",
        o.availability,
      );
    });
    if (new Set(found.map((o) => o.currency + o.amount)).size !== 1)
      throw Error("Multiple offer prices");
    return found[0];
  }
  const price =
    meta("product:price:amount") ||
    meta("og:price:amount") ||
    $("meta[itemprop=price]").first().attr("content");
  const currency =
    meta("product:price:currency") ||
    meta("og:price:currency") ||
    $("[itemprop=priceCurrency]").first().attr("content") ||
    "";
  if (price && currency) return make(title, price, currency, "Price metadata");
  const units: Record<string, string> = {
    "₦": "NGN",
    "£": "GBP",
    "€": "EUR",
    "₹": "INR",
    US$: "USD",
    R$: "BRL",
    CA$: "CAD",
    A$: "AUD",
  };
  for (const selector of [
    "[itemprop=price]",
    ".product_main .price_color",
    ".product-summary .price,.summary .price,.product-info-price .price",
    ".price-item--sale",
    ".product-price,#priceblock_ourprice,.a-price .a-offscreen,.price_color,.price,.price-item--regular,[data-product-price]",
    "h1 ~ span",
  ]) {
    const nodes = $(selector);
    if (!nodes.length) continue;
    const values = new Map<string, Price>();
    nodes.each((_, node) => {
      const el = $(node).clone();
      el.find("del,s,strike,.old-price").remove();
      const value =
        el.attr("content") || el.attr("data-product-price") || el.text().trim();
      if (!value || value.length > 150) return;
      const parts = [
        ...value.matchAll(
          /(US\$|CA\$|A\$|R\$|[$£€₦₹¥]|\b[A-Z]{3}\b)\s*(\d[\d.,\u00a0 ]*)|(\d[\d.,\u00a0 ]*)\s*(€|[A-Z]{3}\b)/g,
        ),
      ];
      if (!parts.length && currency && /^\d[\d.,]+$/.test(value))
        parts.push([value, currency, value] as any);
      for (const m of parts) {
        const u = m[1] || m[4];
        const p = make(
          title,
          (m[2] || m[3]).replace(/[.,]$/, ""),
          units[u] || currency || u,
          "Displayed price",
        );
        values.set(p.currency + p.amount, p);
      }
    });
    if (values.size > 1)
      throw Error("Multiple prices. Use a specific product link.");
    if (values.size) return [...values.values()][0];
  }
  throw Error("Price unavailable. Try a direct product URL.");
}
export async function lookupPrice(raw: string, query: string) {
  const signal = AbortSignal.timeout(25000);
  let { html, url } = await page(publicURL(raw), signal);
  if (url.pathname !== "/" || url.search) {
    try {
      return readProduct(html, url, query);
    } catch (e) {
      if (!query || !load(html)("a[href]").length) throw e;
    }
  }
  if (!query) throw Error("Enter a product name for store homepages");
  function links() {
    const $ = load(html),
      set = new Set<string>();
    $("a[href]").each((_, el) => {
      const a = $(el),
        text = [a.text(), a.attr("title"), a.find("img").attr("alt")].join(" ");
      if (!matches(text, query)) return;
      try {
        const link = new URL(a.attr("href")!, url);
        link.hash = "";
        if (link.origin === url.origin && link.href !== url.href)
          set.add(link.href);
      } catch {}
    });
    return [...set];
  }
  let targets = links();
  if (!targets.length) {
    const $ = load(html),
      input = $(
        "input[type=search][name],input[name=q],input[name=s],input[name=search]",
      ).first(),
      form = input.closest("form");
    const target = new URL(form.attr("action") || "/search", url);
    if (
      target.origin !== url.origin ||
      form.attr("method")?.toLowerCase() === "post"
    )
      throw Error("Use a direct product link");
    target.searchParams.set(input.attr("name") || "q", query);
    const result = await page(target, signal);
    html = result.html;
    url = result.url;
    targets = links();
    if (!targets.length) return readProduct(html, url, query);
  }
  if (targets.length !== 1)
    throw Error("Multiple matches. Paste the exact product link.");
  const result = await page(new URL(targets[0]), signal);
  return readProduct(result.html, result.url, query);
}
export async function collect(
  rows: string[],
  query: string,
  progress: (n: number) => void,
) {
  const output: Price[] = [],
    errors: string[] = Array(rows.length).fill("");
  let index = 0,
    done = 0;
  const last = new Map<string, number>();
  async function lane() {
    while (index < rows.length) {
      const i = index++,
        host = new URL(rows[i]).hostname;
      const time = Math.max(Date.now(), last.get(host) || 0);
      last.set(host, time + 900);
      await wait(time - Date.now());
      try {
        output[i] = await lookupPrice(rows[i], query);
      } catch (e) {
        const msg = (e as Error).message;
        errors[i] =
          /^(Store returned|Too many|Multiple|No |Price |Enter |Choose |Missing |Product |Use |Page exceeds)/.test(
            msg,
          )
            ? msg
            : "Page unavailable or timed out";
      }
      progress(++done);
    }
  }
  await Promise.all(Array.from({ length: 4 }, lane));
  return { output, errors };
}
