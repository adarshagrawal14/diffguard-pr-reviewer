import { Webhooks } from '@octokit/webhooks'
import request from 'supertest'
import { beforeEach, describe, expect, it } from 'vitest'
import { createApp } from '../src/app.js'
import type { AuthProvider } from '../src/auth/github.js'
import { OAUTH_STATE_COOKIE, SESSION_COOKIE, signSession, type SessionUser } from '../src/auth/session.js'
import { registerHandlers } from '../src/github/webhooks.js'
import { silentLogger } from '../src/log.js'
import { JobQueue } from '../src/queue.js'
import { MemoryReviewStore } from '../src/store/memory.js'
import { fakeGitHub, fakeLlm, usage, type FakeGitHub } from './helpers.js'

const SECRET = 'test-webhook-secret'
const SESSION_SECRET = 'test-session-secret-1234567890'
const APP_URL = 'http://localhost:5173'
const adarshUser: SessionUser = {
  login: 'adarsh',
  name: 'Adarsh',
  avatarUrl: 'https://avatars.githubusercontent.com/u/1',
  profileUrl: 'https://github.com/adarsh',
}
const otherUser: SessionUser = {
  login: 'stranger',
  name: 'Stranger',
  avatarUrl: '',
  profileUrl: 'https://github.com/stranger',
}

function cookieFor(user: SessionUser) {
  return { cookie: `${SESSION_COOKIE}=${encodeURIComponent(signSession(user, SESSION_SECRET))}` }
}

function pullRequestPayload(action: string, over: Record<string, unknown> = {}) {
  return {
    action,
    installation: { id: 42 },
    repository: { name: 'widgets', owner: { login: 'acme' } },
    pull_request: {
      number: 7,
      title: 'Add host support',
      body: 'Lets you choose the listen host.',
      html_url: 'https://github.com/acme/widgets/pull/7',
      draft: false,
      head: { sha: 'sha-1' },
      user: { login: 'adarsh', type: 'User' },
      labels: [],
      ...over,
    },
  }
}

let webhooks: Webhooks
let store: MemoryReviewStore
let queue: JobQueue
let github: FakeGitHub
let installationsRequested: number[]
let app: ReturnType<typeof createApp>
let authProvider: AuthProvider
let llm: ReturnType<typeof fakeLlm>

beforeEach(() => {
  webhooks = new Webhooks({ secret: SECRET })
  store = new MemoryReviewStore()
  queue = new JobQueue(2, silentLogger)
  github = fakeGitHub()
  installationsRequested = []
  llm = Object.assign(
    fakeLlm(() => ({
      comments: [
        {
          path: 'src/app.ts',
          line: 12,
          severity: 'warning',
          body: 'HOST may be undefined.',
          suggestionCode: 'const host = process.env.HOST ?? "localhost"',
        },
      ],
      riskLevel: 'medium' as const,
      riskReason: 'HOST fallback missing.',
      highlights: ['Added host configuration'],
      usage,
    })),
    {
      ask: async ({ messages }: { system: string; messages: { role: string; content: string }[] }) => {
        if (messages.at(-1)?.content === 'fail') throw new Error('boom')
        return { answer: 'Add a default fallback for HOST.', usage: { inputTokens: 50, outputTokens: 12 } }
      },
      generateJson: async ({ system }: { system: string; user: string; responseSchema: Record<string, unknown> }) => {
        if (system.includes('AI Review Lab')) {
          return {
            data: {
              verdict: 'request_changes',
              riskScore: 80,
              riskLevel: 'high',
              riskReason: 'SQL injection risk.',
              highlights: ['Added login query'],
              summary: 'Fix injection before merge.',
              comments: [
                {
                  path: 'src/auth.ts',
                  line: 3,
                  severity: 'critical',
                  body: 'Use parameterised query.',
                  suggestionCode: 'db.query("SELECT * FROM users WHERE email = $1", [email])',
                },
              ],
            },
            usage: { inputTokens: 100, outputTokens: 50 },
          }
        }
        if (system.includes('security auditor')) {
          return {
            data: {
              threatLevel: 'critical',
              summary: 'Critical injection flaw.',
              vulnerabilities: [
                {
                  cwe: 'CWE-89',
                  title: 'SQL Injection',
                  severity: 'critical',
                  location: 'src/auth.ts:3',
                  exploitScenario: 'Inject OR 1=1',
                  remediation: 'Parameterise query.',
                  patchedCode: 'db.query($1, [email])',
                },
              ],
            },
            usage: { inputTokens: 100, outputTokens: 50 },
          }
        }
        if (system.includes('QA engineer')) {
          return {
            data: {
              framework: 'pytest',
              testCode: 'def test_login(): pass',
              scenarios: [{ name: 'Empty input', kind: 'edge-case', description: 'Rejects empty email.' }],
            },
            usage: { inputTokens: 90, outputTokens: 40 },
          }
        }
        if (system.includes('unified git diff patch')) {
          return {
            data: {
              patch: '--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-bad\n+good',
              checklist: ['Run tests'],
            },
            usage: { inputTokens: 80, outputTokens: 30 },
          }
        }
        return {
          data: {
            rootCause: 'Missing null guard.',
            impact: 'Server crash on undefined value.',
            fixSteps: ['Guard null', 'Add test'],
            exampleCode: 'if (!x) return null',
          },
          usage: { inputTokens: 70, outputTokens: 25 },
        }
      },
    },
  )
  authProvider = {
    appUrl: APP_URL,
    callbackPath: '/api/auth/github/callback',
    authorizationUrl: (state) => `https://github.com/login/oauth/authorize?state=${state}`,
    exchangeCodeForUser: async (code) => {
      if (code === 'boom') throw new Error('bad code')
      return adarshUser
    },
  }
  registerHandlers(webhooks, {
    getGitHub: async (id) => {
      installationsRequested.push(id)
      return github
    },
    review: {
      llm,
      store,
      log: silentLogger,
      maxDiffChars: 300_000,
    },
    queue,
    log: silentLogger,
  })
  app = createApp({ webhooks, store, auth: authProvider, sessionSecret: SESSION_SECRET, log: silentLogger, llm })
})

