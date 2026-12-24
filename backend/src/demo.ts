import { Webhooks } from '@octokit/webhooks'
import { createApp } from './app.js'
import { GitHubOAuth } from './auth/github.js'
import { seedDemoStore } from './demo/seed.js'
import { consoleLogger as log } from './log.js'
import type { LlmReviewer } from './review/types.js'
import { MemoryReviewStore } from './store/memory.js'

// Demo mode: the real API and dashboard endpoints on top of fake, in-memory data.
// No GitHub App, Gemini key or MongoDB needed. Data resets every time it starts.
const PORT = Number(process.env['PORT'] ?? 3001)
const APP_URL = process.env['APP_URL'] ?? 'http://localhost:5173'
const SESSION_SECRET = process.env['SESSION_SECRET'] ?? crypto.randomUUID()

const store = new MemoryReviewStore()
const count = await seedDemoStore(store)

const auth = new GitHubOAuth({ clientId: 'demo', clientSecret: 'demo', appUrl: APP_URL })
auth.demoUser = {
  login: 'adarsh',
  name: 'Adarsh (Demo)',
  avatarUrl: '',
  profileUrl: 'https://github.com/adarsh',
}

const demoLlm: LlmReviewer = {
  model: 'gemini-2.5-flash',
  async review() {
    return { comments: [], usage: { inputTokens: 0, outputTokens: 0 } }
  },
  async ask({ system, messages }) {
    const q = messages.at(-1)?.content ?? ''
    if (system.includes('engineering intelligence assistant')) {
      return {
        answer:
          '### Executive summary\nYour workspace shows steady PR review activity with strong coverage across core repositories. Critical findings center on input validation and null-safety.\n### Recurring risk patterns\n- Unchecked nullable session objects in auth flows\n- Missing `await` on asynchronous webhook calls\n- Unparameterised query strings in request handlers\n### Recommended actions\n1. Resolve high-risk PRs with missing null guards first\n2. Enable strict ESLint floating-promise checks\n3. Standardise parameterised DB queries across services',
        usage: { inputTokens: 640, outputTokens: 118 },
      }
    }
    if (system.includes('release manager drafting')) {
      return {
        answer:
          '## Highlights\n- Added host configuration and improved webhook retry resilience\n- Refactored auth middleware for cleaner token checks\n\n## Fixes & Reliability\n- Guarded empty payload paths and cache refill races\n- Hardened query parameterisation across reviewed services',
        usage: { inputTokens: 480, outputTokens: 82 },
      }
    }
    return {
      answer: `[Demo AI] Based on your review data, prioritize fixing critical findings first, then check medium-risk warnings before merging. (Your question: "${q.slice(0, 80)}")`,
      usage: { inputTokens: 210, outputTokens: 38 },
    }
  },
}

// Webhook deliveries are rejected in demo mode (nobody knows this random secret).
const webhooks = new Webhooks({ secret: crypto.randomUUID() })
createApp({ webhooks, store, auth, sessionSecret: SESSION_SECRET, log, llm: demoLlm }).listen(PORT, () => {
  console.log(`\nDemo backend running on http://localhost:${PORT} with ${count} fake reviews.`)
  console.log(`Start the dashboard in another terminal:  npm run dev:frontend`)
  console.log(`Then open ${APP_URL} and click "Connect with GitHub" (signs in as @adarsh).\n`)
})
