# Ennoia batch settlement handoff

The contract is maintained separately. These are interface requirements, pending agreement with its author. The TypeScript reference model is src/batches.ts. The earlier single-quote adapter in src/stellar.ts cannot settle batches.

1. At posting, bind an immutable job ID, requester, ordered rows, answer type, check count, salted commitment to private index/value pairs, reward, token and deadlines. Hold the reward and enforce spending authority. The worker must have no access to the test positions or values.
2. Allow one authenticated claim. Permit cancellation before claim, and refund if the worker misses the submission deadline.
3. Lock one complete ordered answer commitment from the worker before any reveal. Reject replacements. Agree on canonical serialization and test vectors with the backend. The local service uses SHA-256 over JSON arrays with a private salt and normalized checks. It is a single-process reference, not a protocol for independent signers.
4. Verify the committed checks, then compare every checked answer against the locked submission. Require all matches. Pay and unlock the full answer set together. A mismatch should withhold results and refund after the deadline. A missing buyer reveal after valid worker lock must allow worker payout. Prevent duplicate claims, releases and refunds.
5. Define private result delivery before deployment. Never submit plaintext private answers to a public ledger. Hashes alone do not deliver data or guarantee its availability. Specify proof or key-release mechanics with the contract team before advertising trustless exchange.
6. Expose job state, deadlines, proof references, outcome and payment hashes for reconciliation. Test altered commitments, unauthorized actions, silent buyer, worker timeout and balance changes with funded testnet accounts.

The current worker data purchase uses a local sample endpoint. The existing Stellar x402 integration protects /quote only. Connect a batch data provider and check the correct asset, amount, network and destination before live purchases.