async function deliver(event: string, payload: unknown, opts: { signature?: string; delivery?: string } = {}) {
  const body = JSON.stringify(payload)
  return request(app)
    .post('/webhook')
    .set('content-type', 'application/json')
    .set('x-github-event', event)
    .set('x-github-delivery', opts.delivery ?? 'delivery-1')
    .set('x-hub-signature-256', opts.signature ?? (await webhooks.sign(body)))
    .send(body)
}

describe('POST /webhook', () => {
  it('accepts a signed pull request event, answers immediately and reviews in the background', async () => {
    const res = await deliver('pull_request', pullRequestPayload('opened'))
    expect(res.status).toBe(202)

    await queue.onIdle()
    expect(installationsRequested).toEqual([42])
    expect(github.created).toHaveLength(1)
    expect(github.created[0]).toMatchObject({ owner: 'acme', repo: 'widgets', pullNumber: 7, commitId: 'sha-1' })
    const { items } = await store.list({ limit: 10, skip: 0 })
    expect(items[0]).toMatchObject({ status: 'completed', prTitle: 'Add host support', author: 'adarsh' })
  })

  it.each(['synchronize', 'reopened', 'ready_for_review'])('also reviews on %s', async (action) => {
    expect((await deliver('pull_request', pullRequestPayload(action))).status).toBe(202)
    await queue.onIdle()
    expect(github.created).toHaveLength(1)
  })

  it('ignores actions it does not care about', async () => {
    expect((await deliver('pull_request', pullRequestPayload('closed'))).status).toBe(202)
    expect((await deliver('ping', { zen: 'Keep it logically awesome.' })).status).toBe(202)
    await queue.onIdle()
    expect(github.created).toHaveLength(0)
    expect(installationsRequested).toHaveLength(0)
  })

  it('reviews a redelivered event only once', async () => {
    await deliver('pull_request', pullRequestPayload('opened'), { delivery: 'a' })
    await queue.onIdle()
    await deliver('pull_request', pullRequestPayload('opened'), { delivery: 'b' })
    await queue.onIdle()
    expect(github.created).toHaveLength(1)
  })

  it('rejects a wrong signature and does nothing', async () => {
    const res = await deliver('pull_request', pullRequestPayload('opened'), { signature: 'sha256=' + '0'.repeat(64) })
    expect(res.status).toBe(401)
    await queue.onIdle()
    expect(installationsRequested).toHaveLength(0)
  })

  it('rejects a body that was changed after signing', async () => {
    const original = JSON.stringify(pullRequestPayload('opened'))
    const signature = await webhooks.sign(original)
    const res = await request(app)
      .post('/webhook')
      .set('content-type', 'application/json')
      .set('x-github-event', 'pull_request')
      .set('x-github-delivery', 'd')
      .set('x-hub-signature-256', signature)
      .send(original.replace('sha-1', 'evil'))
    expect(res.status).toBe(401)
  })

  it('rejects requests missing the GitHub headers', async () => {
    const res = await request(app).post('/webhook').set('content-type', 'application/json').send('{}')
    expect(res.status).toBe(400)
  })

  it('rejects a validly signed body that is not JSON', async () => {
    const body = 'not json'
    const res = await request(app)
      .post('/webhook')
      .set('x-github-event', 'pull_request')
      .set('x-github-delivery', 'd')
      .set('x-hub-signature-256', await webhooks.sign(body))
      .send(body)
    expect(res.status).toBe(400)
  })

  it('skips pull requests from bots', async () => {
    await deliver('pull_request', pullRequestPayload('opened', { user: { login: 'dependabot[bot]', type: 'Bot' } }))
    await queue.onIdle()
    expect(github.created).toHaveLength(0)
    expect((await store.list({ limit: 1, skip: 0 })).items[0]!.status).toBe('skipped')
  })
})

