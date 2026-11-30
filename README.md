# Commission Quote App

Lending Platform staff enter loan details and get a commission quote from a third-party vendor's Commission Quote API. The vendor API is not built yet, so this repository also contains a mock of it, built to the agreed contract and authentication rules.

```
Browser (React)  ──/api/quotes──▶  BFF (Fastify)  ──api-key──▶  Vendor Commission Quote API (mock)
   no secrets          same origin    holds the key,                 api-key auth, random failures,
                                       timeouts, retries,             idempotent replay
                                       validation, error mapping
```

## Contents

- [Quick start](#quick-start)
- [Running the tests](#running-the-tests)
- [Repository layout](#repository-layout)
- [How it works](#how-it-works)
- [Edge cases and how they are handled](#edge-cases-and-how-they-are-handled)
- [Security](#security)
- [Configuration](#configuration)
- [AI usage](#ai-usage)
- [Trade-offs and what I'd do next](#trade-offs-and-what-id-do-next)

Further reading: [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md) (why it is built this way) and [docs/vendor-commission-quote-api.openapi.yaml](docs/vendor-commission-quote-api.openapi.yaml) (the vendor contract as mocked).

## Quick start

**Prerequisites:** Node.js 20.12 or later (22 recommended, see `.nvmrc`) and npm. Docker is optional.

```bash
npm install
npm run dev
```

Then open **http://localhost:5190**. (Port 5190 rather than Vite's usual 5173, so it doesn't clash with other local projects.)

`npm run dev` first runs `npm run setup`, which creates `.env` from `.env.example` with a freshly generated vendor API key, if `.env` does not exist yet. It then starts three processes:

| Process  | URL                   | What it is                                             |
| -------- | --------------------- | ------------------------------------------------------ |
| `web`    | http://localhost:5190 | React app (Vite dev server, proxies `/api` to the BFF) |
| `api`    | http://127.0.0.1:4000 | Backend-for-frontend                                   |
| `vendor` | http://127.0.0.1:4010 | Mock vendor Commission Quote API                       |

### Seeing the failure handling

The mock fails about 25% of calls (20% errors, 5% hangs), but the BFF retries, so a user sees an error on roughly 1 to 2% of clicks. To see the error states on demand, make the vendor always fail:

```bash
VENDOR_FAILURE_RATE=1 VENDOR_TIMEOUT_RATE=0 npm run dev   # "service unavailable" with Try again
VENDOR_FAILURE_RATE=0 VENDOR_TIMEOUT_RATE=1 npm run dev   # timeout after the ~8 s budget
```

You can also call the APIs directly:

```bash
# Through the BFF (what the browser does)
curl -s -X POST http://127.0.0.1:4000/api/quotes \
  -H 'content-type: application/json' \
  -d '{"loanAmount":500000,"loanTermInMonths":360,"riskBand":"LOW"}'

# The vendor rejects calls without the key
curl -s -X POST http://127.0.0.1:4010/v1/commission-quotes \
  -H 'content-type: application/json' \
  -d '{"loanAmount":500000,"loanTermInMonths":360,"riskBand":"LOW"}'
# {"error":{"code":"UNAUTHORIZED","message":"A valid api-key header is required."}}
```

### With Docker

```bash
npm run setup               # creates .env with the shared key (Compose reads it)
docker compose up --build   # http://localhost:8080 (set WEB_PORT to change it)
```

Only the web container is published. nginx serves the built app and proxies `/api` to the BFF. The vendor mock sits on an internal network that only the BFF can reach, as a real third party would.

## Running the tests

```bash
npm test                 # all 145 tests, about 2 seconds
npm run test:coverage    # with a coverage report
npm run check            # everything CI runs: lint, format, typecheck, tests, build
```

Tests run per workspace project and can be filtered, for example `npx vitest run --project api`.

## Repository layout

```
packages/contract/     The agreed contract: request and response schemas, limits, the BFF error envelope
services/vendor-mock/  Mock vendor API: auth, validation, pricing, idempotency, simulated failures
services/api/          BFF: route, vendor client (timeouts, retries), error mapping, config
apps/web/              React app: form, quote state machine, result and error views
docs/                  Design decisions, vendor OpenAPI contract
deploy/                nginx config for the web image
Dockerfile             Multi-stage build for all three images (--target vendor-mock | api | web)
```

Inside each service, `app.ts` builds the server from injected dependencies (which is what the tests use), and `server.ts` reads the environment and starts listening.

## How it works

1. **The form** (`apps/web/src/features/quote`) keeps inputs as strings and parses them itself: it accepts `$450,000` and `450 000`, and rejects `1e6`, `-5` and `0x1F4`, which `Number()` would accept. Business rules (limits, two decimal places, the risk band) come from the shared contract schema, so the browser and the server always agree.
2. **On submit**, `useQuoteRequest` creates an idempotency key, cancels any request still in flight, and moves through `idle → loading → success | error`. While loading, the button is disabled, so a double click sends one request.
3. **The BFF** (`services/api/src/routes/quotes.ts`) validates the body again (the browser is not trusted), then calls the vendor through `commissionQuoteClient.ts`, which adds the `api-key`, the request ID and the idempotency key, and applies timeouts and retries.
4. **The vendor mock** (`services/vendor-mock/src/app.ts`) checks the key, validates the body, replays a stored quote for a repeated idempotency key, rolls for a simulated failure or hang, and then prices the loan.
5. **The response** is validated against the contract before the BFF returns it. Failures become `{ error: { code, message, retryable, requestId } }`, and the UI shows a plain message, a reference, and Try again when it can help.

## Edge cases and how they are handled

| Case                                                                | Behaviour                                                                                                                  |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Empty, non-numeric, negative or exponent input (`abc`, `-5`, `1e6`) | Field error in plain words; nothing is sent                                                                                |
| Amount outside $1,000 to $10,000,000, or more than 2 decimal places | Field error from the shared schema, in the UI and at the BFF                                                               |
| Fractional or out-of-range term (`12.5`, `0`, `361`)                | Field error; the hint shows the term in years as you type                                                                  |
| Unexpected extra fields in the request body                         | 400 from the BFF and the vendor (strict schema)                                                                            |
| Malformed JSON, wrong content type, body over 1 KB                  | 400, 415 or 413 in the standard error envelope                                                                             |
| Double click on Generate Quote                                      | Button disabled while loading; one request                                                                                 |
| Vendor returns 500 or 503                                           | Retried with jittered backoff (honouring `Retry-After`); if every attempt fails, "service unavailable" with Try again      |
| Vendor hangs                                                        | Each attempt is aborted at 2.5 s; the whole call stops within the 8 s budget; "took too long" with Try again               |
| Timeout where the vendor actually created a quote                   | Retry and Try again reuse the idempotency key, so the original quote comes back and no duplicate is created                |
| Vendor rejects our api-key (401 or 403)                             | Not retried. Logged at error level for operators; the user sees a generic message and a reference, with nothing about keys |
| Vendor returns 200 with a body that breaks the contract             | `UPSTREAM_ERROR`; nothing malformed reaches the screen                                                                     |
| BFF itself down (proxy error page)                                  | "Couldn't generate the quote" with Try again                                                                               |
| Browser offline                                                     | "Couldn't reach the quote service. Check your connection"                                                                  |
| User closes the tab mid-request                                     | The BFF aborts the vendor call instead of finishing work nobody will see                                                   |
| Details edited after a quote                                        | The quote is dimmed and marked out of date until regenerated                                                               |
| Too many requests from one client                                   | 429 with `Retry-After`; "Too many quote requests. Wait a minute"                                                           |

## Security

- **The vendor api-key stays on the server.** It is not in the bundle and not in any browser request. The browser test asserts that no `api-key` header is sent.
- **The vendor checks the key in constant time.** It compares SHA-256 digests with `timingSafeEqual` and checks every configured key without an early exit. Several keys can be valid at once, so a key can be rotated without downtime.
- **Authentication comes before validation**, so an unauthenticated caller learns nothing about the payload rules.
- **Configuration fails fast.** Both services refuse to start without a key of at least 16 characters, and list every problem with the configuration.
- **No secrets in git.** `.env` is ignored, and `npm run setup` generates a random key locally with file mode 600.
- **Logs redact** `api-key`, `authorization` and `cookie`. Vendor attempts log status and timing, not loan details.
- **Errors never leak internals:** no stack traces, no upstream messages, no HTTP codes in the UI. Unexpected errors become a generic 500.
- **Request IDs from callers are reused only if they are safe tokens.** Anything else is replaced, which prevents header and log injection.
- **Hardening:** helmet headers on the BFF, a per-client rate limit, a 1 KB body limit, `Cache-Control: no-store` on API responses, a strict Content-Security-Policy from nginx, non-root containers, and a vendor that is unreachable from outside the backend network.

## Configuration

All settings are environment variables, validated at startup. See [`.env.example`](.env.example) for the full list with comments. The ones you are most likely to change:

| Variable                 | Default     | Purpose                                      |
| ------------------------ | ----------- | -------------------------------------------- |
| `VENDOR_API_KEY`         | (generated) | Key the BFF sends in the `api-key` header    |
| `VENDOR_API_KEYS`        | (generated) | Comma-separated keys the mock accepts        |
| `VENDOR_TIMEOUT_MS`      | `2500`      | Per-attempt timeout                          |
| `VENDOR_MAX_RETRIES`     | `2`         | Retries after the first attempt              |
| `VENDOR_TOTAL_BUDGET_MS` | `8000`      | Ceiling for the whole vendor call            |
| `VENDOR_FAILURE_RATE`    | `0.2`       | Mock: chance of a random 500 or 503          |
| `VENDOR_TIMEOUT_RATE`    | `0.05`      | Mock: chance of hanging for `VENDOR_HANG_MS` |
| `RATE_LIMIT_PER_MINUTE`  | `30`        | BFF requests per client per minute           |

## AI usage

I built this with **Claude Code** (Anthropic) as a pair programmer, working in the terminal inside the repository.

- **Planning:** I gave Claude Code the brief and my usual conventions (how I structure services, document design decisions and write user-facing error messages). We agreed the architecture together: the BFF holding the key, the shared contract package, and the retry and idempotency design.
- **Code generation:** Claude Code wrote most of the first drafts: the Fastify services, the vendor client, the React components and the CSS, the Dockerfile and the CI workflow.
- **Tests:** Claude Code drafted the test suites from the edge cases we listed. Running them caught issues that were then fixed, and in one case showed that a test's own expectation about the retry budget was wrong, so the test was corrected to match the intended behaviour.
- **Verification:** beyond the automated tests, the stack was run locally and in Docker, and checked in a browser: the success path, forced vendor failures, validation, phone width, and the production build under its Content-Security-Policy. That browser check found an nginx header-inheritance problem that the tests could not, now fixed.
- **Browser testing:** a scripted pass in Chrome covered every state: validation (12 bad inputs), keyboard-only use, double clicks, the vendor failing, hanging and recovering, the BFF being down, the rate limit, phone width, dark mode and the production Docker build. It found five problems the unit tests had not: an error message pointing at a reference that wasn't shown, an amount losing its trailing zero (`250,000.5`), the out-of-date notice appearing when nothing had really changed, a header that wrapped on phones, and vendor-attempt logs missing the request ID. All five are fixed and now covered by tests.
- **Visual design:** the theme follows the lender's public brand palette and typeface (burgundy, plum and red; Mulish, self-hosted). It deliberately uses no logo or brand name, because the repository is public. See [DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md#9-visual-design-brand-palette-without-the-logo).
- **Docs:** Claude Code drafted this README and `docs/DESIGN_DECISIONS.md` from our discussion; I edited them.

I have reviewed all of the code and can walk through any part of it, including the trade-offs listed below.

## Trade-offs and what I'd do next

**Deliberately out of scope for a 4-hour timebox:**

1. **Staff authentication.** The brief describes staff users. The BFF is where SSO belongs (for example OIDC with Entra ID): a session cookie, a check on every `/api` route, and the staff member's identity in the logs and on the quote.
2. **Persisting quotes.** Store each quote with the loan application ID, who requested it and when, so it is auditable and can be retrieved later. Idempotency would then move to a shared store (Redis or the database) instead of the mock's memory.
3. **A circuit breaker** around the vendor client, so a long outage fails fast instead of every request spending its full retry budget.
4. **Observability:** OpenTelemetry traces across browser, BFF and vendor (the request ID is already threaded through), and metrics for vendor latency, error rate and retries, with alerts on vendor 401s (an expired key).
5. **Browser end-to-end tests** with Playwright against the Docker stack, plus an automated accessibility check (axe).
6. **Contract tests against the real vendor sandbox** once it exists, to catch drift between our assumptions (see the table in [DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md#6-assumptions-where-the-contract-is-silent)) and the real API.
7. **Secrets management:** load `VENDOR_API_KEY` from a secrets manager (AWS Secrets Manager, GCP Secret Manager or Vault) with rotation, rather than an environment file.
8. **Compile the services** to JavaScript in the Docker build instead of running `tsx`, and use the smaller `zod/mini` build in the browser bundle.

**Known limitations:**

- The mock's idempotency store and rate limiter are in memory, so they reset on restart and do not work across several instances.
- The commission pricing in the mock is illustrative only.
- The `commissionRate` unit (decimal fraction) and the loan limits are assumptions to confirm with the vendor and the business.
