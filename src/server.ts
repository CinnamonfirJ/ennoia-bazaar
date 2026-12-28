import express from "express";
import { randomUUID, generateKeyPairSync, sign, verify } from "node:crypto";
import { Market, prices, tasks, type Job, type Rail } from "./market.ts";
import { mkdirSync } from "node:fs";
const port = Number(process.env.PORT || 4317);
const host = "127.0.0.1";
const origin = "http://" + host + ":" + port;
const url = (j: Job) => origin + "/quote?id=" + j.id + "&symbol=" + j.symbol;
const live = process.env.NETWORK_MODE === "testnet";
if (!["local", "testnet"].includes(process.env.NETWORK_MODE || "local"))
  throw Error("Invalid network");
const app = express();
app.enable("case sensitive routing");
app.enable("strict routing");
app.disable("x-powered-by");
app.use((req, res, next) => {
  if (
    req.headers.host !== host + ":" + port ||
    (req.headers.origin && req.headers.origin !== origin)
  )
    return res.sendStatus(403);
  if (
    req.method === "POST" &&
    (!req.is("application/json") || req.get("X-Ennoia") !== "dashboard")
  )
    return res.sendStatus(403);
  res.set("Cache-Control", "no-store");
  res.set(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  next();
});
app.use(express.json({ limit: "4kb" }));
app.use(express.static("public"));
const keys = generateKeyPairSync("ed25519");
const local: Rail = {
  name: "Local simulation",
  async invoke() {
    return "local-" + randomUUID();
  },
  async purchase(j) {
    const first = await fetch(url(j));
    if (first.status !== 402) throw Error("Expected a payment challenge");
    const { challenge } = await first.json();
    if (challenge !== j.id + ":" + j.symbol + ":1")
      throw Error("Unexpected quote price");
    const res = await fetch(url(j), {
      headers: {
        "X-Demo-Signature": sign(
          null,
          Buffer.from(challenge),
          keys.privateKey,
        ).toString("base64"),
      },
    });
    if (!res.ok) throw Error("Demo payment failed");
    return res.json();
  },
};
const rail = live ? (await import("./stellar.ts")).stellar(app, url) : local;
mkdirSync("data", { recursive: true });
const market = new Market(
  "data/" + (live ? process.env.CONTRACT_ID : "demo") + ".sqlite",
  rail,
);
app.get("/quote", (req, res) => {
  const id = String(req.query.id),
    symbol = String(req.query.symbol);
  if (!tasks.some((t) => t === symbol) || !/^[a-f0-9-]{36}$/.test(id))
    return res.sendStatus(400);
  const quote = { id, symbol, usd: prices[symbol], time: Date.now() };
  if (live) return res.json(quote);
  const challenge = id + ":" + symbol + ":1";
  const sig = req.get("X-Demo-Signature");
  if (!sig) return res.status(402).json({ challenge });
  if (
    !verify(
      null,
      Buffer.from(challenge),
      keys.publicKey,
      Buffer.from(sig, "base64"),
    )
  )
    return res.sendStatus(403);
  const sale = { quote, receipt: "local-" + randomUUID() };
  market.db
    .prepare("INSERT OR IGNORE INTO sales VALUES(?,?)")
    .run(id, JSON.stringify(sale));
  res.json(
    JSON.parse(
      String(
        market.db.prepare("SELECT body FROM sales WHERE id=?").get(id)!.body,
      ),
    ),
  );
});
app.get("/api/state", (_, res) => res.json(market.state()));
app.post("/api/intents", async (req, res) => {
  const { symbol, reward, id } = req.body;
  res.status(201).json(await market.post(symbol, reward, id));
});
app.post("/api/intents/:id/:action", async (req, res) => {
  const { id, action } = req.params;
  if (!["cancel", "retry"].includes(action)) return res.sendStatus(404);
  res.json(await market.step(id, action));
});
app.use(((err, req, res, next) => {
  const message = String(err.message)
    .replace(/S[A-Z2-7]{55}/g, "[redacted]")
    .slice(0, 240);
  res.status(409).json({ error: message });
}) as express.ErrorRequestHandler);
app.listen(port, host, () => {
  console.log("Ennoia • " + origin + " • " + rail.name);
  setInterval(() => {
    if (!market.busy) market.step().catch(() => {});
  }, 1500);
});
