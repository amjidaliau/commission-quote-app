# Design decisions

This document records why the app is built the way it is. The README says what it does and how to run it.

Each entry gives the decision, the reason, what it costs, and what would make me revisit it.

## 1. A backend-for-frontend holds the vendor api-key

**Decision:** The browser never calls the vendor. It calls our own API (`services/api`, the BFF) on the same origin, and only the BFF knows `VENDOR_API_KEY`.

**Why:**

- Anything shipped to a browser is public. An api-key in a `VITE_*` variable, or in a request the browser sends, can be read in DevTools by any user, and then used outside our app.
- The BFF is also the right place for the other integration concerns: input validation we can trust, timeouts, retries, idempotency, rate limiting, logging and error mapping. None of those can be enforced in the browser.
- It gives one place to add staff authentication and authorisation later (see "What I'd do next" in the README).

**Cost:** one more service to run and deploy.

**Revisit if:** never for the key. The BFF could merge into the main Lending Platform backend if one already exists; the shape stays the same.

## 2. One shared contract package, validated at every boundary

**Decision:** `packages/contract` defines the request and response schemas once, with Zod. The web app validates before sending, the BFF validates untrusted input and the vendor's response, and the mock validates against the same schema.

**Why:**

- The UI, the BFF and the mock can never disagree about what is valid.
- **The BFF validates the vendor's response too.** A third party can change or break; a 200 with a malformed body becomes a clear `UPSTREAM_ERROR` instead of `undefined` reaching the screen or a downstream ledger.
- Responses are read tolerantly (unknown fields are stripped, not rejected), so a vendor adding a field does not break us. Requests are strict (unknown fields are rejected), so typos and injection attempts are not silently dropped.

**Cost:** the mock shares code with the client, which a real vendor would not. A contract test against the vendor's sandbox, when it exists, closes that gap.

**Revisit if:** the vendor publishes an OpenAPI spec. Generate the schemas from it and keep `docs/vendor-commission-quote-api.openapi.yaml` as the source.

## 3. Timeouts, a total budget, retries with jittered backoff, and idempotency keys

**Decision:**

- Each vendor attempt has a timeout (2.5 s by default), and the whole call has a budget (8 s).
- Only retryable failures are retried, at most twice: timeouts, network errors, 5xx and 429. A 4xx, a 401 or a malformed response is never retried.
- Backoff is exponential with full jitter. A vendor `Retry-After` is honoured, capped at 2 s.
- Every attempt carries the same `idempotency-key`. The browser creates one key per Generate Quote click and reuses it for Try again.

**Why:**

- **The mock fails randomly by design (about 25% of calls), so retries are what make the app usable.** With two retries, a user sees an error on roughly 1.5% of clicks instead of 25%.
- **A timeout is ambiguous:** the vendor may have created the quote and only the answer was lost. Retrying without an idempotency key could create two quotes for one click. With the key, the vendor returns the original quote.
- Jitter stops many clients that recover from the same outage from retrying in lockstep.
- The total budget bounds how long a staff member waits, whatever the retry settings.

**Cost:**

- A worst-case wait of about 8 s before an error shows.
- The idempotency header is an extension we must ask the vendor to support. If they will not, retries after a timeout need a "look up by our reference" endpoint instead.

**Revisit if:** the vendor publishes rate limits or an SLA. Tune the timeouts and budget to them, and add a circuit breaker if outages are long, so we fail fast instead of queueing retries.

## 4. Errors: stable codes for code, plain words for people

**Decision:** The BFF returns `{ error: { code, message, retryable, requestId, fieldErrors? } }`. The UI chooses its wording from `code` and shows Try again only when `retryable` is true. Every error shows a reference (the request ID).

**Why:**

- The UI should not parse English messages to make decisions.
- **Vendor details never reach the browser.** A vendor 401 means our key is wrong or expired. That is logged at error level for operators, and the user sees "couldn't generate the quote, contact support with this reference".
- The request ID is the same in the browser, the BFF logs and the vendor call, so a support ticket with the reference finds the whole story.

**Cost:** a mapping table to maintain when new failure modes appear.

## 5. Money as integer cents, rates as basis points

**Decision:** The mock calculates in integer cents and integer basis points and converts to dollars once, at the end.

**Why:** `0.1 + 0.2 !== 0.3` in floating point. Commission is money; rounding must be deliberate (half up to the cent) and repeatable.

**Cost:** none worth noting at this scale.

**Revisit if:** amounts need more precision than cents, or currencies other than AUD. Use a decimal library and carry the currency code in the contract.

## 6. Assumptions where the contract is silent

The brief fixes the field names, not their units or limits. These are my assumptions, all in one place so they are easy to challenge:

| Topic                 | Assumption                                      | Where it lives                           |
| --------------------- | ----------------------------------------------- | ---------------------------------------- |
| `commissionRate` unit | Decimal fraction: `0.0065` means 0.65%          | `quoteResponseSchema`, UI formatting     |
| Loan amount limits    | $1,000 to $10,000,000, at most 2 decimal places | `LOAN_LIMITS`                            |
| Loan term limits      | 1 to 360 months, whole months                   | `LOAN_LIMITS`                            |
| Risk band casing      | Exactly `LOW`, `MEDIUM`, `HIGH`                 | `RISK_BANDS`                             |
| Endpoint              | `POST /v1/commission-quotes`                    | OpenAPI file, vendor client              |
| Pricing in the mock   | Illustrative table, not real pricing            | `services/vendor-mock/src/commission.ts` |

