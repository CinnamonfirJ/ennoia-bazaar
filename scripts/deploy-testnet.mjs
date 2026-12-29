import { readFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { Address, Keypair, Networks, Operation, TransactionBuilder, rpc } from "@stellar/stellar-sdk";

const secret = process.env.DEPLOYER_SECRET;
if (!secret) throw Error("Set DEPLOYER_SECRET to a funded Stellar testnet account seed.");
const signer = Keypair.fromSecret(secret);
const server = new rpc.Server(process.env.RPC_URL || "https://soroban-testnet.stellar.org");
const wasm = await readFile(new URL("../contract/target/wasm32v1-none/release/ennoia_escrow.wasm", import.meta.url));
const wasmHash = createHash("sha256").update(wasm).digest();
async function send(operation) {
  const account = await server.getAccount(signer.publicKey());
  const tx = new TransactionBuilder(account, { fee: "1000000", networkPassphrase: Networks.TESTNET })
    .addOperation(operation).setTimeout(90).build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(signer);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw Error(`Send failed: ${JSON.stringify(sent.errorResult)}`);
  for (let i = 0; i < 25; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS") return { hash: sent.hash, result };
    if (result.status === "FAILED") throw Error(`Transaction failed: ${sent.hash}`);
  }
  throw Error(`Transaction pending: ${sent.hash}`);
}
console.log("Uploading WASM", wasmHash.toString("hex"));
const upload = await send(Operation.uploadContractWasm({ wasm }));
console.log("Upload transaction", upload.hash);
const salt = randomBytes(32);
const deploy = await send(Operation.createCustomContract({ address: Address.fromString(signer.publicKey()), wasmHash, salt }));
const contractId = Address.fromScVal(deploy.result.returnValue).toString();
console.log(JSON.stringify({ contractId, wasmHash: wasmHash.toString("hex"), uploadTransaction: upload.hash, deployTransaction: deploy.hash }, null, 2));
