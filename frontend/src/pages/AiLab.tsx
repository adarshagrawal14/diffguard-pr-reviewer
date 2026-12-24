import { useState } from 'react'
import {
  api,
  UnauthorizedError,
  type LabFocus,
  type LabReviewResponse,
  type SecurityAuditResponse,
  type TestFramework,
  type TestGenResponse,
} from '../api'
import { RiskBadge, SeverityBadge } from '../components/Badges'
import { compact } from '../format'

type LabTab = 'review' | 'security' | 'tests'

const SAMPLES: { id: string; label: string; title: string; focus: LabFocus; code: string }[] = [
  {
    id: 'auth-sql',
    label: 'Auth & SQL Injection',
    title: 'Login endpoint update',
    focus: 'security',
    code: `diff --git a/src/auth.ts b/src/auth.ts
@@ -1,10 +1,11 @@
 export async function login(req: Request, res: Response) {
   const { email, password } = req.body
+  const query = \`SELECT id, hash FROM users WHERE email = '\${email}'\`
+  const rows = await db.query(query)
+  if (rows[0].hash === password) {
+    return res.json({ token: signJwt({ id: rows[0].id }) })
+  }
   return res.status(401).json({ error: 'Unauthorized' })
 }`,
  },
  {
    id: 'cache-race',
    label: 'Async Cache Race',
    title: 'Refill cache on miss',
    focus: 'concurrency',
    code: `diff --git a/src/cache.ts b/src/cache.ts
@@ -1,9 +1,12 @@
 const cache = new Map<string, User>()
 export async function getUser(id: string) {
+  if (!cache.has(id)) {
+    fetchUserFromDb(id).then((u) => cache.set(id, u))
+  }
+  const user = cache.get(id)!
+  return user.email.toLowerCase()
 }`,
  },
  {
    id: 'react-leak',
    label: 'React State Leak',
    title: 'Fetch user profile hook',
    focus: 'reliability',
    code: `diff --git a/src/useProfile.tsx b/src/useProfile.tsx
@@ -1,9 +1,11 @@
 export function useProfile(userId: string) {
   const [profile, setProfile] = useState<Profile | null>(null)
   useEffect(() => {
+    fetch(\`/api/users/\${userId}\`)
+      .then((r) => r.json())
+      .then((data) => setProfile(data))
+    setInterval(() => fetch(\`/api/users/\${userId}/ping\`), 5000)
   }, [userId])
   return profile
 }`,
  },
]

const FOCUS_OPTIONS: { value: LabFocus; label: string }[] = [
  { value: 'all', label: 'All Issues' },
  { value: 'security', label: 'Security' },
  { value: 'performance', label: 'Performance' },
  { value: 'concurrency', label: 'Concurrency' },
  { value: 'reliability', label: 'Reliability' },
]

const FRAMEWORK_OPTIONS: { value: TestFramework; label: string }[] = [
  { value: 'vitest', label: 'Vitest' },
  { value: 'jest', label: 'Jest' },
  { value: 'pytest', label: 'Pytest' },
  { value: 'go', label: 'Go' },
]

const VERDICT_META = {
  approve: { label: 'Approve', cls: 'good' },
  comment: { label: 'Comment', cls: 'warning' },
  request_changes: { label: 'Request changes', cls: 'critical' },
} as const

const THREAT_META = {
  none: { label: 'No threats', cls: 'good' },
  low: { label: 'Low threat', cls: 'info' },
  medium: { label: 'Medium threat', cls: 'warning' },
  high: { label: 'High threat', cls: 'critical' },
  critical: { label: 'Critical threat', cls: 'critical' },
} as const

function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)
  const handle = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard unavailable.
    }
  }
  return (
    <button type="button" className="fix-copy" onClick={() => void handle()}>
      {copied ? 'Copied' : label}
    </button>
  )
}

