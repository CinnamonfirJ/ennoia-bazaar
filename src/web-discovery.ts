import { lookupPrice, publicURL } from "./prices.ts";

type Nearby = { name: string; address: string; distanceKm: number; website: string };
type WebOffer = { name: string; store: string; url: string; price: number; currency: string; area: string; time: number };
const acceptable = (name: string, query: string) =>
  !(/\b(?:ps[345]|playstation\s*[345])\b/i.test(query) &&
    !/\b(?:accessor(?:y|ies)|charger|charging|storage|wall.mount|case|cover|controller|dock|stand|cable|skin|replacement|headset|game disc)\b/i.test(query) &&
    /\b(?:accessor(?:y|ies)|charger|charging|storage|wall.mount|case|cover|dock|stand|cable|skin|replacement|headset)\b/i.test(name));
const agent = "EnnoiaBazaar/1.0 (public store discovery; https://github.com/CinnamonfirJ/ennoia-bazaar)";
let lastGeocode = 0;
const geocodes = new Map<string, { lat: number; lon: number }>();

async function coordinates(place: string) {
  const key = place.toLowerCase().trim();
  if (geocodes.has(key)) return geocodes.get(key)!;
  const wait = Math.max(0, 1100 - (Date.now() - lastGeocode));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  lastGeocode = Date.now();
  const endpoint = process.env.NOMINATIM_URL || "https://nominatim.openstreetmap.org/search";
  const url = new URL(endpoint);
  url.searchParams.set("q", place);
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("limit", "1");
  const response = await fetch(url, { headers: { "User-Agent": agent }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw Error("Location lookup unavailable");
  const data = (await response.json()) as { lat: string; lon: string }[];
  if (!data.length) throw Error("Location not found");
  const point = { lat: Number(data[0].lat), lon: Number(data[0].lon) };
  geocodes.set(key, point);
  return point;
}
function distance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
  return Math.round(12742 * Math.asin(Math.sqrt(a)) * 10) / 10;
}
export async function nearbyStores(place: string): Promise<Nearby[]> {
  const center = await coordinates(place);
  const query = `[out:json][timeout:15];(nwr[shop~"^(electronics|computer|mobile_phone|supermarket|convenience|department_store|general|mall)$"](around:5000,${center.lat},${center.lon}););out center 80;`;
  const endpoint = process.env.OVERPASS_URL || "https://overpass-api.de/api/interpreter";
  const response = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": agent }, body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Error("Nearby stores unavailable");
  const data = (await response.json()) as { elements: { lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }[] };
  return data.elements.flatMap((entry) => {
    const tags = entry.tags || {};
    const point = entry.center || entry;
    if (!tags.name || point.lat === undefined || point.lon === undefined) return [];
    const address = [tags["addr:street"], tags["addr:city"]].filter(Boolean).join(", ");
    const raw = tags.website || tags["contact:website"] || "";
    let website = "";
    try { if (raw) website = publicURL(raw.startsWith("http") ? raw : `https://${raw}`).href; } catch { /* invalid listing link */ }
    return [{ name: tags.name.slice(0, 100), address, distanceKm: distance(center.lat, center.lon, point.lat, point.lon), website }];
  }).sort((a, b) => a.distanceKm - b.distanceKm).slice(0, 30);
}

export async function webOffers(query: string, place: string, countryCode: string, currency: string): Promise<WebOffer[]> {
  const key = process.env.BRAVE_SEARCH_API_KEY;
  if (!key) return [];
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", `${query} buy price ${place}`);
  url.searchParams.set("count", "20");
  if (countryCode) url.searchParams.set("country", countryCode.toLowerCase());
  const response = await fetch(url, { headers: { "X-Subscription-Token": key, Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
  if (!response.ok) throw Error(`Web search unavailable (${response.status})`);
  const data = (await response.json()) as { web?: { results?: { url: string }[] } };
  const links = [...new Set((data.web?.results || []).map((row) => row.url))].slice(0, 20);
  const offers: WebOffer[] = [];
  for (let start = 0; start < links.length; start += 5) {
    await Promise.all(links.slice(start, start + 5).map(async (link) => {
      try {
        const result = await lookupPrice(link, query);
        if (result.currency !== currency || !acceptable(result.name, query) || /out.?of.?stock|sold.?out|unavailable/i.test(result.availability)) return;
        offers.push({ name: result.name, store: new URL(result.url).hostname.replace(/^www\./, ""), url: result.url, price: Number(result.amount), currency, area: "", time: result.time });
      } catch { /* Search hits must pass the same product and price checks as pasted links. */ }
    }));
  }
  return offers;
}

export async function nearbyWebsiteOffers(query: string, stores: Nearby[], currency: string): Promise<WebOffer[]> {
  const found: WebOffer[] = [];
  const candidates = stores.filter((store) => store.website).slice(0, 8);
  await Promise.all(candidates.map(async (store) => {
      try {
        const result = await lookupPrice(store.website, query);
        if (result.currency !== currency || !acceptable(result.name, query) || /out.?of.?stock|sold.?out|unavailable/i.test(result.availability)) return;
        found.push({ name: result.name, store: store.name, url: result.url, price: Number(result.amount), currency, area: `${store.distanceKm} km from search location`, time: result.time });
      } catch { /* The map listing does not establish that this product is sold here. */ }
  }));
  return found;
}
