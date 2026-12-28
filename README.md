# Ennoia

Post a batch of questions, include a few private checks and release the reward when every check matches. Passing a sample does not establish that every answer is accurate.

## Run locally

On Overview, enter a product or model and a city or area, then choose Compare. Add the country for less common locations. The comparison reads public catalog listings directly. Prices are sorted in the market currency. Local results use the seller area from Jiji when available. Online offers do not guarantee local inventory, shipping or pickup. Compare sizes, model variants and condition before choosing. Filter by source, export CSV or select multiple offers to run an optional separate hidden-check job. The latter visits the product URLs again and may fail if a merchant blocks access or changes a price.

POST /api/batches/discover accepts {"product":"air fryer","location":"Ikeja, Lagos"}. This lookup has no reward or worker claim. The product goes to the selected public catalogs and the area goes to the regional listings search. Coverage is limited to Jumia and Jiji in Nigeria, Kenya, Ghana and Uganda, plus Pointek, Supermart and SIMS in Nigeria. The US and UK have single online catalog coverage via Abt and Scan respectively. Retailer availability and markup can change. Unreadable sources appear separately.

Use Node 26. Run `npm ci`, then `npm run demo`. Open http://127.0.0.1:4317. Use one process per database. Run `npm run check` and `npm test` for validation.

- **Live price agent** reads 2–200 public product URLs automatically. Use one URL per line. Enter the product name or model for store homepages, or leave it blank for a mix of direct product pages. The title describes the job. The product field controls matching. Store search uses public links and GET search forms. A single matching product is required. The worker reads HTML product offers, metadata and visible prices. It does not log in, run store JavaScript, bypass blocks or convert currencies. Enter checks as decimal prices in the listed currency without grouping separators. Out-of-stock listings can still have prices. Review availability, source and retrieval time in the results or CSV.
- **Missing prices** return the reward and restore the posting allowance. Edit flagged URLs and set fresh checks. A wrong hidden answer withholds results and triggers the usual delayed refund. The live worker never skips checks on timeout. Payments are simulated.
- **Custom manual jobs** accept a description, 2–200 rows, numeric or category answers, a reward and private checks. Select Worker board, then open the job from that view to claim it and paste one answer per line. The board is shared within this local workspace.
- **Totals agent** computes sums from your own rows of comma-separated nonnegative integers. Each row accepts 2–50 integers of up to eight digits each.
- **Price comparison** uses 20 fictional stores and five preset prices. The honest worker buys the sample catalog via a simulated signed HTTP 402 retry. The lazy worker guesses every answer and skips the purchase. Both scenarios can be run from Overview. Try changing a known answer to test a mismatch.
- **Delivery** is available in job details after payout. Download the results as CSV. Amounts are simulated USDC. The 10 USDC batch posting allowance counts gross postings over the last 24 hours, even after refunds.

## Integration

GET /api/batches returns job summaries, sample store names and available cents. Send JSON with X-Ennoia set to dashboard on POST requests. This loopback service has no user authentication. Keep it private.

POST /api/batches accepts the following body.

```json
{"title":"Route tickets","kind":"category","mode":"manual","rows":["Wrong invoice","App crashes","Duplicate charge"],"checks":[{"index":0,"value":"Billing"}],"reward":"1.00"}
```

Modes are web, manual, sum, honest and lazy. Use mode web with kind number, URL rows and an optional query string for the product name. Checks use zero-based indices. Only manual jobs need a worker to POST /api/batches/{id}/claim with {} and then /api/batches/{id}/submit with {"answers":["Billing","Technical","Billing"]}. Cancel open jobs via /api/batches/{id}/cancel. Category checks ignore case and surrounding spaces. Numeric checks use exact decimal equality after normalization.

SQLite persists jobs in data/demo.sqlite. A local coordinator seals inputs, locks submissions and compares checks automatically. Unsubmitted jobs expire after one hour. Mismatches refund after five seconds. If the coordinator misses the 30-second reveal window after lock, the worker gets paid. The HTTP interface withholds checks and unreleased answers. A database operator can inspect local records. This is a simulation of the planned contract rules.

## Stellar handoff

See [CONTRACT.md](CONTRACT.md). The old single-quote endpoints and Stellar x402 adapter remain available separately for integration testing. Existing quote history stays in /api/state. The new dashboard uses its own batch ledger. Batch posting is disabled in testnet mode pending contract integration. No live settlement has been verified.
