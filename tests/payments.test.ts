import { test } from "node:test";
import assert from "node:assert/strict";
import { Market } from "../src/market.ts";
import { stellar } from "../src/stellar.ts";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { getUsdcAddress } from "@x402/stellar";
import { once } from "node:events";
import express from "express";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
test("an ambiguous charge cannot be replayed", async () => {
  let calls = 0;
  const m = new Market(":memory:", {
    external: true,
    name: "offline",
    async invoke() {
      return "tx";
    },
    async purchase() {
      calls++;
      throw Error("lost response");
    },
  });
  const j = await m.post("ETH", "1");
  await m.step();
  await assert.rejects(m.step(), /lost response/);
  await assert.rejects(m.step(j.id), /unresolved/);
  assert.equal(calls, 1);
});
test("testnet paywall challenges with correct USDC amount and recipient", async (t) => {
  const listen = async (app: express.Express) => {
    const server: Server = app.listen(0, "127.0.0.1");
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
    await once(server, "listening");
    return "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  };
  const facilitator = express();
  facilitator.get("/supported", (_, res) =>
    res.json({
      kinds: [{ x402Version: 2, network: "stellar:testnet", scheme: "exact" }],
      extensions: [],
      signers: {},
    }),
  );
  Object.assign(process.env, {
    FACILITATOR_URL: await listen(facilitator),
    WORKER_SECRET: Keypair.random().secret(),
    REQUESTER_SECRET: Keypair.random().secret(),
    PROVIDER_ADDRESS: Keypair.random().publicKey(),
    CONTRACT_ID: StrKey.encodeContract(Buffer.alloc(32)),
  });
  const app = express();
  stellar(app, () => {
    throw Error("unexpected purchase");
  });
  app.get("/quote", (_, res) => res.json({ data: "private" }));
  const response = await fetch(
    (await listen(app)) + "/quote?id=abc&symbol=XLM",
  );
  assert.equal(response.status, 402);
  const challenge = JSON.parse(
    Buffer.from(response.headers.get("payment-required")!, "base64").toString(),
  );
  const offer = challenge.accepts[0];
  assert.equal(offer.asset, getUsdcAddress("stellar:testnet"));
  assert.equal(offer.payTo, process.env.PROVIDER_ADDRESS);
  assert.equal(offer.amount, "100000");
});