describe('dashboard auth', () => {
  it('redirects login to GitHub and sets an HttpOnly state cookie', async () => {
    const res = await request(app).get('/api/auth/github/login')
    expect(res.status).toBe(302)
    expect(res.headers['location']).toContain('https://github.com/login/oauth/authorize?state=')
    expect(String(res.headers['set-cookie'])).toContain(`${OAUTH_STATE_COOKIE}=`)
    expect(String(res.headers['set-cookie'])).toContain('HttpOnly')
  })

  it('completes OAuth callback, sets session cookie, and serves /api/auth/me', async () => {
    const res = await request(app)
      .get('/api/auth/github/callback?code=good&state=abc')
      .set('cookie', `${OAUTH_STATE_COOKIE}=abc`)
    expect(res.status).toBe(302)
    expect(res.headers['location']).toBe(`${APP_URL}/`)
    const cookies = res.headers['set-cookie'] as unknown as string[]
    const sessionCookie = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`))!
    expect(sessionCookie).toContain('HttpOnly')

    const me = await request(app).get('/api/auth/me').set('cookie', sessionCookie.split(';')[0]!)
    expect(me.status).toBe(200)
    expect(me.body.user).toEqual(adarshUser)
  })

  it('handles cancelled, invalid-state, and failed OAuth callbacks', async () => {
    const cancelled = await request(app).get('/api/auth/github/callback?error=access_denied')
    expect(cancelled.headers['location']).toBe(`${APP_URL}/?auth_error=cancelled`)

    const badState = await request(app)
      .get('/api/auth/github/callback?code=good&state=wrong')
      .set('cookie', `${OAUTH_STATE_COOKIE}=right`)
    expect(badState.headers['location']).toBe(`${APP_URL}/?auth_error=invalid_state`)

    const failed = await request(app)
      .get('/api/auth/github/callback?code=boom&state=ok')
      .set('cookie', `${OAUTH_STATE_COOKIE}=ok`)
    expect(failed.headers['location']).toBe(`${APP_URL}/?auth_error=oauth_failed`)
  })

  it('bypasses login in demo mode when demoUser is configured and clears session on logout', async () => {
    authProvider.demoUser = adarshUser
    const me = await request(app).get('/api/auth/me')
    expect(me.status).toBe(200)
    expect(me.body.user).toEqual(adarshUser)

    const stats = await request(app).get('/api/stats')
    expect(stats.status).toBe(200)

    const res = await request(app).get('/api/auth/github/login')
    expect(res.status).toBe(302)
    expect(res.headers['location']).toBe(`${APP_URL}/`)
    expect(String(res.headers['set-cookie'])).toContain(`${SESSION_COOKIE}=`)

    const logout = await request(app).post('/api/auth/logout')
    expect(logout.status).toBe(200)
    expect(String(logout.headers['set-cookie'])).toContain('Max-Age=0')
  })
})

describe('dashboard API', () => {
  const auth = cookieFor(adarshUser)

  async function seed() {
    await deliver('pull_request', pullRequestPayload('opened'))
    await queue.onIdle()
    return (await store.list({ limit: 1, skip: 0 })).items[0]!
  }

  it('requires a valid session cookie', async () => {
    for (const path of ['/api/auth/me', '/api/stats', '/api/reviews', '/api/reviews/abc']) {
      expect((await request(app).get(path)).status).toBe(401)
      expect((await request(app).get(path).set('cookie', `${SESSION_COOKIE}=tampered.token`)).status).toBe(401)
    }
  })

  it('isolates stats, lists, and details to the signed-in GitHub account', async () => {
    const review = await seed()
    const otherAuth = cookieFor(otherUser)

    expect((await request(app).get('/api/stats').set(otherAuth)).body.totals.reviews).toBe(0)
    expect((await request(app).get('/api/reviews').set(otherAuth)).body.total).toBe(0)
    expect((await request(app).get(`/api/reviews/${review.id}`).set(otherAuth)).status).toBe(404)
  })

  it('lists reviews without comment bodies but with a count', async () => {
    await seed()
    const res = await request(app).get('/api/reviews').set(auth)
    expect(res.status).toBe(200)
    expect(res.body.total).toBe(1)
    expect(res.body.items[0]).toMatchObject({ owner: 'acme', repo: 'widgets', status: 'completed', commentCount: 1 })
    expect(res.body.items[0].comments).toBeUndefined()
  })

  it('filters and paginates', async () => {
    await seed()
    expect((await request(app).get('/api/reviews?status=failed').set(auth)).body.total).toBe(0)
    expect((await request(app).get('/api/reviews?repo=acme/widgets').set(auth)).body.total).toBe(1)
    expect((await request(app).get('/api/reviews?repo=acme/other').set(auth)).body.total).toBe(0)
    expect((await request(app).get('/api/reviews?limit=1000&page=-3').set(auth)).body).toMatchObject({
      limit: 100,
      page: 1,
    })
    expect((await request(app).get('/api/reviews?status=bogus').set(auth)).status).toBe(400)
  })

  it('returns one review with its comments, or 404', async () => {
    const review = await seed()
    const res = await request(app).get(`/api/reviews/${review.id}`).set(auth)
    expect(res.status).toBe(200)
    expect(res.body.comments[0]).toMatchObject({ path: 'src/app.ts', line: 12, severity: 'warning' })
    expect((await request(app).get('/api/reviews/nope').set(auth)).status).toBe(404)
  })

  it('answers follow-up questions via POST /api/reviews/:id/ask with scoping and validation', async () => {
    const review = await seed()
    const ok = await request(app)
      .post(`/api/reviews/${review.id}/ask`)
      .set(auth)
      .send({ question: 'What should I fix first?' })
    expect(ok.status).toBe(200)
    expect(ok.body).toEqual({
      answer: 'Add a default fallback for HOST.',
      usage: { inputTokens: 50, outputTokens: 12 },
    })

    expect(
      (await request(app).post(`/api/reviews/${review.id}/ask`).set(cookieFor(otherUser)).send({ question: 'hi' }))
        .status,
    ).toBe(404)
    expect((await request(app).post(`/api/reviews/${review.id}/ask`).set(auth).send({ question: '' })).status).toBe(400)
    expect((await request(app).post(`/api/reviews/${review.id}/ask`).set(auth).send({ question: 'fail' })).status).toBe(
      502,
    )

    const noLlmApp = createApp({
      webhooks,
      store,
      auth: authProvider,
      sessionSecret: SESSION_SECRET,
      log: silentLogger,
    })
    expect(
      (await request(noLlmApp).post(`/api/reviews/${review.id}/ask`).set(auth).send({ question: 'hi' })).status,
    ).toBe(503)
  })

  it('serves AI Studio status, insights, release notes, and workspace chat', async () => {
    await seed()

    const status = await request(app).get('/api/ai/status').set(auth)
    expect(status.status).toBe(200)
    expect(status.body).toMatchObject({ provider: 'gemini', enabled: true })

    const insights = await request(app).post('/api/ai/insights').set(auth).send({})
    expect(insights.status).toBe(200)
    expect(insights.body.healthScore).toBeTypeOf('number')
    expect(insights.body.report).toContain('HOST')

    const notes = await request(app).post('/api/ai/release-notes').set(auth).send({ repo: 'acme/widgets' })
    expect(notes.status).toBe(200)
    expect(notes.body.reviewCount).toBe(1)

    const chat = await request(app).post('/api/ai/chat').set(auth).send({ question: 'Which repo is riskiest?' })
    expect(chat.status).toBe(200)
    expect(chat.body.answer).toContain('HOST')

    expect((await request(app).post('/api/ai/chat').set(auth).send({ question: '' })).status).toBe(400)
    expect((await request(app).post('/api/ai/insights').set(cookieFor(otherUser)).send({})).body.healthScore).toBe(100)
    expect((await request(app).post('/api/ai/release-notes').set(cookieFor(otherUser)).send({})).body.reviewCount).toBe(
      0,
    )
  })

  it('runs AI Review Lab, saves to history, and supports Autofix and Deep Explain', async () => {
    const lab = await request(app)
      .post('/api/ai/lab/review')
      .set(auth)
      .send({ title: 'SQL check', code: 'const q = "SELECT " + email', focus: 'security', saveToHistory: true })
    expect(lab.status).toBe(200)
    expect(lab.body.verdict).toBe('request_changes')
    expect(lab.body.savedReviewId).toBeTruthy()

    const sec = await request(app).post('/api/ai/lab/security').set(auth).send({ code: 'const q = "SELECT " + email' })
    expect(sec.status).toBe(200)
    expect(sec.body.vulnerabilities[0].cwe).toBe('CWE-89')

    const tests = await request(app)
      .post('/api/ai/lab/tests')
      .set(auth)
      .send({ code: 'function login(email) { return email }', framework: 'pytest' })
    expect(tests.status).toBe(200)
    expect(tests.body.framework).toBe('pytest')

    const autofix = await request(app).post(`/api/reviews/${lab.body.savedReviewId}/autofix`).set(auth).send({})
    expect(autofix.status).toBe(200)
    expect(autofix.body.patch).toContain('+++ b/src/app.ts')

    const explain = await request(app)
      .post(`/api/reviews/${lab.body.savedReviewId}/explain`)
      .set(auth)
      .send({ commentIndex: 0 })
    expect(explain.status).toBe(200)
    expect(explain.body.rootCause).toBe('Missing null guard.')

    expect(
      (await request(app).post(`/api/reviews/${lab.body.savedReviewId}/explain`).set(auth).send({ commentIndex: 99 }))
        .status,
    ).toBe(400)
    expect(
      (await request(app).post(`/api/reviews/${lab.body.savedReviewId}/autofix`).set(cookieFor(otherUser)).send({}))
        .status,
    ).toBe(404)
    expect((await request(app).post('/api/ai/lab/review').set(auth).send({ code: 'short' })).status).toBe(400)
    expect((await request(app).post('/api/ai/lab/security').set(auth).send({ code: 'short' })).status).toBe(400)
    expect((await request(app).post('/api/ai/lab/tests').set(auth).send({ code: 'short' })).status).toBe(400)

    const noLlmApp = createApp({
      webhooks,
      store,
      auth: authProvider,
      sessionSecret: SESSION_SECRET,
      log: silentLogger,
    })
    expect(
      (await request(noLlmApp).post('/api/ai/lab/review').set(auth).send({ code: 'const a = 1; const b = 2;' })).status,
    ).toBe(503)
    expect(
      (await request(noLlmApp).post('/api/ai/lab/security').set(auth).send({ code: 'const a = 1; const b = 2;' }))
        .status,
    ).toBe(503)
    expect(
      (await request(noLlmApp).post('/api/ai/lab/tests').set(auth).send({ code: 'const a = 1; const b = 2;' })).status,
    ).toBe(503)
    expect(
      (await request(noLlmApp).post(`/api/reviews/${lab.body.savedReviewId}/autofix`).set(auth).send({})).status,
    ).toBe(503)
    expect(
      (
        await request(noLlmApp)
          .post(`/api/reviews/${lab.body.savedReviewId}/explain`)
          .set(auth)
          .send({ commentIndex: 0 })
      ).status,
    ).toBe(503)
    expect(
      (
        await request(app)
          .post(`/api/reviews/${lab.body.savedReviewId}/explain`)
          .set(cookieFor(otherUser))
          .send({ commentIndex: 0 })
      ).status,
    ).toBe(404)
  })

  it('returns statistics', async () => {
    await seed()
    const res = await request(app).get('/api/stats').set(auth)
    expect(res.status).toBe(200)
    expect(res.body.totals).toMatchObject({ reviews: 1, completed: 1, commentsPosted: 1 })
    expect(res.body.bySeverity.warning).toBe(1)
    expect(res.body.byDay).toHaveLength(14)
  })

  it('serves an unauthenticated health check', async () => {
    expect((await request(app).get('/health')).body).toEqual({ status: 'ok' })
  })
})