export function AiLab({ onUnauthorized }: { onUnauthorized: () => void }) {
  const [tab, setTab] = useState<LabTab>('review')
  const [title, setTitle] = useState('')
  const [code, setCode] = useState('')
  const [focus, setFocus] = useState<LabFocus>('all')
  const [saveToHistory, setSaveToHistory] = useState(true)
  const [framework, setFramework] = useState<TestFramework>('vitest')

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [reviewRes, setReviewRes] = useState<LabReviewResponse | null>(null)
  const [securityRes, setSecurityRes] = useState<SecurityAuditResponse | null>(null)
  const [testRes, setTestRes] = useState<TestGenResponse | null>(null)

  function loadSample(sample: (typeof SAMPLES)[number]) {
    setTitle(sample.title)
    setCode(sample.code)
    setFocus(sample.focus)
    setError(null)
  }

  async function runAction() {
    if (code.trim().length < 10) {
      setError('Paste at least 10 characters of code or diff first (or load a sample).')
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (tab === 'review') {
        const res = await api.labReview({
          title: title.trim() || undefined,
          code,
          focus,
          saveToHistory,
        })
        setReviewRes(res)
      } else if (tab === 'security') {
        setSecurityRes(await api.labSecurity(code))
      } else {
        setTestRes(await api.labTests(code, framework))
      }
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        onUnauthorized()
        return
      }
      setError(e instanceof Error ? e.message : 'Request failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>AI Review Lab</h1>
          <p>Run instant Live Diff Reviews, OWASP/CWE Security Audits, and targeted Unit Test Generation.</p>
        </div>
      </div>

      <div className="lab-tabs" role="tablist" aria-label="AI Review Lab tools">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'review'}
          className={tab === 'review' ? 'lab-tab active' : 'lab-tab'}
          onClick={() => setTab('review')}
        >
          Live Diff Review
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'security'}
          className={tab === 'security' ? 'lab-tab active' : 'lab-tab'}
          onClick={() => setTab('security')}
        >
          Security Audit
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tests'}
          className={tab === 'tests' ? 'lab-tab active' : 'lab-tab'}
          onClick={() => setTab('tests')}
        >
          Test Generator
        </button>
      </div>

      <section className="card lab-input-card">
        <div className="lab-sample-row">
          <span className="muted small">Load sample:</span>
          {SAMPLES.map((s) => (
            <button key={s.id} type="button" className="prompt-chip" onClick={() => loadSample(s)}>
              {s.label}
            </button>
          ))}
        </div>

        <div className="lab-controls">
          {tab === 'review' && (
            <>
              <label className="lab-field">
                Snippet title (optional)
                <input
                  type="text"
                  placeholder="e.g. Login endpoint update"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label className="lab-field">
                Review focus
                <select value={focus} onChange={(e) => setFocus(e.target.value as LabFocus)}>
                  {FOCUS_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="lab-toggle">
                <input type="checkbox" checked={saveToHistory} onChange={(e) => setSaveToHistory(e.target.checked)} />
                <span>Save result to Reviews history</span>
              </label>
            </>
          )}
          {tab === 'tests' && (
            <label className="lab-field">
              Test framework
              <select value={framework} onChange={(e) => setFramework(e.target.value as TestFramework)}>
                {FRAMEWORK_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <textarea
          className="lab-textarea"
          rows={10}
          aria-label="Code or git diff input"
          placeholder="Paste any git diff or code snippet here…"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />

        {error && <p className="error small">{error}</p>}

        <div className="lab-actions">
          <button type="button" className="ask-submit" disabled={busy} onClick={() => void runAction()}>
            {busy
              ? 'Analyzing with Gemini…'
              : tab === 'review'
                ? 'Run Live Diff Review'
                : tab === 'security'
                  ? 'Run Security Audit'
                  : `Generate ${FRAMEWORK_OPTIONS.find((f) => f.value === framework)?.label} Tests`}
          </button>
          <button type="button" onClick={() => setCode('')}>
            Clear
          </button>
        </div>
      </section>

      {tab === 'review' && reviewRes && (
        <section className="card lab-result">
          <div className="card-head">
            <div>
              <h2>Live Diff Review Result</h2>
              <p className="muted">
                {reviewRes.summary}
                {reviewRes.savedReviewId && (
                  <>
                    {' '}
                    · <a href={`#/reviews/${reviewRes.savedReviewId}`}>Saved to Reviews →</a>
                  </>
                )}
              </p>
            </div>
            <div className="status-stack">
              <span className={`badge ${VERDICT_META[reviewRes.verdict].cls}`}>
                {VERDICT_META[reviewRes.verdict].label}
              </span>
              <RiskBadge level={reviewRes.riskLevel} />
              <span className="count-pill">
                {compact(reviewRes.usage.inputTokens + reviewRes.usage.outputTokens)} tokens
              </span>
            </div>
          </div>

          <div className="risk-meter">
            <div className="risk-meter-head">
              <span>Risk score</span>
              <strong>{Math.round(reviewRes.riskScore)} / 100</strong>
            </div>
            <div className="risk-meter-track">
              <div
                className={`risk-meter-fill ${reviewRes.riskLevel}`}
                style={{ width: `${Math.max(4, Math.min(100, reviewRes.riskScore))}%` }}
              />
            </div>
            {reviewRes.riskReason && <span className="muted small">{reviewRes.riskReason}</span>}
          </div>

          {reviewRes.highlights.length > 0 && (
            <div>
              <h3>Key changes</h3>
              <ul className="highlights-list">
                {reviewRes.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="file-group-body" style={{ padding: 0 }}>
            {reviewRes.comments.map((c, i) => (
              <article key={i} className={`comment sev-${c.severity}`}>
                <div className="comment-head">
                  <SeverityBadge severity={c.severity} />
                  <span className="comment-line">
                    {c.path}:{c.line}
                  </span>
                </div>
                <p>{c.body}</p>
                {c.suggestionCode && (
                  <div className="fix-box">
                    <div className="fix-head">
                      <span>Suggested fix</span>
                      <CopyButton text={c.suggestionCode} label="Copy fix" />
                    </div>
                    <pre className="fix-code">
                      <code>{c.suggestionCode}</code>
                    </pre>
                  </div>
                )}
              </article>
            ))}
          </div>
        </section>
      )}

      {tab === 'security' && securityRes && (
        <section className="card lab-result">
          <div className="card-head">
            <div>
              <h2>Security Audit Report</h2>
              <p className="muted">{securityRes.summary}</p>
            </div>
            <div className="status-stack">
              <span className={`badge ${THREAT_META[securityRes.threatLevel].cls}`}>
                {THREAT_META[securityRes.threatLevel].label}
              </span>
              <span className="count-pill">
                {compact(securityRes.usage.inputTokens + securityRes.usage.outputTokens)} tokens
              </span>
            </div>
          </div>

          {securityRes.vulnerabilities.length === 0 ? (
            <p className="muted">No OWASP/CWE vulnerabilities detected in this snippet.</p>
          ) : (
            <div className="vuln-list">
              {securityRes.vulnerabilities.map((v, i) => (
                <article key={i} className={`comment sev-${v.severity}`}>
                  <div className="comment-head">
                    <span className="badge critical">{v.cwe}</span>
                    <SeverityBadge severity={v.severity} />
                    <strong>{v.title}</strong>
                    <span className="comment-line">{v.location}</span>
                  </div>
                  <p>
                    <strong>Exploit scenario:</strong> {v.exploitScenario}
                  </p>
                  <p>
                    <strong>Remediation:</strong> {v.remediation}
                  </p>
                  {v.patchedCode && (
                    <div className="fix-box">
                      <div className="fix-head">
                        <span>Patched code</span>
                        <CopyButton text={v.patchedCode} label="Copy patch" />
                      </div>
                      <pre className="fix-code">
                        <code>{v.patchedCode}</code>
                      </pre>
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'tests' && testRes && (
        <section className="card lab-result">
          <div className="card-head">
            <div>
              <h2>Generated {testRes.framework} Tests</h2>
              <p className="muted">Edge cases, failure paths, and security/regression coverage.</p>
            </div>
            <span className="count-pill">{compact(testRes.usage.inputTokens + testRes.usage.outputTokens)} tokens</span>
          </div>

          <div className="fix-box">
            <div className="fix-head">
              <span>{testRes.framework} test suite</span>
              <CopyButton text={testRes.testCode} label="Copy tests" />
            </div>
            <pre className="fix-code">
              <code>{testRes.testCode}</code>
            </pre>
          </div>

          {testRes.scenarios.length > 0 && (
            <div>
              <h3>Scenario coverage ({testRes.scenarios.length})</h3>
              <ul className="scenario-list">
                {testRes.scenarios.map((s, i) => (
                  <li key={i}>
                    <span className="badge info">{s.kind}</span>
                    <div>
                      <strong>{s.name}</strong>
                      <div className="muted small">{s.description}</div>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </>
  )
}