**Revisit if:** the vendor or the business says otherwise. Each one is a single constant or schema change.

## 7. Stack: TypeScript end to end, Fastify, React with Vite, Vitest

**Decision:** npm workspaces with TypeScript everywhere. Fastify for both services, React 19 with Vite for the web, Zod for schemas, Vitest for all tests.

**Why:**

- One language means shared types and one contract package, with no code generation step.
- **Fastify** has `inject()` for fast in-process HTTP tests, structured logging (pino) with redaction, and solid security plugins (helmet, rate-limit).
- **No UI component library:** the brief says UI polish is optional, so plain CSS keeps the bundle and the review surface small. It is still responsive, accessible and dark-mode aware.
- Services run TypeScript directly with `tsx`, so there is no build step to forget. That is a deliberate simplification for this scope.

**Cost:** `tsx` at runtime adds a few milliseconds of startup. A production service would compile to JavaScript in the image build.

**Revisit if:** the services grow. Add a `tsc` build stage to the Dockerfile and run `node dist/server.js`.

## 8. Testing strategy

**Decision:** Test the decisions, not the framework.

| Layer             | What is tested                                                                                                     | How                                           |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| Contract          | Boundaries, malformed input, strict versus tolerant parsing                                                        | Pure unit tests                               |
| Vendor mock       | api-key rejection (missing, wrong, wrong header, before validation), contract, idempotency, each simulated failure | `app.inject()` with an injected random source |
| BFF vendor client | Retry rules, timeouts, total budget, Retry-After, backoff, malformed responses, caller abort                       | Stubbed `fetch`                               |
| BFF routes        | Validation, error mapping, no credential leakage, rate limit, security headers, request ID safety                  | `app.inject()`                                |
| End to end        | BFF and mock over real HTTP: success, wrong key, recovery by retry, timeout within budget                          | Both servers on random ports                  |
| Web               | Form parsing edge cases, API client errors, page states, retry key reuse, double-submit guard                      | Vitest, jsdom, Testing Library                |

Randomness and time are injected (`random`, `sleep`, `now`), so tests that exercise failures are deterministic and never flaky.

**Also done by hand:** a full browser pass in Chrome (recorded in the README's AI usage section), which found five issues now covered by tests.

**Not covered:** automated browser end-to-end tests (Playwright). See "What I'd do next" in the README.

## 9. Visual design: brand palette without the logo

**Decision:**

- The UI uses the lender's public brand palette (burgundy `#870E40`, plum `#58003A` to red `#DE313B` gradients, deep plum headings) and its typeface, Mulish.
- It uses **no logo, brand name or other brand assets**. The header says "Lending Platform · Commission Quotes" with a neutral mark.
- Light theme is the default, matching the brand. A dark theme is available from a header toggle and remembered per browser.

**Why:**

- It shows the tool fitting into the lender's product family, which is how an internal tool would really ship.
- **The repository is public.** A page carrying a bank's logo and name could be mistaken for an official bank page, which is exactly the look-alike risk a bank's security team works against. Palette and type give the feel without that risk.
- **The font is self-hosted** (from npm, bundled by Vite) rather than loaded from Google Fonts. The strict Content-Security-Policy stays `'self'`-only, and no staff browsing data goes to a third party.
- Every colour is a token in one block at the top of `styles.css`. Applying the official design system later is a change to that block, plus the real logo in the header.

**Cost:** the colours are matched to the public website, not taken from an official design-system package.

**Revisit if:** the bank's design system (tokens, components, logo usage rules) is available. Use it instead.

## 10. One core, two runtimes: Node services and Cloudflare Workers

**Decision:** The live demo runs on Cloudflare Workers through a thin adapter (`services/edge`), not a rewrite. The contract, the BFF's vendor client and error mapping, and the mock's pricing, key check, idempotency and failure simulation are imported unchanged. Only the HTTP shell differs: Fastify for Node, a `fetch` handler for Workers.

**Why:**

- The core was already written against web standards (`fetch`, `AbortSignal`, injected `sleep` and `random`), so it runs on both runtimes. The adapter proves the boundaries are in the right place.
- **The security design carries over intact.** The vendor Worker has no public URL; only the web Worker reaches it, through a service binding, just as only the BFF reaches the vendor on the Docker network. The key is a Worker secret.
- Workers give a free, global, TLS-terminated demo on the owner's own domain with no server to run.

**Cost:**

- Two HTTP shells to keep in step. The edge tests wire both Workers together in-process to catch drift.
- The mock's idempotency store is per Worker isolate, so a replay is only guaranteed within one isolate. Fine for a mock; a real service would use Durable Objects or KV.

**Revisit if:** the services grow framework-specific features (plugins, hooks). Then pick one runtime for production rather than maintaining two shells.
