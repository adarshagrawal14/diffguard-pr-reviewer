# System Design & Architecture — DiffGuard

This document describes the end-to-end architecture, data flows, AI pipelines, security boundaries, data model, and deployment topology of **DiffGuard – AI-Powered GitHub Pull Request Reviewer**.

## 1. High-Level Architecture

The application runs as a **single-origin service**: Express serves the compiled React SPA (`STATIC_DIR`), REST API (`/api/*`), GitHub webhook receiver (`/webhook`), and health probe (`/health`) from one HTTPS domain. This eliminates CORS complexity and ensures `HttpOnly; SameSite=Lax; Secure` OAuth cookies work reliably across browsers.

```mermaid
flowchart TB
    User["Developer Browser"] -->|"HTTPS (SPA + /api/*)"| Server["Express Server (Node 22 + TypeScript)"]
    GH["GitHub (Webhooks & OAuth)"] -->|"POST /webhook (HMAC-SHA256)"| Server
    Server -->|"OAuth exchange & PR comments (Octokit)"| GH
    Server -->|"REST generateContent (native fetch)"| Gemini["Google Gemini API (gemini-2.5-flash)"]
    Server -->|"Mongoose ODM"| Mongo[("MongoDB Atlas (M0 Free)")]
```

## 2. Deployment Topology (Dual Free-Tier Environments)

One root [Dockerfile](../Dockerfile) builds both `frontend/dist` and `backend/dist` into a single lightweight Node 22 image. [render.yaml](../render.yaml) deploys two independent services on Render's `plan: free`:

| Service | Live URL | Start Command | Auth | Persistence | AI Mode |
| --- | --- | --- | --- | --- | --- |
| **Full App** (`ai-pr-reviewer`) | https://ai-pr-reviewer-czqw.onrender.com | `node dist/index.js` | GitHub OAuth + signed cookie | MongoDB Atlas (`MONGO_URI`) | Live Gemini REST API |
| **Demo App** (`ai-pr-reviewer-demo`) | https://ai-pr-reviewer-demo-9s08.onrender.com | `node dist/demo.js` | Auto-signed in as `@adarsh` | In-memory (40 seeded PRs) | Deterministic mock responses |

## 3. Automated PR Review Pipeline

```mermaid
sequenceDiagram
    participant GH as GitHub
    participant WH as POST /webhook
    participant Q as JobQueue (bounded)
    participant DB as MongoDB
    participant AI as GeminiReviewer
    participant V as Validator

    GH->>WH: pull_request event + x-hub-signature-256
    WH->>WH: Verify HMAC against raw bytes
    WH-->>GH: 202 Accepted immediately (<10s timeout)
    WH->>Q: Enqueue background job
    Q->>DB: claim(owner, repo, prNumber, headSha)
    alt Already running or completed
        DB-->>Q: null (ignore duplicate webhook)
    else Claimed
        Q->>Q: Gate checks (ALLOWED_AUTHORS, bot, REQUIRE_LABEL, no-ai-review)
        Q->>GH: Fetch .pr-reviewer.yml + raw PR diff
        Q->>Q: Parse diff, drop lockfiles/binaries, split into chunks
        par Up to 3 chunks concurrently
            Q->>AI: review(system, user) — forced submit_review function call
            AI-->>Q: comments, riskLevel, riskReason, highlights, token usage
        end
        Q->>V: Validate schema, line in diff, minSeverity, dedupe fingerprints, maxComments
        opt At least 1 valid comment
            Q->>GH: Post inline review + ```suggestion blocks (422 fallback to plain text)
        end
        Q->>DB: Update status, comments, risk metadata, tokens, summary, duration
    end
