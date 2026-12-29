import express from "express";
import { Batches, catalog, norm } from "./batches.ts";
import { discover } from "./discovery.ts";
import { randomUUID, generateKeyPairSync, sign, verify } from "node:crypto";
import { Market, prices, tasks, type Job, type Rail } from "./market.ts";
import { mkdirSync } from "node:fs";
import { Escrow } from "./escrow.ts";
const port = Number(process.env.PORT || 4317);
const host = "127.0.0.1";
const origin = "http://" + host + ":" + port;
const onVercel = !!process.env.VERCEL;
const url = (j: Job) => origin + "/quote?id=" + j.id + "&symbol=" + j.symbol;
const live = process.env.NETWORK_MODE === "testnet";
const escrowMode = process.env.NETWORK_MODE === "escrow";
if (
  !["local", "testnet", "escrow"].includes(process.env.NETWORK_MODE || "local")
)
  throw Error("Invalid network");
const app = express();
app.enable("case sensitive routing");
app.enable("strict routing");
app.disable("x-powered-by");
app.use((req, res, next) => {
  const requestOrigin = onVercel ? "https://" + req.headers.host : origin;
  if (
    (!onVercel && req.headers.host !== host + ":" + port) ||
    (req.headers.origin && req.headers.origin !== requestOrigin)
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
app.use(express.json({ limit: "512kb" }));
app.get("/", (_req, res) => res.redirect(302, "/index.html"));
app.use(express.static("public"));
app.use("/icons", express.static("node_modules/lucide-static/icons"));
app.use(
  "/fonts",
  express.static("node_modules/@fontsource-variable/manrope/files"),
);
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
const dataDir = onVercel ? "/tmp/ennoia" : "data";
mkdirSync(dataDir, { recursive: true });
const market = new Market(
  dataDir +
    "/" +
    (escrowMode
      ? "escrow-" + (process.env.BATCH_CONTRACT_ID || "default")
      : live
        ? process.env.CONTRACT_ID
        : "demo") +
    ".sqlite",
  rail,
);
app.get("/quote", (req, res) => {
  if (escrowMode) return res.sendStatus(404);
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
const batches = new Batches(market.db);
const escrow = escrowMode ? new Escrow() : null;
app.post("/api/batches/discover", async (req, res) => {
  const { product, location } = req.body;
  res.json(await discover(product, location));
});
app.get("/api/batches", (_, res) =>
  res.json({
    ...batches.state(),
    asset: escrowMode ? "XLM" : "USDC",
    escrow: escrowMode,
  }),
);
app.post("/api/batches", async (req, res) => {
  if (live) throw Error("Use escrow mode for batch jobs.");
  const job = batches.post(req.body);
  if (escrow) {
    const stored = batches.all().find((b) => b.id === job.id)!;
    try {
      const posted = await escrow.post(
        stored.id,
        stored.rows,
        stored.checks,
        stored.reward,
      );
      stored.chainSalt = posted.salt;
      stored.log.push({
        at: Date.now(),
        text: "Escrow funded · " + posted.hash,
      });
      batches.save(stored);
      if (stored.mode !== "manual")
        void escrow.runAuto(batches, stored.id, posted.salt);
    } catch (e) {
      stored.status = "Refunded";
      stored.errors = [String(e)];
      batches.save(stored);
      throw e;
    }
  }
  res.status(201).json(batches.state().jobs.find((b) => b.id === job.id));
});
app.post("/api/batches/:id/:action", async (req, res) => {
  const { id, action } = req.params;
  if (
    !["cancel", "claim", "submit"].includes(action) ||
    !batches
      .all()
      .some((b) => b.id === id && (action === "cancel" || b.mode === "manual"))
  )
    return res.sendStatus(403);
  if (escrow) {
    const job = batches.all().find((b) => b.id === id)!;
    if (action === "cancel") await escrow.cancel(id);
    else if (action === "claim") await escrow.claim(id);
    else if (action === "submit") {
      if (
        !job.chainSalt ||
        !Array.isArray(req.body.answers) ||
        req.body.answers.length !== job.rows.length
      )
        throw Error("Submit one answer per row.");
      const answers = req.body.answers.map((value: unknown) => {
        if (typeof value !== "string") throw Error("Answers must be text.");
        return norm(value, job.kind);
      });
      const receipts = await escrow.finish(
        id,
        answers,
        job.checks,
        job.chainSalt,
      );
      batches.action(id, "submit", answers, receipts.prove);
      batches.action(id, "settle");
      const settled = batches.all().find((b) => b.id === id)!;
      if (settled.status === "Failed") {
        settled.status = "Refunded";
        settled.log.push({
          at: Date.now(),
          text: "Escrow refunded · " + receipts.prove,
        });
        batches.save(settled);
      }
      return res.json(batches.state().jobs.find((b) => b.id === id));
    }
  }
  res.json(batches.action(id, action, req.body.answers));
});
app.get("/sample-data/:id", (req, res) => {
  if (escrowMode) return res.sendStatus(404);
  const challenge = "catalog:" + req.params.id + ":1";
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
  res.json({ answers: catalog, receipt: "local-" + req.params.id });
});
async function buyCatalog(id: string) {
  const endpoint = origin + "/sample-data/" + id;
  const first = await fetch(endpoint);
  if (
    first.status !== 402 ||
    (await first.json()).challenge !== "catalog:" + id + ":1"
  )
    throw Error("Invalid sample price");
  const response = await fetch(endpoint, {
    headers: {
      "X-Demo-Signature": sign(
        null,
        Buffer.from("catalog:" + id + ":1"),
        keys.privateKey,
      ).toString("base64"),
    },
  });
  if (!response.ok) throw Error("Sample payment failed");
  return response.json();
}
app.get("/api/state", (_, res) =>
  escrowMode ? res.sendStatus(404) : res.json(market.state()),
);
app.post("/api/intents", async (req, res) => {
  if (escrowMode) return res.sendStatus(404);
  const { symbol, reward, id } = req.body;
  res.status(201).json(await market.post(symbol, reward, id));
});
app.post("/api/intents/:id/:action", async (req, res) => {
  if (escrowMode) return res.sendStatus(404);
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
if (!onVercel)
  app.listen(port, host, (err?: Error) => {
    if (err) throw err;
    let running = false;
    if (!live && !escrowMode)
      setInterval(async () => {
        if (running) return;
        running = true;
        try {
          await batches.tick(buyCatalog);
        } catch (e) {
          console.error(e);
        } finally {
          running = false;
        }
      }, 1800);
    console.log(
      "Ennoia • " + origin + " • " + (escrowMode ? "Batch escrow" : rail.name),
    );
    if (escrow)
      for (const job of batches.all()) {
        if (
          job.chainSalt &&
          job.mode !== "manual" &&
          ["Open", "Claimed"].includes(job.status)
        )
          void escrow.runAuto(batches, job.id, job.chainSalt);
      }
    if (escrow) {
      let expiring = false;
      setInterval(async () => {
        if (expiring) return;
        expiring = true;
        try {
          await escrow.expire(batches);
        } finally {
          expiring = false;
        }
      }, 60000);
    }
    if (!escrowMode)
      setInterval(() => {
        if (!market.busy) market.step().catch(() => {});
      }, 1500);
  });
export default app;
