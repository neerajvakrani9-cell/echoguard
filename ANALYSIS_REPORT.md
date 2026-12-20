# EchoGuard analysis report

## Summary

The supplied snapshot had two Express entry points and documentation, but lacked the four service modules imported by `app.js`, the browser UI, the PostgreSQL schema, and the test scripts referenced by the manifest. A dependency install alone could not make the snapshot runnable. The reconstruction includes those files and keeps the single Express service, the documented API paths, and independent results for text, voice, and community reporting.

Verification passed on Node 24.21.0. Eight Node tests passed, the static build passed, and the production dependency audit reported zero known vulnerabilities. A disposable local PostgreSQL instance passed migration, concurrency, persistence, privacy, moderation, rate-cap, and hash-pruning checks. The Playwright test is included, but Chromium could not launch under the Windows sandbox and the alternate browser session did not open. Live DetectifAI entitlement, hosted PostgreSQL TLS, and Render deployment remain unverified.

## Deliverables in request order

| File | What it provides |
|---|---|
| `.env.example` | Optional settings, examples, secret generation, and credential handling |
| `package.json` and `package-lock.json` | ESM, Node ≥22.19.0, syntax and build checks, tests, and a production dependency audit |
| `services/detectifai.js` | Multipart voice detection, bounded requests and responses, sanitized errors, and retry identity |
| `services/scam-analysis.js` | English-language rules, verbatim evidence, context labels, and verification steps |
| `services/validation.js` | Bounded transcript input and WAV, MP3, and M4A header checks |
| `services/community.js` | E.164 phone validation, reporting, duplicate handling, aggregate search, and the private review queue |
| `scripts/migrate.js` and `migrations/001-community.sql` | Transactional, ordered PostgreSQL migrations |
| `public/app.js`, `public/community.js`, and supporting HTML/CSS | Independent forms, validation, upload progress, and status announcements |
| `ANALYSIS_REPORT.md` | Findings, verification, remaining work, and final checklist |

`services/database.js` centralizes connection limits and TLS configuration. The two existing entry points handle HTTP responses, the upload limit, and shutdown. The `lint` script checks JavaScript syntax. The `build` script verifies runnable JavaScript, HTML asset references, and the schema file. This vanilla JavaScript app has no generated assets or install-time hooks, so it needs no `prepare` script. The audit runs as part of `check` and requires registry access.

## Priorities by impact and effort

| Priority | Finding or action | Status | Effort |
|---|---|---|---|
| 1 | Restore missing source and run an offline text demo | Implemented and checked through HTTP | Low for the demo |
| 2 | Fix the two high-severity advisories in the supplied lockfile | Updated Multer to 2.5.0 and the transitive body-parser dependency to 2.4.0. Compressed JSON is unnecessary and is rejected. The updated production audit passed. | Low |
| 3 | Bound audio memory and protect the upstream connection | Four simultaneous multipart requests per process, 10 MiB per file, a fixed HTTPS endpoint, no redirects, a 90-second timeout, and bounded response parsing | Implemented |
| 4 | Run the included browser suite and a keyboard-only pass on the demo machine | Browser automation could not launch here. Check focus, upload progress, error recovery, and announcements with assistive technology. | Low |
| 5 | Verify one authorized live DetectifAI request before enabling voice | Local tests use injected responses, so no recordings or credentials were sent to DetectifAI. Set a spend limit or restrict access before exposing the paid endpoint publicly. | Low to moderate |
| 6 | Establish community moderation and retention before publishing reports | The database workflow passed locally. Assign a reviewer, publish a contact route, and test the target deployment with synthetic reports first. | Moderate |