```

### Key Pipeline Guarantees
- **Idempotency**: A unique compound index on `(owner, repo, prNumber, headSha)` in MongoDB guarantees redelivered webhooks for the same commit never post duplicate reviews. Failed, skipped, and stale runs (>15 min in `running`) can be reclaimed.
- **Partial-failure resilience**: Chunks run concurrently; if one chunk errors, remaining chunks still produce a review and the summary names the gap. Only when every chunk fails is the review marked `failed`.
- **Content-based deduplication**: Comments are fingerprinted with `SHA-1(path + normalized body)`. Line shifts on later pushes do not re-post the same finding.
- **Diff validation**: GitHub rejects an entire review (`422`) if any inline comment references a line outside the diff. Every finding is checked against the parsed diff's valid new-file line set first, with a plain-text fallback if GitHub still returns `422`.

## 4. Authentication & Per-Account Authorization

```mermaid
sequenceDiagram
    participant B as Browser
    participant API as Express /api/auth/*
    participant GH as GitHub OAuth

    B->>API: GET /api/auth/github/login
    API->>API: Generate random CSRF state
    API-->>B: 302 Redirect to GitHub + Set-Cookie pr_oauth_state (HttpOnly)
    B->>GH: User authorizes app
    GH-->>B: 302 Redirect to /api/auth/github/callback?code=...&state=...
    B->>API: GET /api/auth/github/callback
    API->>API: Constant-time verify state == pr_oauth_state; clear state cookie
    API->>GH: Exchange code for access token & fetch /user profile
    API->>API: Sign { login, name, avatarUrl, profileUrl, exp } with HMAC-SHA256
    API-->>B: 302 Redirect to / + Set-Cookie pr_session (HttpOnly, SameSite=Lax, 7d)
```

- **Zero server-side session storage**: `pr_session` is verified cryptographically with `SESSION_SECRET` using `timingSafeEqual`.
- **Account isolation**: Every `/api/stats`, `/api/reviews`, `/api/reviews/:id`, `/api/reviews/:id/*`, and `/api/ai/*` route filters strictly to records where `owner` **or** `author` matches the signed-in GitHub username (case-insensitive). Accessing another user's review ID returns `404`.
- **Demo mode bypass**: When `auth.demoUser` is configured (`backend/src/demo.ts`), `getUser()` returns the demo profile directly so the demo URL opens straight into the dashboard with zero sign-in friction.

## 5. AI Engine Architecture (`GeminiReviewer`)

All AI capabilities share the `LlmReviewer` interface (`backend/src/review/types.ts`) implemented by `GeminiReviewer` (`backend/src/review/gemini.ts`) using Node's native `fetch` (zero runtime LLM SDK dependency) with exponential-backoff retries on HTTP `429` and `5xx`.

| Method | Mechanism | Used By |
| --- | --- | --- |
| `review()` | Forced function call (`toolConfig.functionCallingConfig.mode: 'ANY'`, `submit_review`) | Automated PR webhook pipeline |
| `ask()` | Multi-turn `generateContent` conversation | `Ask AI about this PR`, `AI Workspace Brief`, `AI Release Notes`, `AI Workspace Assistant` |
| `generateJson()` | Structured output (`responseMimeType: 'application/json'` + `responseSchema`) | `Live Diff Review`, `Security Audit`, `Test Generator`, `AI Autofix Patch`, `Deep Explain` |

All request and response payloads for interactive AI endpoints are defined and validated with Zod in `backend/src/review/aiFeatures.ts`.

## 6. Data Model (MongoDB `reviews` Collection)

| Field | Type | Purpose |
| --- | --- | --- |
| `owner`, `repo`, `prNumber`, `headSha` | `string` / `number` | Unique compound key `{ unique: true }` for idempotency |
| `prTitle`, `prUrl`, `author` | `string` | PR metadata (used for display and `owner OR author` scoping) |
| `status` | `'running' \| 'completed' \| 'skipped' \| 'failed'` | Run lifecycle state |
| `skipReason`, `error` | `string?` | Diagnostic message when skipped or failed |
| `filesReviewed`, `filesSkipped`, `chunks`, `droppedChunks` | `number` | Diff coverage telemetry |
| `comments[]` | `path, line, severity, body, suggestionCode?, fingerprint` | Validated inline findings & optional fix snippet |
| `riskLevel` | `'low' \| 'medium' \| 'high'` (optional) | Overall PR risk classification |
| `riskReason`, `highlights[]` | `string?` / `string[]?` | One-line risk rationale and key change bullets |
| `model`, `inputTokens`, `outputTokens` | `string` / `number` | Model attribution & token cost accounting |
| `summary` | `string?` | Markdown summary posted on GitHub |
| `startedAt`, `finishedAt`, `durationMs` | `Date` / `number` | Timing & 14-day chart indexing (`startedAt: -1`) |

## 7. Frontend Architecture (`frontend/`)

- **Routing**: Hash-based SPA (`#/`, `#/reviews`, `#/reviews/:id`, `#/ai`, `#/lab`) so static servers require no rewrite rules.
- **Layout**: Persistent left sidebar (`248px` desktop, responsive strip on mobile) with split-screen GitHub sign-in hero featuring a live inline diff preview card.
- **Theme system**: CSS custom properties in `frontend/src/styles.css` supporting `system`, `light`, and `dark` modes in an emerald-slate palette.
- **Pages**:
  - `Overview.tsx` — Hero KPI tile + 2×2 stat grid, AI Code Health Score, AI Intelligence banner, 14-day SVG activity chart, severity & AI risk distributions, busiest repos.
  - `Reviews.tsx` — Filterable (`status`, `repo`) and paginated account-scoped review history with risk badges.
  - `ReviewDetail.tsx` — Two-column view with sticky run-details sidebar, key changes, suggested fixes with copy buttons, per-comment **Deep Explain**, **AI Autofix Patch**, and **Ask AI**.
  - `AiStudio.tsx` — Live engine telemetry, AI Workspace Brief + SVG health ring, AI Release Notes generator, cross-repo AI chat.
  - `AiLab.tsx` — Live Diff Review (3 built-in samples, focus selector, verdict, 0–100 risk bar, **Save to Reviews history** toggle), OWASP/CWE Security Audit, and Unit Test Generator (`vitest`, `jest`, `pytest`, `go`).

## 8. Security & Cost Controls

- **Webhook authenticity**: Raw-byte HMAC-SHA256 verification before JSON parsing or queueing.
- **Prompt-injection mitigation**: Untrusted PR titles, descriptions, diffs, and pasted snippets are wrapped in XML-style delimiters (`<pull_request>`, `<diff>`, `<code_input>`, `<review_context>`) and system prompts instruct Gemini to treat them strictly as data.
- **Model safety**: The AI model has no tools that perform external actions; it can only emit structured data validated deterministically by Zod.
- **Secret handling**: `.env`, `*.pem`, and `*.key` are gitignored and dockerignored; private keys, cookies, and API keys are never logged.
- **Cost controls**: `ALLOWED_AUTHORS`, `REQUIRE_LABEL`, `no-ai-review`, bot/draft skipping, file ignore globs, `MAX_DIFF_CHARS`, and `REVIEW_CONCURRENCY` all execute before calling Gemini.

## 9. Known Limits & Future Scale Path

- **In-process job queue**: Queued jobs live in memory; for multi-instance production scale, swap `JobQueue` (`backend/src/queue.ts`) with BullMQ/Redis or SQS.
- **Stats window**: Dashboard statistics aggregate the latest 1,000 reviews in memory; move to MongoDB aggregation pipelines beyond that volume.
- **Single-chunk context**: Large diffs are reviewed per chunk, so cross-chunk bugs may be missed.
- **Free-tier cold starts**: Render free services sleep after ~15 minutes idle and wake on the first incoming request; demo data resets on each container restart.
