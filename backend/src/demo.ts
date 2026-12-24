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
  async generateJson({ system }) {
    if (system.includes('AI Review Lab')) {
      return {
        data: {
          verdict: 'request_changes',
          riskScore: 84,
          riskLevel: 'high',
          riskReason: 'Detected potential injection/race condition risk on hot execution path.',
          highlights: ['Modified request handling logic', 'Added unguarded state or query operation'],
          summary: 'The snippet introduces a high-severity defect that should be resolved before merging.',
          comments: [
            {
              path: 'src/auth.ts',
              line: 4,
              severity: 'critical',
              body: 'User-controlled input or mutable state is used without validation or guarding.',
              suggestionCode: 'const rows = await db.query("SELECT * FROM users WHERE email = $1", [email])',
            },
            {
              path: 'src/auth.ts',
              line: 7,
              severity: 'warning',
              body: 'Missing explicit error handling and null check before returning the response.',
              suggestionCode: 'if (!rows[0]) return res.status(401).json({ error: "Invalid credentials" })',
            },
          ],
        },
        usage: { inputTokens: 420, outputTokens: 165 },
      }
    }
    if (system.includes('application security auditor')) {
      return {
        data: {
          threatLevel: 'critical',
          summary: 'Found 2 OWASP/CWE security issues requiring immediate remediation before deployment.',
          vulnerabilities: [
            {
              cwe: 'CWE-89',
              title: 'SQL Injection via String Interpolation',
              severity: 'critical',
              location: 'src/auth.ts:4',
              exploitScenario:
                "An attacker supplies `admin'--` as the email parameter to bypass password verification.",
              remediation: 'Use parameterised queries with bound placeholders instead of template interpolation.',
              patchedCode: 'const user = await db.query("SELECT id, hash FROM users WHERE email = $1", [email])',
            },
            {
              cwe: 'CWE-209',
              title: 'Unchecked Null Dereference & Error Exposure',
              severity: 'warning',
              location: 'src/auth.ts:7',
              exploitScenario: 'Malformed inputs trigger unhandled exceptions leaking stack traces to callers.',
              remediation: 'Validate inputs with Zod and return generic 401/400 error payloads.',
            },
          ],
        },
        usage: { inputTokens: 460, outputTokens: 190 },
      }
    }
    if (system.includes('staff QA engineer')) {
      return {
        data: {
          framework: 'vitest',
          testCode: `import { describe, expect, it } from 'vitest'\n\ndescribe('reviewed handler', () => {\n  it('rejects empty input safely', async () => {\n    expect(() => handleInput('')).toThrow()\n  })\n\n  it('neutralizes SQL injection payloads', async () => {\n    const res = await handleInput("admin' OR 1=1 --")\n    expect(res.authorized).toBe(false)\n  })\n})`,
          scenarios: [
            {
              name: 'Empty or missing input',
              kind: 'edge-case',
              description: 'Ensures empty payloads return 400 safely.',
            },
            {
              name: 'Injection payload',
              kind: 'security',
              description: 'Verifies untrusted SQL/control characters are escaped.',
            },
            {
              name: 'Upstream failure path',
              kind: 'failure-path',
              description: 'Confirms errors are handled without leaks.',
            },
          ],
        },
        usage: { inputTokens: 380, outputTokens: 140 },
      }
    }
    if (system.includes('minimal unified git diff patch')) {
      return {
        data: {
          patch: `--- a/src/app.ts\n+++ b/src/app.ts\n@@ -10,4 +10,5 @@\n-  const host = process.env.HOST\n+  const host = process.env.HOST ?? 'localhost'\n+  if (!host) throw new Error('HOST is required')`,
          checklist: [
            'Apply patch with `git apply fix.patch`',
            'Run unit and integration tests (`npm test`)',
            'Verify null/undefined edge cases manually',
          ],
        },
        usage: { inputTokens: 340, outputTokens: 98 },
      }
    }
    return {
      data: {
        rootCause:
          'A value that can be undefined or attacker-controlled flows into a critical sink without validation.',
        impact: 'In production this can trigger unhandled 500 crashes, corrupted state, or unauthorized access.',
        fixSteps: [
          'Validate or guard the input at the boundary before using it.',
          'Add an explicit fallback or early return with a safe error response.',
          'Add a regression unit test covering the failing case.',
        ],
        exampleCode: 'if (!value) {\n  return res.status(400).json({ error: "Missing required value" })\n}',
      },
      usage: { inputTokens: 290, outputTokens: 112 },
    }
  },
}

// Webhook deliveries are rejected in demo mode (nobody knows this random secret).
const STATIC_DIR = process.env['STATIC_DIR']
const webhooks = new Webhooks({ secret: crypto.randomUUID() })
createApp({ webhooks, store, auth, sessionSecret: SESSION_SECRET, log, llm: demoLlm, staticDir: STATIC_DIR }).listen(
  PORT,
  () => {
    console.log(`\nDemo backend running on http://localhost:${PORT} with ${count} fake reviews.`)
    console.log(`Start the dashboard in another terminal:  npm run dev:frontend`)
    console.log(`Then open ${APP_URL} — opens straight into the dashboard as @adarsh (no login).\n`)
  },
)
