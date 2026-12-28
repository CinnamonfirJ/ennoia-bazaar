import {
  Address,
  Contract,
  Keypair,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
} from "@stellar/stellar-sdk";
import { createEd25519Signer, getUsdcAddress } from "@x402/stellar";
import { ExactStellarScheme as Buyer } from "@x402/stellar/exact/client";
import { ExactStellarScheme as Seller } from "@x402/stellar/exact/server";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import {
  x402Client,
  wrapFetchWithPayment,
  decodePaymentResponseHeader,
} from "@x402/fetch";
import { digest, type Rail, type Job } from "./market.ts";
import type { Express } from "express";
import { createHash } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
function env(key: string) {
  const value = process.env[key];
  if (!value) throw Error("Missing " + key);
  return value;
}
const network = "stellar:testnet";
export function stellar(app: Express, url: (j: Job) => string): Rail {
  const agent = Keypair.fromSecret(env("REQUESTER_SECRET"));
  const worker = Keypair.fromSecret(env("WORKER_SECRET"));
  const payTo = env("PROVIDER_ADDRESS");
  Address.fromString(payTo);
  if (new Set([agent.publicKey(), worker.publicKey(), payTo]).size !== 3)
    throw Error("Use separate agent and provider accounts");
  const contract = new Contract(env("CONTRACT_ID"));
  const server = new rpc.Server(
    process.env.RPC_URL || "https://soroban-testnet.stellar.org",
  );
  const facilitator = new HTTPFacilitatorClient({
    url: env("FACILITATOR_URL"),
  });
  const resource = new x402ResourceServer(facilitator).register(
    network,
    new Seller(),
  );
  app.use(
    paymentMiddleware(
      {
        "GET /quote": {
          accepts: [{ scheme: "exact", price: "$0.01", network, payTo }],
        },
      },
      resource,
    ),
  );
  const client = new x402Client().register(
    network,
    new Buyer(createEd25519Signer(env("WORKER_SECRET"), network)),
  );
  client.registerPolicy((_, offers) =>
    offers.filter(
      (o) =>
        o.network === network &&
        o.amount === "100000" &&
        o.asset === getUsdcAddress(network) &&
        o.payTo === payTo,
    ),
  );
  const buy = wrapFetchWithPayment(fetch, client);
  return {
    name: "Stellar Testnet",
    external: true,
    async purchase(j) {
      const res = await buy(url(j), {
        redirect: "error",
        signal: AbortSignal.timeout(90000),
      });
      const hdr = res.headers.get("payment-response");
      if (!res.ok || !hdr)
        throw Error(
          "Missing x402 settlement. Check the worker account before retrying.",
        );
      const r = decodePaymentResponseHeader(hdr);
      if (!r.success || !r.transaction || r.network !== network)
        throw Error("Invalid x402 settlement");
      return { receipt: r.transaction, quote: await res.json() };
    },
    async invoke(action, j) {
      const signer = action === "claim" || action === "submit" ? worker : agent;
      const id = nativeToScVal(createHash("sha256").update(j.id).digest());
      const args = [id];
      if (action === "post")
        args.push(
          nativeToScVal(j.symbol + "/USD"),
          nativeToScVal(BigInt(j.reward) * 100000n, { type: "i128" }),
        );
      if (action === "claim")
        args.push(Address.fromString(worker.publicKey()).toScVal());
      if (action === "submit") args.push(nativeToScVal(digest(j.quote!)));
      let account = await server.getAccount(signer.publicKey());
      const build = (method: string, params: typeof args) =>
        new TransactionBuilder(account, {
          fee: "10000",
          networkPassphrase: Networks.TESTNET,
        })
          .addOperation(contract.call(method, ...params))
          .setTimeout(90)
          .build();
      if (action !== "post") {
        const sim = await server.simulateTransaction(build("get", [id]));
        if (!rpc.Api.isSimulationSuccess(sim) || !sim.result)
          throw Error("Could not read escrow");
        const job = scValToNative(sim.result.retval);
        if (
          !job ||
          Number(job.amount) !== j.reward * 100000 ||
          job.task !== j.symbol + "/USD"
        )
          throw Error("Escrow mismatch");
        if (
          action === "release" &&
          (!Buffer.from(job.result).equals(digest(j.quote!)) ||
            job.worker !== worker.publicKey())
        )
          throw Error("On-chain submission mismatch");
        account = await server.getAccount(signer.publicKey());
      }
      const tx = await server.prepareTransaction(build(action, args));
      tx.sign(signer);
      const sent = await server.sendTransaction(tx);
      if (!["PENDING", "DUPLICATE"].includes(sent.status))
        throw Error("Rejected by Stellar " + sent.status);
      for (let n = 0; n < 45; n++) {
        await wait(1500);
        const r = await server.getTransaction(sent.hash);
        if (r.status === "SUCCESS") return sent.hash;
        if (r.status === "FAILED")
          throw Error("Failed transaction " + sent.hash);
      }
      throw Error("Check pending transaction " + sent.hash);
    },
  };
}
