# Ennoia contract handoff

Proposed interface for the separate Soroban implementation. Align **src/stellar.ts** with the generated bindings before the first testnet run. The backend currently assumes one requester and one deployed marketplace per database. It signs ordinary testnet transactions with separate requester and worker Ed25519 accounts. Provisioning, delegated wallet authorization and enforceable on-chain limits belong to the wallet and contract integration. Never pass an owner secret to this service.

| Method | Soroban parameters, in order | Expected behavior |
| --- | --- | --- |
| post | id BytesN<32>, task String, amount i128 | Authenticate configured requester, reject duplicate IDs and atomically fund escrow |
| get | id BytesN<32> | Return the job or None |
| claim | id BytesN<32>, worker Address | Authenticate worker and exclusively claim an open job |
| submit | id BytesN<32>, result BytesN<32> | Authenticate assigned worker, store digest once |
| release | id BytesN<32> | Authenticate requester and pay the assigned worker once after submission |
| cancel | id BytesN<32> | Refund open or expired escrow to the original funding account once |

The get response must expose task (String), amount (i128), worker (Address when claimed) and result (32 bytes when submitted). Include status and a ledger deadline for reconciliation. Task strings are XLM/USD, BTC/USD or ETH/USD. One USDC is 10,000,000 base units. The application accepts cent increments. The configured testnet SAC from @x402/stellar is CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA.

- ID is SHA-256 of the UTF-8 UUID including hyphens. The off-chain quote keeps the original UUID.
- Result is SHA-256 of UTF-8 compact JSON with ordered fields id, symbol, usd (decimal string), time (Unix milliseconds). Use digest() in src/market.ts. Only the digest goes on chain.
- The server enforces a rolling 24-hour gross posting budget of 10 USDC, including cancellations. Mirror the restriction in the wallet or contract. Local state cannot enforce limits against other clients.
- Local expiry is one hour. Coordinate ledger time with the API before deployment. Preserve state until payout or refund and prevent replay after expiry.
- For a Smart Account Kit C-address, replace the current transaction-source-only signing path with the wallet's authorization entry signer. Confirm who funds escrow, which invocation requires authorization and how spending policy applies to that invocation.
- Integration acceptance should cover unauthorized access, two competing claims, invalid submission, over-budget posting, repeated release, expiry refund and actual balance deltas. Check both the data payment and reward hashes on Stellar Expert.
