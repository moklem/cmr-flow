# CMR Flow

A prototype of a mobile web app and back-office API that turns road-freight CMR consignment notes into checked, searchable records as soon as they are first handled. The goal is less back-office work: no scanning, typing and archiving of paper CMRs by hand.

Built by the student team "Efficient Documentation Handling" (TIDE course, University of Antwerp) with DSV as the case company. This is a student project, not a DSV product.

## What it does

- **Digitize a paper CMR.** A driver or dock worker opens a link or scans a QR code, with no login and no install, and photographs the signed CMR. A vision model reads it, rules validate it, and it is matched to the transport order.
- **Back office.** A record is approved automatically when it matches its order with at least 80 % confidence and has no hard-stop flag. A clerk reviews all others. Edits are versioned, search and CSV export are included.
- **Integrity.** The received image is never altered, every change creates a new version, and the audit log is append-only and hash-chained.
- **Route checker.** Says whether a trip can run on a digital CMR alone or needs a paper print, based on the countries crossed and dated rules files in [`data/`](data/). The result is advisory.
- **API.** REST API and signed webhooks for other systems.
- **Languages.** English, German, Dutch and Polish. Dutch and Polish texts are machine-translated, and the back office is English and German only.

## Status and limits

- Creating a digital CMR from an order (Module A in the specification) is **not built**.
- A scanned paper CMR is a **verified digital copy**. Nothing here is a legally equivalent eCMR or a certified eFTI platform.
- AI extraction makes mistakes. An unreadable field stays empty, and every field has a confidence score.
- Free model endpoints may log prompts. Send only invented documents to them.

## Stack

Next.js (App Router), TypeScript, Tailwind CSS, PostgreSQL with Prisma, pg-boss, a vision model via OpenRouter, OpenRouteService, Vitest and Playwright.

## Run it locally

You need Node 24, pnpm (through Corepack) and Docker.

1. Copy the environment file. The default is mock extraction, which needs no API key. Change the passwords in `BACKOFFICE_USERS` before you expose the app to a network.

```powershell
Copy-Item .env.example .env
```

2. Install dependencies.

```powershell
corepack enable
```

```powershell
pnpm install
```

3. Start the database, apply the migrations and load the demo data.

```powershell
pnpm db:up
```

```powershell
pnpm db:deploy
```

```powershell
pnpm db:seed
```

4. Start the app.

```powershell
pnpm dev
```

The back office is at `http://localhost:3000/login`, with the users from `BACKOFFICE_USERS`. The seed prints a capture link for the driver view. API documentation is at `http://localhost:3000/api-docs`.

To use a real model, set `EXTRACTION_MODE=live`, `OPENROUTER_API_KEY` and `EXTRACTION_MODEL` in `.env`. See the comments in [`.env.example`](.env.example).

## Tests

```powershell
pnpm test
```

```powershell
pnpm test:e2e
```

```powershell
pnpm lint
```

```powershell
pnpm typecheck
```

## Documentation

| File | Content |
|---|---|
| [`docs/SPEC.md`](docs/SPEC.md) | Requirements |
| [`docs/API.md`](docs/API.md) | REST API and webhooks |
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | Deployment |
| [`docs/EVAL.md`](docs/EVAL.md) | Extraction accuracy results |
| [`docs/PRIVACY.md`](docs/PRIVACY.md) | Privacy |
| [`docs/DEVICES.md`](docs/DEVICES.md) | Device testing |
| [`docs/PROGRESS.md`](docs/PROGRESS.md) | Progress notes |

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You may use, change and share this project for noncommercial purposes. **Commercial use is not allowed** without written permission from the project team.

Third-party material keeps its own license and is not covered by this one.