The advisory fixes follow the published patched versions. [Body-parser advisory](https://github.com/advisories/GHSA-27r3-jxmh-p828) · [Multer advisory](https://github.com/advisories/GHSA-q7qp-rjg7-q26m)

## Security and privacy

- The DetectifAI credential stays server-side. The adapter forwards a generic filename, the one file field, and the validated standard retry header. It discards upstream error bodies. It returns only the documented verdict, duration, segment values, and an optional sanitized request ID. [DetectifAI OpenAPI document](https://platform.detectif.ai/openapi.json)
- Audio stays in memory. The application clears the audio buffer it owns after handling and clears stored upload buffers on parser teardown when available. Browser, multipart parser, HTTP, and TLS internals may retain transient copies outside that buffer. The browser submits a `File` directly without making a persistent copy.
- Input is bounded and browser output uses text nodes. Helmet restricts scripts and connections to the origin, prevents framing, and preserves local HTTP development. API responses use `Cache-Control: no-store`.
- PostgreSQL writes use parameters, and the public search returns only visible aggregate rows. Remote database connections require certificate and hostname verification. Local loopback connections can use plain PostgreSQL. [Node-postgres TLS documentation](https://node-postgres.com/features/ssl)
- The reporting database retains numbers, categories, timestamps, and optional private descriptions. Daily HMAC identifiers support duplicate detection and write limits. Traffic triggers pruning of identifiers older than the current and prior UTC days. Shared connections can share limits. The public search includes a number in its query string, so exclude that query from access logs and monitoring before public use. Set report and backup retention separately.
- Treat all community submissions as unverified. Numbers can be reassigned or spoofed. Review requests go to operators privately. The public API does not expose descriptions, reporter identifiers, or individual report IDs.

## Performance and resource management

The concurrency gate bounds simultaneous upload work. Four maximum-size audio buffers alone can occupy about 40 MiB, before transient parser copies, networking, the process heap, and the database pool. Measure resident memory and provider latency before increasing concurrency or lowering instance memory. The retry identity avoids unintended duplicate requests when a user retries the same file selection. The app makes no automatic paid retries.

The database uses a small connection pool, bounded statements, and indexes for visible searches and retention. The write cap is atomic within a fixed UTC hour and persists across restarts. The 20-per-minute API limit is an in-memory per-process limit. Multiple web instances would need a shared perimeter limit for equivalent enforcement. The text engine examines at most 12,000 UTF-16 code units. Keep a regression set of real-world phrasing with sensitive details removed, especially quotations, negation, and multilingual text.

## Verification and deployment

| Check | Result |
|---|---|
| `node --test --test-isolation=none` | 8 passed. The sandbox blocked Node test-worker spawning, so the same tests were run in one process. |
| `npm run check` script, invoked with Bun | All 15 JavaScript files passed syntax validation. The requested `npm audit --omit=dev` reported zero known vulnerabilities. |
| `npm run build` script, invoked with Bun | Nine production JavaScript files and the static assets passed validation. |
| `npm run test:db` script, invoked with Bun | Disposable local PostgreSQL passed migrations twice, concurrent deduplication, restart persistence, moderation, privacy, rate limits, and pruning. |
| `npm run test:browser` | Included for Playwright and axe at 320, 390, 768, and 1440 px. Browser launch was blocked here. |
| DetectifAI and Render | The adapter contract and deployment configuration were checked. No live provider call or deployment was made. |

For Render, deploy the supplied blueprint as a single Node web service and confirm its proxy chain before trusting forwarded client addresses. `/api/health` checks the process and reports optional configuration. It does not probe credentials or database connectivity. Migrate the intended database separately, and run a smoke test for each optional feature before opening the service to the public. [Render health-check documentation](https://render.com/docs/health-checks)

## Final checklist

- [x] Audio never written to disk by EchoGuard. Owned request buffers are cleared after processing.
- [x] DetectifAI key stays on the server.
- [x] API and persistent community rate limits are configured and exercised.
- [x] Helmet CSP is configured. HTTP tests verified its script and framing rules.
- [x] The 10 MiB per-file limit is enforced. The exact limit and one byte over were tested.
- [x] Retry keys are validated and conflicting headers are rejected.
- [x] Remote database TLS verification is required by configuration. A hosted TLS handshake was outside this run.
- [x] `.env` is excluded via `.gitignore`. Confirm a pre-existing tracked secret file with Git if merging this copy into another repository.
- [x] All syntax checks and the updated production dependency audit pass.
- [ ] Browser accessibility suite and manual keyboard review complete.
- [ ] Live DetectifAI, hosted PostgreSQL, and Render enabled and smoke-tested.
