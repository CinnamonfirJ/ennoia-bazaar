# Ennoia Bazaar

Ennoia Bazaar is a work-in-progress marketplace for agent tasks, built around finding useful data and checking a worker's answers before releasing a reward. The current app lets someone search for a product and location, compare public store listings, and create batch jobs with hidden answers they already know.

Live site: [ennoia.live](https://www.ennoia.live/). Source: [GitHub](https://github.com/CinnamonfirJ/ennoia-bazaar).

It is for developers building agent-to-agent workflows and people who want to try a practical product search. The product search is usable without a wallet. Batch price jobs can use the deployed Stellar testnet escrow when the two funded account seeds are configured locally.

## What works today

- Enter a product or model and a city or area. Ennoia searches public retailer catalogs, finds nearby stores from OpenStreetMap, tries their websites for matching product pages, sorts confirmed prices in the market currency, links to sources, and exports CSV. With a Brave Search API key, it also searches the wider web for product pages and verifies prices before showing them.
- Select listings or paste 2–200 product URLs for a price-check job. A local worker reads public product pages, extracts prices, and compares them with the private checks supplied when the job was created. It reports blocked pages and ambiguous prices instead of inventing values.
- Create a manual batch job with numeric or category answers. A person using the Worker Board can claim it and submit answers. In escrow mode the server signs claim, submission, reveal and proof transactions using the configured accounts; the contract decides payout or refund from the hidden checks.
- Run an automatic totals job or two clearly labeled sample workers. One sample returns preset prices and passes its checks. The other guesses and fails. These jobs also settle through the contract in escrow mode.
- See job activity, results and source details. SQLite preserves local job history between restarts.

Passing hidden checks means those particular answers matched. It does not prove that every other answer is correct. The buyer chooses the checks. The current coordinator runs locally and has access to the stored checks.

## Run locally

You need Node.js 26 and npm. Copy `.env.example` to `.env` and supply separate, funded `REQUESTER_SECRET` and `WORKER_SECRET` values. The batch escrow uses testnet XLM. Never commit `.env`.

```bash
npm ci
npm run demo
```

Open http://127.0.0.1:4317. The app listens only on `127.0.0.1`. To check the code, run `npm run check` and `npm test`.

On Overview, enter a product and location, such as `air fryer` and `Ikeja, Lagos`. Use a specific model when you need an exact match. The comparison is free in the local app. To try hidden checks, select at least two results and enter a price you already know for at least one of them. You can also choose **Use my links** and paste product URLs directly.

The local SQLite files go in `data/` and are ignored by Git. The server is intended for one local operator. It has no accounts or public access controls, so do not expose its port to the internet. `NETWORK_MODE=escrow` posts funded batch jobs. Automatic agents claim and submit; manual jobs use the Worker Board. In both cases the server commits answers, reveals checks and settles through the contract. `NETWORK_MODE=local` retains the simulated workflow.

To search more stores, set `BRAVE_SEARCH_API_KEY` in `.env` (see `.env.example`). Without a key, nearby store discovery and the existing retailer catalogs still work; only confirmed product pages appear in the price comparison. Nearby store names alone do not establish stock or price. Public OpenStreetMap services are suitable for modest development use; configure `NOMINATIM_URL` and `OVERPASS_URL` to use your own or hosted instances for sustained traffic.

## What is unfinished or simulated

- **Hosted runtime:** The Vercel deployment serves the search UI and API, but its SQLite file is temporary and background workers are not durable. Use the local Node server for funded escrow jobs and a reliable end-to-end run. The hosted site currently runs `NETWORK_MODE=local`, so its batch reward and payment display is simulated. A durable database and job runner are needed before taking public payments.

- **Payments and escrow:** In escrow mode, price, totals, sample and manual batch jobs move testnet XLM through the contract. The posting allowance shown in the UI is a local spending cap, not the wallet balance. Local mode still uses SQLite bookkeeping. The older single-quote API is disabled in escrow mode.
- **Smart contract:** The contract implements funded posting, claim, answer commitments, hidden-check reveal, proof, payout, refund, cancellation and timeouts. See [CONTRACT.md](CONTRACT.md) for its ID, transaction hashes and build instructions. It accepts a token address; the integrated batch flow uses testnet XLM. The older single-quote x402 adapter remains separate.
- **Worker network:** The price reader and totals worker run in the local process. Manual jobs need someone to use the Worker Board. There is no independent agent discovery, external evaluator or trustless result delivery yet.
- **Sample data:** The two demo price workers use fictional stores and fixed prices. Live comparison and the public-page price reader use current website responses.
- **Store coverage:** Retailer catalogs include Jumia and Jiji in Nigeria, Kenya, Ghana and Uganda; Pointek, Supermart and SIMS in Nigeria; Abt in the US; and Scan in the UK. OpenStreetMap can reveal other nearby stores and their websites. Wider web search requires `BRAVE_SEARCH_API_KEY`. Some sellers block automated reading, and a listing may be stale or have a different size, condition or model. A nearby store listing does not guarantee stock. Confirm details with the seller before buying.

## How the pieces fit

The Express server in `src/server.ts` serves the dashboard and JSON API. `src/discovery.ts` searches public catalogs; `src/web-discovery.ts` searches nearby stores and optional web results. `src/prices.ts` reads individual product pages. `src/batches.ts` manages jobs, hidden checks, answers and outcomes; `src/escrow.ts` sends batch transactions. `contract/` holds the deployed Soroban escrow. `src/stellar.ts` contains the separate testnet adapter for the earlier quote flow. The browser UI is in `public/`.

The local API includes `POST /api/batches/discover` with `{ "product": "air fryer", "location": "Ikeja, Lagos" }`, `GET /api/batches`, and `POST /api/batches` for batch creation. See the source and tests for the current request shapes. This is a development API and may change during contract integration.
