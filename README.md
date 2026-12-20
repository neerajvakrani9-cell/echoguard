# EchoGuard

EchoGuard is a single-service Express prototype for assessing suspicious messages,
checking recordings for signs of synthetic speech, and looking up community phone
reports. Each tool returns its own result. Text assessment works without API keys
or a database.

## Run locally

Use Node.js 22.19 or newer. The version file pins Node 24.19.0.

```powershell
npm ci
Copy-Item .env.example .env
npm start
```

Open [http://localhost:3000](http://localhost:3000). You can skip creating
`.env` to use the defaults and run text assessment alone. Use `npm run dev`
to restart on code changes. Never commit real keys or database credentials.

## Optional services

- **Voice** requires a server-side DetectifAI key with the `deepfake:detect`
  permission and available credits. Use an authorized WAV, MP3, or M4A recording
  longer than four seconds and up to 120 seconds. EchoGuard caps uploads at
  10 MiB and checks basic file signatures. DetectifAI validates the decoded audio
  and returns its own verdict.
- **Community** requires PostgreSQL, a `DATABASE_URL`, and a strong
  `REPORT_ABUSE_SECRET` of at least 32 characters. With those set for the
  intended database, run `npm run db:migrate` before starting the app. Use
  verified TLS for non-loopback database connections. A number must begin
  with `+` and a country code.

See [API setup](API_SETUP.md) for route shapes, environment variables, and
operator moderation. The optional features report their unavailable state when
their dependencies are missing or unavailable.

## Text assessment

The analyzer uses editable English-language rules, exact excerpts, and
verification steps. The four outcomes are **Likely a scam**, **Suspicious —
verify first**, **Mostly not a scam based on the text provided**, and **Not
enough information**. The engine can misread negation, unfamiliar phrasing,
quotes, or sarcasm. Verify sensitive requests independently.

## Checks

```powershell
npm test
npm run lint
npm run build
npm run check
npx playwright install chromium
npm run test:browser
```

`lint` checks JavaScript syntax. `build` checks service and browser JavaScript,
HTML asset references, and the migration file. `check` checks every JavaScript
entry point and runs the production dependency audit, which needs registry access.
For an installed Chromium-based browser, set `BROWSER_EXECUTABLE` and skip the
Playwright browser download.

For the database integration check, set `TEST_DATABASE_URL` to a disposable
PostgreSQL database with schema-creation privileges and run `npm run test:db`.
The test creates a uniquely named schema, runs the migration twice, tests
concurrent duplicates, restarts, private descriptions, moderation, persistent
rate limits, and pruning, then drops only its test schema. Avoid using a
production database.

## Render

The included blueprint runs one Node web service and uses `/api/health`.
This endpoint reports the web process and optional configuration. Verify each
enabled service with its own smoke test. Configure credentials as Render secrets
and run the migration against the intended database before enabling reporting.
Verify the proxy chain before accepting live traffic. Keep voice and reporting
disabled until the corresponding privacy, abuse, and moderation controls are in
place. The blueprint provisions no database. [Render health-check documentation](https://render.com/docs/health-checks)

## Provenance

The supplied project documentation traces the app to `zeocrimson-boop/lets-try`
at commit `deef8f325cc5d20eec04f36585eab7f2892d0995`, with continued maintenance
in `zeocrimson-boop/unclone-hackathon`. This copy reconstructs the missing modules
and browser interface from the supplied contracts. See [third-party notices](THIRD_PARTY_NOTICES.md)
and the [analysis report](ANALYSIS_REPORT.md). Confirm hackathon reuse rules
before submitting.
