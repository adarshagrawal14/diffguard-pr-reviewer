import { FormEvent, useState } from 'react'
import {
  api,
  UnauthorizedError,
  type AutofixResponse,
  type ChatMessage,
  type DeepExplainResponse,
  type ReviewComment,
} from '../api'
import { RiskBadge, SeverityBadge, StatusBadge } from '../components/Badges'
import { compact, formatDuration, plainMarkdown, timeAgo } from '../format'
import { useApi } from '../useApi'

const QUICK_PROMPTS = ['What should I fix first?', 'Explain the risk level', 'Draft a concise PR reply']

function groupByFile(comments: ReviewComment[]): [string, { comment: ReviewComment; index: number }[]][] {
  const groups = new Map<string, { comment: ReviewComment; index: number }[]>()
  comments.forEach((comment, index) => {
    groups.set(comment.path, [...(groups.get(comment.path) ?? []), { comment, index }])
  })
  return [...groups.entries()]
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts.
    }
  }
  return (
    <button type="button" className="fix-copy" onClick={() => void copy()}>
      {copied ? 'Copied' : label}
    </button>
  )
}

function SuggestedFix({ code }: { code: string }) {
  return (
    <div className="fix-box">
      <div className="fix-head">
        <span>Suggested fix</span>
        <CopyButton text={code} label="Copy fix" />
      </div>
      <pre className="fix-code">
        <code>{code}</code>
      </pre>
    </div>
  )
}

