# AGENTS.md (backend)

Applies to `backend/`. Root `AGENTS.md` rules also apply.

## Map

- `src/auth/` GitHub OAuth client (`github.ts`) and HMAC-signed session cookies (`session.ts`)
- `src/github/` webhook handling (`webhooks.ts`) and Octokit client (`client.ts`)
- `src/review/` diff pipeline, `gemini.ts` adapter (`review`, `ask`, `generateJson`), `aiFeatures.ts` prompts & schemas
- `src/store/` persistence (`types.ts`, `memory.ts`, `mongo.ts`) with per-account `userLogin` scoping
- `src/api/` dashboard & AI REST API (`router.ts`, `stats.ts`)
- `src/queue.ts` review job queue
- `src/config.ts` env var validation via Zod
- `src/demo/` & `src/demo.ts` deterministic fake data, login-free demo mode (`auth.demoUser`), and mock AI responses for `npm run demo` / `npm run start:demo`
- `src/app.ts` optional `staticDir` (`STATIC_DIR`) serves the built frontend SPA in single-origin production deploys

## Commands (from `backend/`)

- `npm run dev` watch mode (loads `../.env`)
- `npm test`, `npm run test:coverage`, `npm run typecheck`, `npm run build`

## Rules

- Webhook signature must be verified before any processing. Never weaken it.
- All `/api/*` data and AI endpoints (except `/api/auth/*` and `/health`) must require a valid `pr_session` cookie and scope results to the signed-in `user.login`.
- Mock GitHub (Octokit) and Gemini (`fetch` / `LlmReviewer`) in tests. No real network calls.
- Mongo store tests need `MONGO_TEST_URI` and are skipped without it. Don't remove the skip.
- Validate env vars and request payloads with Zod; fail fast with clear error messages.
- Don't log diffs, tokens, cookies, API keys, or the private key.
- Keep `demo.ts` and `demo/seed.ts` working when changing store or `LlmReviewer` interfaces.
