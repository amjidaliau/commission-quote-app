# CLAUDE.md

Guide for AI coding agents (and people) working in this repository. Read `README.md` first, then `docs/DESIGN_DECISIONS.md`.

## Commands

```bash
npm install && npm run dev     # web :5190, BFF :4000, vendor mock :4010 (creates .env on first run)
npm test                       # all tests (Vitest projects: contract, vendor-mock, api, web)
npx vitest run --project api   # one project
npm run check                  # lint, format check, typecheck, tests, build: run before every commit
docker compose up --build      # full stack on :8080
```

## Rules that must hold

- **The vendor api-key never reaches the browser.** The web app only calls same-origin `/api/*`. No `VITE_*` variable may hold a secret.
- **The contract lives in `packages/contract`.** Change a schema or limit there, never by redefining it in a service or the UI. Requests are strict; vendor responses are tolerant and always validated.
- **The BFF decides from vendor HTTP status codes only**, never from a vendor error body (the contract does not define one).
- **Only retryable failures are retried** (timeout, network, 5xx, 429), always with the same idempotency key.
- **User-facing errors** say what happened and what to do next, in plain words: no HTTP codes, endpoint names or stack traces. Wording lives in `apps/web/src/features/quote/errorMessages.ts`.
- **Money is integer cents, rates are basis points**, until the final conversion.
- **Colours live in the theme tokens** at the top of `apps/web/src/styles.css`. Components use tokens, never raw colours, so a re-brand is one block. Light is the default; dark is opt-in from the header toggle.
- **Inject randomness and time** (`random`, `sleep`, `now`) so failure-path tests stay deterministic.

## Layout

- `services/*/src/app.ts` builds the server from injected dependencies; `server.ts` reads env and listens. Tests use `app.ts`.
- `services/api/src/vendor/commissionQuoteClient.ts`: everything about talking to the vendor.
- `services/api/src/errors.ts`: the single mapping from failures to the browser error envelope.
- `apps/web/src/features/quote/`: form parsing, the request state machine, and the views.

## Adding a field to the quote request

1. Add it to `quoteRequestSchema` in `packages/contract/src/quote.ts`, with a test.
2. Use it in the mock's pricing (`services/vendor-mock/src/commission.ts`) if it affects the price.
3. Add the input to `QuoteForm.tsx` and the parsing to `parseLoanForm.ts`, with tests.
4. Update `docs/vendor-commission-quote-api.openapi.yaml`.
