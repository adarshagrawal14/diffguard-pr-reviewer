# Setup walkthrough

This guide takes you from a local checkout to live GitHub OAuth sign-in and automated Gemini pull request reviews. For architecture diagrams and system design details, see [ARCHITECTURE.md](ARCHITECTURE.md).

> **Just want to explore?** Run `npm run install:all`, then `npm run demo` (terminal 1) and `npm run dev:frontend` (terminal 2). Open `http://localhost:5173` — demo mode opens straight into the dashboard as `@adarsh` with 40 fake reviews and mock AI features (no login, accounts, or database required).

You need:

- **Node.js `>=22.13`** (or Docker)
- A **GitHub** account
- A **Google Gemini API key** (free tier available at https://aistudio.google.com/apikey)
- **MongoDB** (free cloud cluster on **MongoDB Atlas**, local Homebrew MongoDB, or Docker)

## 1. Install dependencies

From inside `PR-Reviewer/`:

```bash
npm run install:all
```

This installs root tooling (ESLint, Prettier, Husky, commitlint) plus `backend/` and `frontend/` dependencies.

## 2. Create the GitHub App (webhooks + OAuth sign-in)

Go to GitHub: **Settings → Developer settings → GitHub Apps → New GitHub App**.

| Field | Value |
| --- | --- |
| GitHub App name | Anything unique, e.g. `adarsh-pr-reviewer` |
| Homepage URL | Your GitHub profile or repo URL |
| Callback URL *(Identifying and authorizing users)* | `http://localhost:5173/api/auth/github/callback` |
| Webhook → Active | Checked |
| Webhook URL | Your public tunnel URL (see step 3; placeholder is fine for now) |
| Webhook secret | A long random string — must match `GITHUB_WEBHOOK_SECRET` in `.env` |

**Repository permissions** (everything else stays **No access**):

- **Pull requests**: `Read and write` (reads diffs, posts inline review comments & suggestions)
- **Contents**: `Read-only` (reads optional `.pr-reviewer.yml`)
- **Metadata**: `Read-only` (mandatory)

**Subscribe to events:** tick **Pull request** (checkbox appears after setting Pull requests permission).

**Where can this app be installed?** Choose **Only on this account** for personal use, or **Any account** if other GitHub users will install and sign in.

After clicking **Create GitHub App**:

1. Note the numeric **App ID** → `GITHUB_APP_ID`.
2. Copy the **Client ID** (starts with `Iv...`) → `GITHUB_CLIENT_ID`.
3. Click **Generate a new client secret** → `GITHUB_CLIENT_SECRET`.
4. Under **Private keys → Generate a private key**, download the `.pem` file (never commit it).
5. Convert the `.pem` file to a single line with `\n` escapes:
   - macOS/Linux (copies directly to clipboard on macOS):
     ```bash
     awk 'NF {printf "%s\\n", $0}' ~/Downloads/your-app.private-key.pem | pbcopy
     ```
   - PowerShell:
     ```powershell
     (Get-Content .\your-app.private-key.pem -Raw) -replace "`r?`n", '\n'
     ```
   Make sure the resulting string starts with `-----BEGIN RSA PRIVATE KEY-----\n` and ends with `\n-----END RSA PRIVATE KEY-----`.
6. Click **Install App** in the left sidebar and install it on the repository(ies) you want reviewed.

## 3. Set up a webhook tunnel (local development)

GitHub must be able to POST webhook events to your local server on port `3001`:

- **smee.io** (recommended for local dev): create a channel at https://smee.io, paste the channel URL directly into the GitHub App's **Webhook URL**, and run:
  ```bash
  npx smee-client --url https://smee.io/<channel> --target http://localhost:3001/webhook
  ```
- **ngrok / cloudflared**: run `ngrok http 3001` and set the GitHub App's **Webhook URL** to `https://<id>.ngrok-free.app/webhook`.

For production hosting, deploy the backend behind a public HTTPS URL and update both the Webhook URL and `APP_URL` / Callback URL.

## 4. Set up MongoDB

Choose any option:

- **Option A — MongoDB Atlas (free cloud DB)**
  1. Create an **M0 (Free)** cluster at https://www.mongodb.com/cloud/atlas/register.
  2. Under **Security → Database Access**, create a database user with read/write access.
  3. Under **Security → Network Access**, add your IP address — or `0.0.0.0/0` (*Allow Access from Anywhere*) so dynamic Wi-Fi/ISP IPs don't interrupt local dev.
  4. Copy the `mongodb+srv://...` URI and insert `/pr-reviewer` before `?`:
     ```dotenv
     MONGO_URI=mongodb+srv://<username>:<password>@<cluster-url>/pr-reviewer?retryWrites=true&w=majority
     ```
- **Option B — Local MongoDB (macOS Homebrew)**
  ```bash
  brew tap mongodb/brew
  brew install mongodb-community@7.0
  brew services start mongodb-community@7.0
  ```
  Use `MONGO_URI=mongodb://localhost:27017/pr-reviewer`.
- **Option C — Docker Compose**
  [docker-compose.yml](../docker-compose.yml) runs `mongo:7`, `backend`, and `frontend` together (`docker compose up --build`, dashboard on `http://localhost:3000`). If using Docker Compose, set `APP_URL=http://localhost:3000` in `.env` and add `http://localhost:3000/api/auth/github/callback` to your GitHub App's Callback URL list.

## 5. Configure `.env`

Copy `.env.example` to `.env` and fill in every required value:

```bash
cp .env.example .env
```

Generate strong random secrets (48 hex chars each) for `GITHUB_WEBHOOK_SECRET` and `SESSION_SECRET`:

```bash
node -e "const c=require('node:crypto'); console.log('WEBHOOK='+c.randomBytes(24).toString('hex')); console.log('SESSION='+c.randomBytes(24).toString('hex'))"
```

| Variable | Required | Description |
| --- | --- | --- |
| `GITHUB_APP_ID` | Yes | Numeric App ID from GitHub App settings |
| `GITHUB_PRIVATE_KEY` | Yes | Single-line `.pem` contents inside double quotes (`\n` escapes) |
| `GITHUB_WEBHOOK_SECRET` | Yes | Must match the Webhook secret in your GitHub App |
| `GEMINI_API_KEY` | Yes | API key from https://aistudio.google.com/apikey |
| `GEMINI_MODEL` | No | Defaults to `gemini-2.5-flash` |
| `GITHUB_CLIENT_ID` | Yes | OAuth Client ID from GitHub App settings |
| `GITHUB_CLIENT_SECRET` | Yes | OAuth Client Secret from GitHub App settings |
| `SESSION_SECRET` | Yes | Random string (≥16 chars) used to sign session cookies |
| `APP_URL` | No | Dashboard origin for OAuth redirect (defaults to `http://localhost:5173`) |
| `MONGO_URI` | No | Defaults to `mongodb://localhost:27017/pr-reviewer` |
| `ALLOWED_AUTHORS` | No | Comma-separated GitHub usernames permitted for AI review (empty = all) |
| `REQUIRE_LABEL` | No | Require this label before reviewing a PR (e.g. `trigger-review`) |
| `PORT` | No | Backend port (defaults to `3001`) |
| `MAX_DIFF_CHARS` | No | Upper bound on diff characters sent per PR (defaults to `300000`) |
| `REVIEW_CONCURRENCY` | No | Concurrent PR reviews (defaults to `2`) |

## 6. Run locally

Start these three commands from `PR-Reviewer/`:

```bash
# Terminal 1: Backend API + webhook receiver (:3001)
npm run dev:backend

# Terminal 2: Frontend dashboard (http://localhost:5173)
npm run dev:frontend

# Terminal 3: Webhook tunnel
npx smee-client --url https://smee.io/<channel> --target http://localhost:3001/webhook
```

Open **http://localhost:5173** and click **Connect with GitHub** to access:

- **Overview** (`#/`) — KPI bento grid, AI Code Health Score, risk distribution, activity chart
- **Reviews** (`#/reviews`) — filterable, paginated list of your account's reviews
- **Review Detail** (`#/reviews/:id`) — inline comments, suggested fixes, **AI Autofix Patch**, **Deep Explain**, and **Ask AI about this PR**
- **AI Studio** (`#/ai`) — engine telemetry, AI Workspace Brief, AI Release Notes Generator, and cross-repo AI chat
- **AI Review Lab** (`#/lab`) — Live Diff Review (3 samples + Save to Reviews toggle), OWASP/CWE Security Audit, and Unit Test Generator (Vitest, Jest, Pytest, Go)

## 7. Deploy two separate live links (Demo + Full)

The repository includes a single-origin [Dockerfile](../Dockerfile) (builds both `frontend/` and `backend/` into one container) and a [render.yaml](../render.yaml) Blueprint that creates **two separate public URLs** from the same repo:

1. **`ai-pr-reviewer-demo`** — runs `node dist/demo.js` (no login, no MongoDB, no API keys needed).
2. **`ai-pr-reviewer`** — runs `node dist/index.js` (full GitHub OAuth, webhooks, Gemini API, and MongoDB Atlas).

### Live deployment links (Render Free Tier)

- **Full App:** https://ai-pr-reviewer-czqw.onrender.com
- **Demo App (no login):** https://ai-pr-reviewer-demo-9s08.onrender.com

### Deploy on Render (100% free — `plan: free`)

1. Push your repository to GitHub (make sure `.env` is **not** committed).
2. In [Render](https://render.com/), click **New → Blueprint** and select your repo — Render reads [render.yaml](../render.yaml) automatically and provisions both services with **`plan: free`**.
3. For **`ai-pr-reviewer-demo`**: set `APP_URL` to its generated `https://...onrender.com` URL (e.g. `https://ai-pr-reviewer-demo-9s08.onrender.com`).
4. For **`ai-pr-reviewer`**: paste the values from your local `.env` (`MONGO_URI`, `GITHUB_APP_ID`, `GITHUB_PRIVATE_KEY` without outer quotes, `GITHUB_WEBHOOK_SECRET`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `GEMINI_API_KEY`, and `APP_URL=https://ai-pr-reviewer-czqw.onrender.com`). `SESSION_SECRET` is auto-generated.
5. Update your **GitHub App settings** with your live full-app URL:
   - **Callback URL**: `https://<your-full-app>.onrender.com/api/auth/github/callback`
   - **Webhook URL**: `https://<your-full-app>.onrender.com/webhook`
6. Make sure MongoDB Atlas **Network Access** allows connections (`0.0.0.0/0` is simplest for cloud hosts with dynamic outbound IPs).

*(Note: on Render's free tier, idle services sleep after ~15 minutes and wake on first visit; demo data resets whenever the demo container restarts. You can also deploy the same root `Dockerfile` on Railway or Fly.io by setting the start command to `node dist/demo.js` for Demo and `node dist/index.js` for Full.)*

## 8. Verify everything works

1. Open a non-draft pull request on an installed repository (add a small obvious bug, such as an unchecked `null` or unawaited promise).
2. Within ~30–60 seconds, Gemini posts inline review comments (with one-click ```` ```suggestion ```` blocks where applicable) and the review appears in your dashboard.
3. Optional: add `.pr-reviewer.yml` to the root of your repository to customize `focus`, `instructions`, `minSeverity`, `maxComments`, or `ignore`.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `Could not reach the server. Please try again.` on sign-in | Backend isn't running on `:3001` — check Terminal 1 for startup errors |
| `Could not connect to any servers in your MongoDB Atlas cluster` | Your IP isn't whitelisted in Atlas **Network Access** (use `0.0.0.0/0` for dynamic dev IPs) or the cluster is paused |
| `This GitHub App must be configured with a callback URL` | Add `http://localhost:5173/api/auth/github/callback` under **Identifying and authorizing users → Callback URL** and save |
| GitHub webhook delivery shows red X (`401` / `404` / timeout) | Check **App settings → Advanced → Recent Deliveries**: `401` = `GITHUB_WEBHOOK_SECRET` mismatch; `404`/timeout = tunnel URL issue |
| Delivery is `202` but no review appears | Check if it's a draft, bot PR, outside `ALLOWED_AUTHORS`, missing `REQUIRE_LABEL`, or labelled `no-ai-review` |
| Review fails with `every model call failed` | Verify `GEMINI_API_KEY`, `GEMINI_MODEL`, and API quota in Google AI Studio |
| Server exits with `Invalid configuration` | The startup log lists every missing or invalid `.env` key |
| Private key fails to parse | Ensure `GITHUB_PRIVATE_KEY` starts with `-----BEGIN RSA PRIVATE KEY-----\n` and ends with `\n-----END RSA PRIVATE KEY-----` |
| Reviews arrive as one plain comment, not inline | GitHub rejected a line position (`422`); the app falls back to a plain-text review so findings aren't lost |
