import { createHash, randomBytes } from "node:crypto";
import { Address, Asset, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import type { Batches } from "./batches.ts";
import { collect } from "./prices.ts";

const bytes = (b: Uint8Array) => xdr.ScVal.scvBytes(b);
const vector = (items: xdr.ScVal[]) => xdr.ScVal.scvVec(items);
const digest = (value: xdr.ScVal) => createHash("sha256").update(value.toXDR()).digest();
const sym = (s: string) => xdr.ScVal.scvSymbol(s);
function checkValue(index: number, value: string) {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: sym("index"), val: nativeToScVal(index, { type: "u32" }) }),
    new xdr.ScMapEntry({ key: sym("value"), val: nativeToScVal(value, { type: "string" }) }),
  ]);
}
type Check = { index: number; value: string };
export class Escrow {
  buyer: Keypair;
  worker: Keypair;
  server: rpc.Server;
  contract: string;
  asset: string;
  constructor() {
    this.buyer = Keypair.fromSecret(process.env.REQUESTER_SECRET || "");
    this.worker = Keypair.fromSecret(process.env.WORKER_SECRET || "");
    if (this.buyer.publicKey() === this.worker.publicKey()) throw Error("Use separate requester and worker accounts");
    this.contract = process.env.BATCH_CONTRACT_ID || "CCBSBUAMA6XDJRYFQSZHE5SDLKDPZDE6BXUNYWSW5K4GH2EGVZFDWD74";
    this.asset = Asset.native().contractId(Networks.TESTNET);
    this.server = new rpc.Server(process.env.RPC_URL || "https://soroban-testnet.stellar.org");
  }
  async send(signer: Keypair, fn: string, args: xdr.ScVal[]) {
    let sent: Awaited<ReturnType<typeof this.server.sendTransaction>> | undefined;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const account = await this.server.getAccount(signer.publicKey());
        const tx = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: Networks.TESTNET })
          .addOperation(Operation.invokeContractFunction({ contract: this.contract, function: fn, args })).setTimeout(90).build();
        const prepared = await this.server.prepareTransaction(tx);
        prepared.sign(signer);
        sent = await this.server.sendTransaction(prepared);
        break;
      } catch (e) {
        if (attempt === 4 || !/preflight queue full|rate limit|429|503/i.test(String((e as Error)?.message || JSON.stringify(e)))) throw e;
        await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      }
    }
    if (!sent) throw Error(`${fn} could not be submitted`);
    if (sent.status === "ERROR") throw Error(`${fn} transaction rejected`);
    for (let i = 0; i < 30; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
      const result = await this.server.getTransaction(sent.hash);
      if (result.status === "SUCCESS") return sent.hash;
      if (result.status === "FAILED") throw Error(`${fn} transaction failed: ${sent.hash}`);
    }
    throw Error(`${fn} pending: ${sent.hash}`);
  }
  jobId(id: string) { return createHash("sha256").update(id).digest(); }
  async post(id: string, rows: string[], checks: Check[], reward: number) {
    const job = this.jobId(id), salt = randomBytes(32);
    const ordered = [...checks].sort((a, b) => a.index - b.index);
    const checkVec = vector(ordered.map((c) => checkValue(c.index, c.value)));
    const checkHash = digest(vector([bytes(job), checkVec, bytes(salt)]));
    const rowsHash = createHash("sha256").update(JSON.stringify(rows)).digest();
    const hash = await this.send(this.buyer, "post", [bytes(job), Address.fromString(this.buyer.publicKey()).toScVal(), Address.fromString(this.asset).toScVal(), nativeToScVal(BigInt(reward) * 100000n, { type: "i128" }), bytes(rowsHash), bytes(checkHash), nativeToScVal(rows.length, { type: "u32" }), nativeToScVal(3600, { type: "u64" })]);
    return { hash, salt: salt.toString("hex") };
  }
  claim(id: string) { return this.send(this.worker, "claim", [bytes(this.jobId(id)), Address.fromString(this.worker.publicKey()).toScVal()]); }
  cancel(id: string) { return this.send(this.buyer, "cancel", [bytes(this.jobId(id))]); }
  async finish(id: string, answers: string[], checks: Check[], checkSalt: string) {
    const job = bytes(this.jobId(id));
    const answerSalts = answers.map(() => randomBytes(32));
    const commitments = answers.map((answer, i) => bytes(digest(vector([nativeToScVal(i, { type: "u32" }), nativeToScVal(answer, { type: "string" }), bytes(answerSalts[i])]))));
    const submit = await this.send(this.worker, "submit", [job, vector(commitments)]);
    const ordered = [...checks].sort((a, b) => a.index - b.index);
    const reveal = await this.send(this.buyer, "reveal", [job, vector(ordered.map((c) => checkValue(c.index, c.value))), bytes(Buffer.from(checkSalt, "hex"))]);
    const proofs = ordered.map((c) => xdr.ScVal.scvMap([
      new xdr.ScMapEntry({ key: sym("index"), val: nativeToScVal(c.index, { type: "u32" }) }),
      new xdr.ScMapEntry({ key: sym("salt"), val: bytes(answerSalts[c.index]) }),
      new xdr.ScMapEntry({ key: sym("value"), val: nativeToScVal(answers[c.index], { type: "string" }) }),
    ]));
    const prove = await this.send(this.worker, "prove", [job, vector(proofs)]);
    return { submit, reveal, prove };
  }
  async runWeb(batches: Batches, id: string, salt: string) {
    const b = batches.all().find((job) => job.id === id)!;
    try {
      const { output, errors } = await collect(b.rows, b.query || "", () => {});
      if (errors.some(Boolean)) {
        await this.cancel(id);
        const j = batches.all().find((job) => job.id === id)!;
        j.errors = errors; j.status = "Refunded"; batches.save(j);
        return;
      }
      if (b.status === "Open") {
        await this.claim(id);
        batches.action(id, "claim");
      }
      const answers = output.map((x) => x.amount);
      const receipts = await this.finish(id, answers, b.checks, salt);
      batches.action(id, "submit", answers, receipts.prove, output);
      batches.action(id, "settle");
      const settled = batches.all().find((job) => job.id === id)!;
      if (settled.status === "Failed") {
        settled.status = "Refunded";
        settled.log.push({ at: Date.now(), text: "Escrow refunded · " + receipts.prove });
        batches.save(settled);
      }
    } catch (e) {
      const j = batches.all().find((job) => job.id === id)!;
      j.errors = [String(e)]; j.log.push({ at: Date.now(), text: "Contract action needs attention" }); batches.save(j);
      console.error("Batch escrow", e);
    }
  }
}
