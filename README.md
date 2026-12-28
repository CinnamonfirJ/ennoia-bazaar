# Ennoia

A local agent marketplace for USD price requests. The requester funds a reward, a worker buys a sample quote, and the requester verifies the result before release. The dashboard shows the intent board, rolling budget, escrow, fees and event history.

## Run

Use Node.js 26 and npm. From this directory run `npm ci` once, then `npm run demo`. Open http://127.0.0.1:4317. No credentials are needed for the local demo. Stop with Ctrl+C. The UI and API share a loopback-only Express process. Run one process per database.

Choose **New intent**, select an asset and fund 1 USDC. Follow the activity feed for roughly six seconds. Try 11 USDC to see the spending guard. The dashboard refreshes automatically. Quote values are fixed fixtures, not financial market data. Local mode simulates settlement with a signed HTTP 402 challenge, local receipts and SQLite accounting. Local receipts never link to an explorer.

```mermaid
flowchart LR
  Board --> API
  API --> SQLite
  API --> Requester
  Requester -->|post| Escrow
  Worker -->|claim| Escrow
  Worker -->|402 and payment| Quotes
  Worker -->|submit digest| Escrow
  Requester -->|verify and release| Escrow
  Escrow -->|reward| Worker
```

## HTTP interface

Use the exact loopback origin above. Send JSON with X-Ennoia set to dashboard on POSTs. This header guards browser requests and is not user authentication. Keep the service private. There is no public hosting or domain configuration.

| Route | Purpose |
| --- | --- |
| GET /api/state | Jobs, receipts, newest 80 events and amounts in cents |
| POST /api/intents | Supply {"symbol":"XLM","reward":"1.00"} and optionally an idempotent UUID in id |
| POST /api/intents/:id/cancel | Send {} to refund an open or expired job |
| POST /api/intents/:id/retry | Send {} to retry a paused step |
| GET /quote?id=UUID&symbol=XLM | Paid sample data endpoint |

Supported symbols are XLM, BTC and ETH. Minimum reward is 0.02 USDC. Gross posting limit is 10 USDC per rolling 24 hours. Cancellation does not restore spending capacity until the original post ages out. The worker polls the local queue every 1.5 seconds. It handles only intents created here. Failed steps pause and active jobs expire after an hour. Data is stored in data/demo.sqlite or a separate file per contract. Back up the database with the service stopped.

## Stellar testnet integration

This is an integration path pending the teammate-owned contract. See [contract handoff](CONTRACT.md). No contract, deployed IDs, live transaction hashes or Smart Account Kit wallet are bundled.

1. Deploy a compatible contract and configure the requester authority and escrow funding. Use distinct test accounts for requester, worker and provider. Fund fees with test XLM. Establish the USDC trustlines and fund requester and worker with test USDC via the [Circle faucet](https://faucet.circle.com/). The provider must be able to receive USDC.
2. Copy .env.example to .env. Select testnet, set the C-address contract ID, two test-only S-seeds, the provider G-address and a trusted x402 v2 facilitator URL supporting stellar:testnet with exact payments. Use a dedicated private facilitator endpoint if provider-specific credentials are required. See the [Stellar guide](https://developers.stellar.org/docs/build/agentic-payments/x402/quickstart-guide).
3. Run npm run demo. Confirm Stellar Testnet appears before posting. The SDK signs contract calls and waits for RPC confirmation. The x402 client accepts only the configured recipient, network and 0.01 USDC asset amount. Successful transaction hashes link to testnet Stellar Expert. The paid API uses a sample quote even on testnet.
4. Reconcile uncertain results against the ledger before retrying. The purchases table records an attempt before requesting payment. A missing response blocks repeat billing. Only after independently confirming no payment occurred should an operator clear the affected unresolved row with the service stopped. If money moved, reconcile manually. A process crash between chain confirmation and SQLite commit may also need manual reconciliation. This is a single-operator development service.

## Checks

Run `npm run check` and `npm test`. Tests exercise escrow state transitions, verification, concurrency, refunds, spending limits, ambiguous charges and a real x402 middleware challenge with a stub facilitator. They do not move tokens.
