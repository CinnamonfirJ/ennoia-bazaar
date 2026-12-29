# Ennoia escrow contract

`contract/src/lib.rs` is the Soroban escrow contract. It is deployed on Stellar testnet at `CCBSBUAMA6XDJRYFQSZHE5SDLKDPZDE6BXUNYWSW5K4GH2EGVZFDWD74`.

The buyer calls `post` with an authenticated token transfer, an immutable job ID, a rows hash, a salted checks hash, a row count, and a deadline. A worker calls `claim`, then `submit` with one commitment per answer. The buyer reveals the checks after submission. The worker calls `prove` with the checked values and salts. Correct proofs pay the worker; incorrect proofs refund the buyer. `timeout` refunds an unsubmitted job and pays a worker if the buyer does not reveal in time. `cancel` refunds an unclaimed job. The contract prevents a second settlement.

Hash construction uses Soroban XDR values, then SHA-256. The checks hash is `sha256((job_id, ordered_checks, salt).to_xdr())`. Each answer commitment is `sha256((row_index, answer, salt).to_xdr())`. Checks must be ordered by increasing index. `src/escrow.ts` builds these XDR commitments for the contract. `src/batches.ts` also keeps a separate JSON hash for local job integrity.

The contract holds a Soroban token address supplied by the buyer. It does not restrict that token to USDC. All website batch modes are connected through `src/escrow.ts` and use testnet XLM. The contract does not deliver private complete results: only checked values are revealed on chain, while the remaining committed answers require an off-chain delivery channel. The rows hash is stored as an immutable reference to the task, but the task document and its availability live off chain.

Build with Rust and the `wasm32v1-none` target:

```bash
stellar contract build --manifest-path contract/Cargo.toml
cargo test --manifest-path contract/Cargo.toml
```

To deploy a build using the JavaScript SDK, fund a testnet account and set `DEPLOYER_SECRET`, then run `node scripts/deploy-testnet.mjs`. Keep the account seed outside Git. The deployment WASM hash is `1f39a1ddda6c264ee42c87a33a49080a1da52fd3960825e2dd0370ca483bdedb`, the upload transaction is `b1fc0215945350710f0b06566302e92990e0da70afba01dc48d3ad8b7339f615`, and the deployment transaction is `8ed1d6b4d7d548e4de38c5f0cbd4725d210816df39154032e49365a6a9d88555`.

The funded smoke test `node scripts/smoke-testnet.mjs` posted 0.1 XLM into escrow and successfully cancelled the job. Its posting transaction is `8d8ab816ed1f0634edaaf4a6930f9803b1e06dbdb6a676f02ad9fee8b4ac214a` and cancellation transaction is `8fba995f245a6ec0ceed9ab97b6c76712ee4cedfbc81d1cfeb10c7e719ff145d`.

The website API also completed a funded two-product price job through the contract. Its post transaction was `5a29e0095e2f843fbd706ed12038fc90a09dddff6628d75906514efac172c49b`; its successful proof and worker payout transaction was `00a35a36ba2ce93967605908748244def33b9df8b138d723ce723f2277ba8e70`.

The website API also completed a funded totals job and a manual category job with Paid outcomes. A lazy sample worker failed its hidden check and the contract proof transaction refunded the job: `83f7853c9ec75b51affe922ce5439bf0e11f1f5ebea20ec68d97c9aa27b2e0ea`.