function DeepExplainPanel({
  reviewId,
  commentIndex,
  onUnauthorized,
}: {
  reviewId: string
  commentIndex: number
  onUnauthorized: () => void
}) {
  const [data, setData] = useState<DeepExplainResponse | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function toggle() {
    if (open) {
      setOpen(false)
      return
    }
    setOpen(true)
    if (data) return
    setBusy(true)
    setError(null)
    try {
      setData(await api.explain(reviewId, commentIndex))
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        onUnauthorized()
        return
      }
      setError(e instanceof Error ? e.message : 'Failed to explain finding.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="explain-wrap">
      <button type="button" className="prompt-chip" onClick={() => void toggle()} disabled={busy}>
        {busy ? 'Explaining…' : open ? 'Hide Deep Explain' : 'Deep Explain'}
      </button>
      {open && error && <p className="error small">{error}</p>}
      {open && data && (
        <div className="explain-box">
          <p>
            <strong>Root cause:</strong> {data.rootCause}
          </p>
          <p>
            <strong>Production impact:</strong> {data.impact}
          </p>
          {data.fixSteps.length > 0 && (
            <div>
              <strong className="small">Step-by-step fix:</strong>
              <ol className="explain-steps">
                {data.fixSteps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
            </div>
          )}
          {data.exampleCode && (
            <div className="fix-box">
              <div className="fix-head">
                <span>Example fix</span>
                <CopyButton text={data.exampleCode} label="Copy code" />
              </div>
              <pre className="fix-code">
                <code>{data.exampleCode}</code>
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function AutofixCard({ reviewId, onUnauthorized }: { reviewId: string; onUnauthorized: () => void }) {
  const [data, setData] = useState<AutofixResponse | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function generate() {
    setBusy(true)
    setError(null)
    try {
      setData(await api.autofix(reviewId))
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        onUnauthorized()
        return
      }
      setError(e instanceof Error ? e.message : 'Failed to generate autofix patch.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <div className="card-head" style={{ marginBottom: data ? 12 : 0 }}>
        <div>
          <h2>AI Autofix Patch</h2>
          <p className="muted">Generate a minimal unified git diff patch and verification checklist for this PR.</p>
        </div>
        <button type="button" className="ask-submit" disabled={busy} onClick={() => void generate()}>
          {busy ? 'Generating…' : data ? 'Regenerate Patch' : 'Generate Autofix Patch'}
        </button>
      </div>
      {error && <p className="error small">{error}</p>}
      {data && (
        <>
          <div className="fix-box">
            <div className="fix-head">
              <span>Unified diff patch · {compact(data.usage.inputTokens + data.usage.outputTokens)} tokens</span>
              <CopyButton text={data.patch} label="Copy patch" />
            </div>
            <pre className="fix-code diff-patch">
              {data.patch.split('\n').map((line, i) => (
                <div
                  key={i}
                  className={
                    line.startsWith('+') && !line.startsWith('+++')
                      ? 'patch-add'
                      : line.startsWith('-') && !line.startsWith('---')
                        ? 'patch-del'
                        : line.startsWith('@@')
                          ? 'patch-hunk'
                          : undefined
                  }
                >
                  {line}
                </div>
              ))}
            </pre>
          </div>
          {data.checklist.length > 0 && (
            <div style={{ marginTop: 12 }}>
              <strong className="small">Verification checklist</strong>
              <ul className="highlights-list">
                {data.checklist.map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  )
}

function AskAiPanel({ reviewId, onUnauthorized }: { reviewId: string; onUnauthorized: () => void }) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [tokensUsed, setTokensUsed] = useState(0)

  async function send(questionText: string) {
    const question = questionText.trim()
    if (!question || busy) return
    const history = messages.slice(-8)
    setMessages((prev) => [...prev, { role: 'user', content: question }])
    setInput('')
    setBusy(true)
    setError(null)
    try {
      const res = await api.ask(reviewId, question, history)
      setMessages((prev) => [...prev, { role: 'assistant', content: res.answer }])
      setTokensUsed((prev) => prev + res.usage.inputTokens + res.usage.outputTokens)
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        onUnauthorized()
        return
      }
      setError(e instanceof Error ? e.message : 'Could not reach the AI assistant.')
    } finally {
      setBusy(false)
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void send(input)
  }

  return (
    <div className="card ask-card">
      <div className="card-head" style={{ marginBottom: 10 }}>
        <div>
          <h2>Ask AI about this PR</h2>
          <p className="muted">Follow-up Q&amp;A grounded in this review&apos;s summary and findings.</p>
        </div>
        {tokensUsed > 0 && <span className="count-pill">{compact(tokensUsed)} tokens</span>}
      </div>

      <div className="quick-prompts">
        {QUICK_PROMPTS.map((q) => (
          <button key={q} type="button" className="prompt-chip" disabled={busy} onClick={() => void send(q)}>
            {q}
          </button>
        ))}
      </div>

      {messages.length > 0 && (
        <div className="chat-thread" aria-live="polite">
          {messages.map((m, i) => (
            <div key={i} className={`chat-msg ${m.role}`}>
              <span className="chat-role">{m.role === 'user' ? 'You' : 'Gemini'}</span>
              <p>{m.content}</p>
            </div>
          ))}
        </div>
      )}

      {error && <p className="error small">{error}</p>}

      <form className="ask-form" onSubmit={onSubmit}>
        <input
          type="text"
          placeholder="Ask a question about these findings…"
          aria-label="Ask AI question"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={busy}
        />
        <button type="submit" className="ask-submit" disabled={busy || !input.trim()}>
          {busy ? 'Thinking…' : 'Ask'}
        </button>
      </form>
    </div>
  )
}

export function ReviewDetail({ id, onUnauthorized }: { id: string; onUnauthorized: () => void }) {
  const { data: r, error, loading } = useApi(() => api.review(id), [id], onUnauthorized)

  return (
    <>
      <a href="#/reviews" className="back">
        ← All reviews
      </a>
      {loading && !r && <p className="muted">Loading…</p>}
      {error && <p className="error">Could not load this review: {error}</p>}
      {r && (
        <div className="detail-grid">
          <div className="detail-main">
            <div className="card">
              <div className="card-head" style={{ marginBottom: r.error || r.skipReason || r.riskReason ? 8 : 0 }}>
                <div>
                  <h2>{r.prTitle || `Pull request #${r.prNumber}`}</h2>
                  <p className="muted">
                    <a href={r.prUrl} target="_blank" rel="noreferrer">
                      {r.owner}/{r.repo} #{r.prNumber}
                    </a>{' '}
                    · by {r.author} · commit <code>{r.headSha.slice(0, 7)}</code>
                  </p>
                </div>
                <div className="status-stack">
                  <StatusBadge status={r.status} />
                  {r.riskLevel && <RiskBadge level={r.riskLevel} />}
                </div>
              </div>
              {r.riskReason && <p className="callout neutral">AI risk note: {r.riskReason}</p>}
              {r.error && <p className="callout critical">Failed: {r.error}</p>}
              {r.skipReason && <p className="callout neutral">Skipped: {r.skipReason}</p>}
            </div>

            {r.highlights && r.highlights.length > 0 && (
              <div className="card">
                <h2>Key changes</h2>
                <ul className="highlights-list">
                  {r.highlights.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>
            )}

            {r.summary && (
              <div className="card">
                <h2>Summary posted on the pull request</h2>
                <pre className="summary">{plainMarkdown(r.summary)}</pre>
              </div>
            )}

            <div className="card">
              <h2>Comments ({r.comments.length})</h2>
              {r.comments.length === 0 && <p className="muted">No comments were posted for this commit.</p>}
              {groupByFile(r.comments).map(([path, items]) => (
                <section key={path} className="file-group">
                  <div className="file-group-head">
                    <h3>{path}</h3>
                    <span className="muted small">
                      {items.length} {items.length === 1 ? 'finding' : 'findings'}
                    </span>
                  </div>
                  <div className="file-group-body">
                    {items.map(({ comment: c, index }) => (
                      <article key={`${c.line}-${index}`} className={`comment sev-${c.severity}`}>
                        <div className="comment-head">
                          <SeverityBadge severity={c.severity} />
                          <span className="comment-line">line {c.line}</span>
                        </div>
                        <p>{c.body}</p>
                        {c.suggestionCode && <SuggestedFix code={c.suggestionCode} />}
                        <DeepExplainPanel reviewId={r.id} commentIndex={index} onUnauthorized={onUnauthorized} />
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </div>

            {r.comments.length > 0 && <AutofixCard reviewId={r.id} onUnauthorized={onUnauthorized} />}

            <AskAiPanel reviewId={r.id} onUnauthorized={onUnauthorized} />
          </div>

          <aside className="detail-aside card">
            <h2>Run details</h2>
            <dl className="facts">
              <div>
                <dt>Started</dt>
                <dd>{timeAgo(r.startedAt)}</dd>
              </div>
              <div>
                <dt>Duration</dt>
                <dd>{formatDuration(r.durationMs)}</dd>
              </div>
              <div>
                <dt>Risk</dt>
                <dd>{r.riskLevel ? <RiskBadge level={r.riskLevel} /> : '-'}</dd>
              </div>
              <div>
                <dt>Files reviewed</dt>
                <dd>
                  {r.filesReviewed}
                  {r.filesSkipped > 0 && <span className="muted"> ({r.filesSkipped} skipped)</span>}
                </dd>
              </div>
              <div>
                <dt>Model calls</dt>
                <dd>{r.chunks}</dd>
              </div>
              <div>
                <dt>Tokens</dt>
                <dd>
                  {compact(r.inputTokens)} in · {compact(r.outputTokens)} out
                </dd>
              </div>
              <div>
                <dt>Model</dt>
                <dd>{r.model || '-'}</dd>
              </div>
            </dl>
          </aside>
        </div>
      )}
    </>
  )
}
