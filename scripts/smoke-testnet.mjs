import { randomBytes } from "node:crypto";
import { Address, Asset, Keypair, Networks, Operation, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";

const signer = Keypair.fromSecret(process.env.DEPLOYER_SECRET || "");
const contract = process.env.CONTRACT_ID || "CCBSBUAMA6XDJRYFQSZHE5SDLKDPZDE6BXUNYWSW5K4GH2EGVZFDWD74";
const server = new rpc.Server(process.env.RPC_URL || "https://soroban-testnet.stellar.org");
async function send(fn, args) {
  const account = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.invokeContractFunction({ contract, function: fn, args })).setTimeout(90).build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw Error(`${fn} send failed: ${JSON.stringify(sent.errorResult)}`);
  for (let i = 0; i < 25; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS") return sent.hash;
    if (result.status === "FAILED") throw Error(`${fn} transaction failed: ${sent.hash}`);
  }
  throw Error(`${fn} transaction pending: ${sent.hash}`);
}
const bytes = (data) => xdr.ScVal.scvBytes(data);
const id = randomBytes(32);
const post = await send("post", [
  bytes(id),
  Address.fromString(signer.publicKey()).toScVal(),
  Address.fromString(Asset.native().contractId(Networks.TESTNET)).toScVal(),
  nativeToScVal(1000000n, { type: "i128" }),
  bytes(randomBytes(32)),
  bytes(randomBytes(32)),
  nativeToScVal(2, { type: "u32" }),
  nativeToScVal(600, { type: "u64" }),
]);
const cancel = await send("cancel", [bytes(id)]);
console.log(JSON.stringify({ contract, post, cancel, jobId: id.toString("hex") }, null, 2));
