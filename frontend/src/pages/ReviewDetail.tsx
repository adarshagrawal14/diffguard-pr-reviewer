import { FormEvent, useState } from 'react'
import { api, UnauthorizedError, type ChatMessage, type ReviewComment } from '../api'
import { RiskBadge, SeverityBadge, StatusBadge } from '../components/Badges'
import { compact, formatDuration, plainMarkdown, timeAgo } from '../format'
import { useApi } from '../useApi'

const QUICK_PROMPTS = ['What should I fix first?', 'Explain the risk level', 'Draft a concise PR reply']

function groupByFile(comments: ReviewComment[]): [string, ReviewComment[]][] {
  const groups = new Map<string, ReviewComment[]>()
  for (const c of comments) groups.set(c.path, [...(groups.get(c.path) ?? []), c])
  return [...groups.entries()]
}

function SuggestedFix({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts.
    }
  }

  return (
    <div className="fix-box">
      <div className="fix-head">
        <span>Suggested fix</span>
        <button type="button" className="fix-copy" onClick={copy}>
          {copied ? 'Copied' : 'Copy fix'}
        </button>
      </div>
      <pre className="fix-code">
        <code>{code}</code>
      </pre>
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
              {groupByFile(r.comments).map(([path, comments]) => (
                <section key={path} className="file-group">
                  <div className="file-group-head">
                    <h3>{path}</h3>
                    <span className="muted small">
                      {comments.length} {comments.length === 1 ? 'finding' : 'findings'}
                    </span>
                  </div>
                  <div className="file-group-body">
                    {comments.map((c, i) => (
                      <article key={`${c.line}-${i}`} className={`comment sev-${c.severity}`}>
                        <div className="comment-head">
                          <SeverityBadge severity={c.severity} />
                          <span className="comment-line">line {c.line}</span>
                        </div>
                        <p>{c.body}</p>
                        {c.suggestionCode && <SuggestedFix code={c.suggestionCode} />}
                      </article>
                    ))}
                  </div>
                </section>
              ))}
            </div>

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
