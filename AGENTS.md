# AGENTS.md

Guidance for AI coding agents working in this repo. Humans: see README.md and CONTRIBUTING.md.

## What this is

AI pull-request reviewer and developer workspace powered by **Google Gemini** (`gemini-2.5-flash` by default) and **GitHub OAuth**. A webhook receives PR events, the backend fetches the diff, asks Gemini for structured findings (with risk scoring, highlights, and suggested fixes), validates every finding against the diff, and posts inline comments on GitHub. Results are stored in MongoDB and shown in a React dashboard scoped per GitHub account, alongside **AI Studio** (`#/ai`) and **AI Review Lab** (`#/lab`). Per-repo behaviour is configured with `.pr-reviewer.yml`.

## Layout

- `backend/` Node 22 + TypeScript (Express, Octokit, Mongoose, native `fetch` Gemini client)
  - `src/auth/` GitHub OAuth flow and HMAC-signed `HttpOnly` cookie sessions
  - `src/github/` webhook and GitHub API adapter
  - `src/review/` diff parsing, filtering, chunking, validation, `gemini.ts` adapter, `aiFeatures.ts` prompts & Zod schemas
  - `src/store/` persistence (`MemoryReviewStore`, `MongoReviewStore`) scoped by `userLogin`
  - `src/api/` REST API (`router.ts`, `stats.ts`) including AI Studio, AI Review Lab, Autofix, Deep Explain, and Ask AI routes
  - `src/demo/` + `npm run demo` run without real GitHub, Gemini, or MongoDB
- `frontend/` React + Vite dashboard (hash routing, emerald-slate light/dark themes)
  - `src/pages/` `Overview`, `Reviews`, `ReviewDetail`, `AiStudio`, `AiLab`
- `docs/ARCHITECTURE.md` full system design, Mermaid diagrams, data model, security & deployment topology
- `docs/SETUP.md` full local, MongoDB Atlas, GitHub App + OAuth, Gemini & Render setup
- `Dockerfile` + `render.yaml` single-origin production image and dual free-tier Render Blueprint (Demo + Full)
- **Live Deployments (Render free tier)**: Full app at `https://ai-pr-reviewer-czqw.onrender.com`, Demo at `https://ai-pr-reviewer-demo-9s08.onrender.com`.
- Root `package.json` holds shared tooling (ESLint, Prettier, Husky, commitlint) and shortcut scripts

## Commands (run from repo root)

- Install: `npm run install:all`
- Dev: `npm run dev:backend`, `npm run dev:frontend` (or `npm run demo` + `npm run dev:frontend`)
- Check before finishing any change: `npm run lint && npm run typecheck && npm test`
- Format: `npm run format` (CI runs `format:check`)
- Coverage: `npm run test:coverage` (floors are enforced; don't lower them)
- Build: `npm run build`

## Conventions

- TypeScript strict. No `any` unless unavoidable, and comment why.
- Match surrounding style. Prettier and ESLint are the source of truth.
- Commits follow Conventional Commits (commitlint enforces it), e.g. `feat(review): skip lockfiles`.
- Add or update tests with every behaviour change (Vitest backend, Vitest + React Testing Library frontend).
- Node >= 22.13 is required.

## Testing notes

- Mongo store tests are skipped unless `MONGO_TEST_URI` is set (they run in CI).
- Never call real GitHub or Gemini APIs in tests. Mock `fetch` / Octokit / `LlmReviewer`.
- Node 26's experimental `localStorage` breaks jsdom, so frontend tests use an in-memory Storage. Keep that.

## Do not

- Commit secrets: `.env`, GitHub App private key, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`, `GEMINI_API_KEY`, webhook secret. Use `.env.example` for new variables.
- Log full diffs, tokens, cookies, API keys, or private keys.
- Skip webhook signature verification, OAuth CSRF `state` verification, or per-account scoping checks.
- Bypass git hooks (`--no-verify`) or edit lockfiles by hand.
- Add dependencies without a clear need.

## Known untested areas

Live GitHub App webhooks, live GitHub OAuth callbacks, live Gemini API calls, live MongoDB Atlas scoped queries, and Docker builds are covered by mocked unit/integration tests unless exercised manually with real credentials.

## When unsure

Ask before changing the review prompt, webhook handling, auth session format, or database schema.
