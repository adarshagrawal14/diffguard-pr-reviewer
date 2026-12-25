# DiffGuard – AI-Powered GitHub Pull Request Reviewer

An AI-powered GitHub App and developer workspace for automated pull request code reviews, built with **Google Gemini** (`gemini-2.5-flash` by default). When a pull request is opened or updated, it reads the diff, asks Gemini for structured findings, validates every finding against the real diff, and posts **inline review comments** with one-click code suggestions on the exact lines.

Sign in with **GitHub OAuth** to access a private, per-account dashboard featuring **Overview analytics**, **Reviews history**, **AI Studio**, and **AI Review Lab**.

## Live links

- **Full app (GitHub OAuth + Gemini + MongoDB Atlas):** https://ai-pr-reviewer-czqw.onrender.com
- **Live Demo (no login, no setup required):** https://ai-pr-reviewer-demo-9s08.onrender.com

*(Hosted on Render's free tier — first visit after ~15 minutes idle may take ~30–50 seconds to wake up.)*

**Stack:** Node 22 + TypeScript (Express, Octokit, Mongoose) · Google Gemini API (native `fetch`, zero extra SDK deps) · GitHub OAuth · MongoDB / Atlas · React + TypeScript (Vite, hash-routed SPA) · Docker Compose

New here? Follow the [setup walkthrough](docs/SETUP.md) to run locally or deploy on Render. For diagrams, data model, security boundaries, and AI engine internals, read the [System Design & Architecture](docs/ARCHITECTURE.md) doc.

## Try it in 2 minutes (Demo Mode, no accounts needed)

Demo mode runs the real backend API on top of an in-memory store seeded with 40 deterministic reviews and realistic mock AI responses — no GitHub App, Gemini API key, or MongoDB required:

```bash
npm run install:all
npm run demo            # terminal 1: demo backend on :3001
npm run dev:frontend    # terminal 2: dashboard on http://localhost:5173
# Opens straight into the dashboard as @adarsh (no login required)
```

## Key Features

### Automated GitHub PR Reviews
- **Inline diff comments** via forced Gemini `submit_review` function calling (`critical`, `warning`, `suggestion`).
- **One-click suggested fixes**: findings can attach `suggestionCode` posted as native GitHub ```` ```suggestion ```` blocks and shown with a **Copy fix** button in the dashboard.
- **Automatic risk scoring & highlights**: every review produces a `low` / `medium` / `high` risk level, a one-line risk reason, and key change bullets.
- **Strict validation & deduplication**: drops malformed or off-diff lines (preventing GitHub `422` rejections), enforces `minSeverity` and `maxComments`, and fingerprints comments so repeated pushes do not re-post the same finding.
- **Cost & trigger gates**: skips bots, drafts (unless enabled), `no-ai-review` labels, lockfiles/binaries/generated files, and enforces `ALLOWED_AUTHORS`, `REQUIRE_LABEL`, and `MAX_DIFF_CHARS` before calling Gemini.

### GitHub OAuth & Per-Account Workspace
- **No shared dashboard token**: users connect their GitHub account via OAuth (`HttpOnly; SameSite=Lax` HMAC-SHA256 signed session cookie with CSRF `state` validation).
- **Isolated data per account**: stats, review lists, details, AI briefs, release notes, and chat endpoints are scoped strictly to reviews where `owner` or `author` matches the signed-in GitHub login (case-insensitive).
- **Split-screen sign-in & sidebar UI**: emerald-slate light/dark themes, persistent left sidebar navigation, live inline diff preview card on the sign-in hero, bento Overview layout, and two-column Review Detail view.

### AI Studio (`#/ai`)
- **Live AI Engine Telemetry**: active provider/model (`gemini · gemini-2.5-flash`), diff character budget, review concurrency, and enabled capability pills.
- **AI Workspace Brief + Health Ring**: circular **AI Code Health Score** (`0–100`) and one-click executive digest summarizing recurring risk patterns and prioritized actions across your repos.
- **AI Release Notes Generator**: choose any repository (or all repositories) to generate copy-ready Markdown changelogs from completed PR reviews.
- **AI Workspace Assistant**: multi-repo Q&A chat grounded in your review history with quick-prompt chips.

### AI Review Lab (`#/lab`)
- **Live Diff Review**: paste any git diff or snippet (or load 3 built-in samples: **Auth & SQL Injection**, **Async Cache Race**, **React State Leak**), pick a focus (**All Issues**, **Security**, **Performance**, **Concurrency**, **Reliability**), and receive a merge verdict (**Approve** / **Comment** / **Request changes**), **0–100 risk score bar**, key changes, and line-level findings with copyable fixes. Toggle **Save result to Reviews history** to persist runs to **Overview** and **Reviews**.
- **Security Audit**: scans code or diffs for **OWASP/CWE** vulnerabilities, returning overall threat level, CWE ID, severity, exact location, concrete exploit scenario, remediation steps, and copyable patched code.
- **Test Generator**: produces targeted unit tests for **Vitest**, **Jest**, **Pytest**, or **Go** focused on edge cases, failure paths, and security/regression scenarios, paired with a scenario coverage list.

### Review Detail AI Tools (`#/reviews/:id`)
- **AI Autofix Patch**: generates a minimal unified `git diff` patch (with syntax-tinted `+`/`-`/`@@` lines and **Copy patch**) plus a verification checklist to fix the findings on any reviewed PR.
- **Deep Explain** (per comment): expands any finding with its root cause, production failure impact, step-by-step fix strategy, and copyable example code.
- **Ask AI about this PR**: multi-turn follow-up chat grounded strictly in that review's summary, risk score, highlights, and findings.

## How a review works

```mermaid
flowchart LR
    GH[GitHub] -->|"pull_request webhook"| W["POST /webhook<br/>verify HMAC signature"]
    W -->|"202 immediately"| GH
    W --> Q[Job queue]
    Q --> C{"claim commit<br/>in MongoDB"}
    C -->|"already handled"| X[ignore]
    C --> D["fetch diff + .pr-reviewer.yml"]
    D --> F["parse, drop lockfiles/binaries,<br/>split into chunks"]
    F --> L["Gemini: one call per chunk<br/>(forced submit_review tool)"]
    L --> V["validate: real line? new?<br/>severe enough?"]
    V --> P["post one review<br/>with inline comments & suggestions"]
    P --> S[(MongoDB: result, risk,<br/>highlights, tokens, comments)]
    S --> UI["Dashboard · AI Studio · Lab"]
```

## Repo settings: `.pr-reviewer.yml`

Optional file at the root of a reviewed repository (all keys optional):

```yaml
enabled: true
ignore: ['docs/**', '**/*.generated.ts'] # extra globs to skip
focus: [security, error handling] # areas to emphasise
instructions: 'We use Result types, not exceptions.'
minSeverity: warning # suggestion | warning | critical
maxComments: 10 # 1-50, most severe kept first
reviewDrafts: false
```

A broken file never blocks a review: defaults are used and the problem is noted in the review summary. Adding the label `no-ai-review` skips a PR, and bot PRs are always skipped.

## API Overview

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `GET /health` | Public | Health check |
| `POST /webhook` | HMAC (`x-hub-signature-256`) | Receives GitHub `pull_request` events |
| `GET /api/auth/github/login` | Public | Starts GitHub OAuth flow (auto-signs in during demo mode) |
| `GET /api/auth/github/callback` | Public | Verifies CSRF `state`, sets signed `HttpOnly` session cookie |
| `GET /api/auth/me` | Session | Returns the signed-in GitHub user profile |
| `POST /api/auth/logout` | Public | Clears the session cookie |
| `GET /api/stats` | Session | Account-scoped KPI totals, daily series, severity, risk, health score, repos |
| `GET /api/reviews` | Session | Account-scoped paginated list with `status` and `repo` filters |
| `GET /api/reviews/:id` | Session | Single review with full comments, risk metadata, and highlights |
| `POST /api/reviews/:id/ask` | Session | Follow-up Q&A grounded in that review |
| `POST /api/reviews/:id/autofix` | Session | Generates unified git diff patch and verification checklist |
| `POST /api/reviews/:id/explain` | Session | Deep-explains one finding (root cause, impact, fix steps, code) |
| `GET /api/ai/status` | Session | Active provider, model, diff budget, concurrency, and capabilities |
| `POST /api/ai/insights` | Session | Generates an AI workspace engineering brief |
| `POST /api/ai/release-notes` | Session | Drafts Markdown release notes from completed reviews |
| `POST /api/ai/chat` | Session | Multi-repo Q&A chat grounded in workspace review history |
| `POST /api/ai/lab/review` | Session | Live Diff Review (optional `saveToHistory` persistence) |
| `POST /api/ai/lab/security` | Session | OWASP/CWE Security Audit |
| `POST /api/ai/lab/tests` | Session | Unit Test Generator (`vitest`, `jest`, `pytest`, `go`) |

## Control which pull requests use Gemini

By default, any non-bot pull request in an installed repository can trigger a review. Restrict usage in `.env`:

```dotenv
ALLOWED_AUTHORS=your-github-username
REQUIRE_LABEL=trigger-review
```

- `ALLOWED_AUTHORS`: comma-separated GitHub usernames (case-insensitive). Empty allows all non-bot authors.
- `REQUIRE_LABEL`: only reviews PRs carrying that label (adding the label triggers a review).

## Design decisions and trade-offs

- **Native `fetch` Gemini adapter**: `GeminiReviewer` calls the Gemini REST `generateContent` endpoint directly with zero extra runtime SDK dependencies. It uses forced function calling (`mode: 'ANY'`, `submit_review`) for PR diff reviews and `responseMimeType: 'application/json'` + `responseSchema` for structured AI Review Lab, Autofix, and Deep Explain responses.
- **Untrusted input framing**: PR titles, descriptions, diffs, and pasted lab snippets are wrapped in tagged blocks (`<pull_request>`, `<diff>`, `<code_input>`, `<review_context>`) with instructions to ignore embedded directives.
- **Content-based deduplication**: Each comment gets a SHA-1 fingerprint of file path + normalized text so shifted line numbers across pushes don't re-post the same comment.
- **Idempotent claiming**: Unique MongoDB index on `(owner, repo, prNumber, headSha)` guarantees duplicate webhook deliveries only trigger one review.
- **Stateless signed sessions**: `pr_session` is HMAC-SHA256 signed with `SESSION_SECRET` (`HttpOnly; SameSite=Lax`, 7-day expiry), eliminating server-side session storage.

## Tests & Quality

`npm test` runs both suites; `npm run test:coverage` enforces coverage floors.

- **Backend**: 13 test files, **124 tests passing** (7 MongoDB store contract tests skipped unless `MONGO_TEST_URI` is set) — **~91%** statements, **~80.4%** branches, **~90.8%** functions.
- **Frontend**: 4 test files, **39 tests passing** — **~97.3%** statements, **~88.4%** branches, **~93.4%** functions.

Root scripts from [package.json](package.json): `install:all`, `demo`, `dev:backend`, `dev:frontend`, `lint`, `lint:fix`, `format`, `format:check`, `typecheck`, `test`, `test:coverage`, `build`, `clean`.

## Project layout

```text
backend/
  src/auth/             GitHub OAuth client & HMAC-signed cookie sessions
  src/api/              REST API routes (auth, stats, reviews, AI Studio, AI Review Lab)
  src/github/           Webhook verification & Octokit GitHub client adapter
  src/review/           Diff parsing, filtering, chunking, validation, Gemini adapter, AI feature prompts/schemas
  src/store/            ReviewStore interface, MemoryReviewStore, MongoReviewStore
  src/demo/             Deterministic demo dataset generator
frontend/
  src/pages/            Overview, Reviews, ReviewDetail, AiStudio, AiLab
  src/components/       Badges (Status, Severity, Risk), StatTile, BarList, DailyChart
  src/api.ts            Same-origin API client
  src/styles.css        Emerald-slate light/dark design system
docs/ARCHITECTURE.md   System design, diagrams, data model, security & deployment topology
docs/SETUP.md           Local, MongoDB Atlas, GitHub App + OAuth, Gemini & Render setup
Dockerfile              Single-origin production build (serves frontend + backend)
render.yaml             Render Blueprint deploying Demo and Full free-tier services
docker-compose.yml      Local multi-container mongo + backend + frontend
```
