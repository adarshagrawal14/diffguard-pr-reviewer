import { FormEvent, useState } from 'react'
import { api, UnauthorizedError, type ChatMessage } from '../api'
import { compact, plainMarkdown } from '../format'
import { useApi } from '../useApi'

const WORKSPACE_PROMPTS = [
  'Which repo has the highest risk?',
  'What recurring bugs should I fix first?',
  'Summarize my recent pull requests',
]

function HealthRing({ score }: { score: number }) {
  const radius = 34
  const circumference = 2 * Math.PI * radius
  const offset = circumference - (Math.max(0, Math.min(100, score)) / 100) * circumference
  const tone = score >= 80 ? 'good' : score >= 55 ? 'warning' : 'critical'

  return (
    <div className={`health-ring ${tone}`} aria-label={`AI code health score ${score} out of 100`}>
      <svg width="84" height="84" viewBox="0 0 84 84">
        <circle cx="42" cy="42" r={radius} className="health-track" />
        <circle
          cx="42"
          cy="42"
          r={radius}
          className="health-fill"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="health-value">{score}</span>
    </div>
  )
}

export function AiStudio({ onUnauthorized }: { onUnauthorized: () => void }) {
  const stats = useApi(api.stats, [], onUnauthorized)
  const status = useApi(api.aiStatus, [], onUnauthorized)

  const [brief, setBrief] = useState<string | null>(null)
  const [briefTokens, setBriefTokens] = useState(0)
  const [briefBusy, setBriefBusy] = useState(false)
  const [briefError, setBriefError] = useState<string | null>(null)

  const [selectedRepo, setSelectedRepo] = useState('')
  const [notes, setNotes] = useState<string | null>(null)
  const [notesMeta, setNotesMeta] = useState<{ count: number; tokens: number } | null>(null)
  const [notesBusy, setNotesBusy] = useState(false)
  const [notesError, setNotesError] = useState<string | null>(null)
  const [copiedNotes, setCopiedNotes] = useState(false)

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [question, setQuestion] = useState('')
  const [chatBusy, setChatBusy] = useState(false)
  const [chatError, setChatError] = useState<string | null>(null)
  const [chatTokens, setChatTokens] = useState(0)

  async function generateBrief() {
    setBriefBusy(true)
    setBriefError(null)
    try {
      const res = await api.aiInsights()
      setBrief(res.report)
      setBriefTokens(res.usage.inputTokens + res.usage.outputTokens)
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        onUnauthorized()
        return
      }
      setBriefError(e instanceof Error ? e.message : 'Failed to generate AI brief.')
    } finally {
      setBriefBusy(false)
    }
  }

  async function generateReleaseNotes() {
    setNotesBusy(true)
    setNotesError(null)
    try {
      const res = await api.aiReleaseNotes(selectedRepo || undefined)
      setNotes(res.markdown)
      setNotesMeta({ count: res.reviewCount, tokens: res.usage.inputTokens + res.usage.outputTokens })
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        onUnauthorized()
        return
      }
      setNotesError(e instanceof Error ? e.message : 'Failed to generate release notes.')
    } finally {
      setNotesBusy(false)
    }
  }

  async function copyNotes() {
    if (!notes) return
    try {
      await navigator.clipboard.writeText(notes)
      setCopiedNotes(true)
      setTimeout(() => setCopiedNotes(false), 1800)
    } catch {
      // Clipboard unavailable.
    }
  }

  async function sendChat(text: string) {
    const q = text.trim()
    if (!q || chatBusy) return
    const history = messages.slice(-8)
    setMessages((prev) => [...prev, { role: 'user', content: q }])
    setQuestion('')
    setChatBusy(true)
    setChatError(null)
    try {
      const res = await api.aiChat(q, history)
      setMessages((prev) => [...prev, { role: 'assistant', content: res.answer }])
      setChatTokens((prev) => prev + res.usage.inputTokens + res.usage.outputTokens)
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        onUnauthorized()
        return
      }
      setChatError(e instanceof Error ? e.message : 'AI assistant failed to respond.')
    } finally {
      setChatBusy(false)
    }
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void sendChat(question)
  }

  const healthScore = stats.data?.healthScore ?? 100

  return (
    <>
      <div className="page-head">
        <div>
          <h1>AI Studio</h1>
          <p>Run Gemini-powered workspace briefs, release notes, and cross-repo code review Q&amp;A.</p>
        </div>
        {status.data && (
          <span className="model-chip">
            <span className="status-dot" aria-hidden="true" />
            {status.data.provider} · {status.data.model}
          </span>
        )}
      </div>

      {status.data && (
        <section className="ai-telemetry card">
          <div className="telemetry-item">
            <span className="telemetry-label">Active Engine</span>
            <strong>{status.data.model}</strong>
          </div>
          <div className="telemetry-item">
            <span className="telemetry-label">Max Diff Budget</span>
            <strong>{compact(status.data.maxDiffChars)} chars</strong>
          </div>
          <div className="telemetry-item">
            <span className="telemetry-label">Concurrency</span>
            <strong>{status.data.reviewConcurrency} parallel PRs</strong>
          </div>
          <div className="telemetry-caps">
            {status.data.capabilities.map((cap) => (
              <span key={cap} className="cap-pill">
                {cap}
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="ai-grid">
        <div className="card ai-panel">
          <div className="card-head">
            <div>
              <h2>AI Workspace Brief</h2>
              <p className="muted">Executive digest of risk patterns and prioritized actions across your repos.</p>
            </div>
            <HealthRing score={healthScore} />
          </div>

          <div className="ai-panel-actions">
            <button type="button" className="ask-submit" disabled={briefBusy} onClick={() => void generateBrief()}>
              {briefBusy ? 'Analyzing reviews…' : 'Generate AI Brief'}
            </button>
            {briefTokens > 0 && <span className="count-pill">{compact(briefTokens)} tokens</span>}
          </div>

          {briefError && <p className="error small">{briefError}</p>}
          {brief ? (
            <pre className="ai-output">{plainMarkdown(brief)}</pre>
          ) : (
            <p className="muted small">
              Click <strong>Generate AI Brief</strong> to let Gemini analyze your recent pull request reviews and
              surface actionable engineering insights.
            </p>
          )}
        </div>

        <div className="card ai-panel">
          <div className="card-head">
            <div>
              <h2>AI Release Notes</h2>
              <p className="muted">Draft clean, copy-ready Markdown changelogs from completed PR reviews.</p>
            </div>
          </div>

          <div className="release-controls">
            <label>
              Repository scope
              <select value={selectedRepo} onChange={(e) => setSelectedRepo(e.target.value)}>
                <option value="">All repositories</option>
                {stats.data?.byRepo.map((r) => (
                  <option key={r.repo} value={r.repo}>
                    {r.repo}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="ask-submit"
              disabled={notesBusy}
              onClick={() => void generateReleaseNotes()}
            >
              {notesBusy ? 'Drafting…' : 'Generate Release Notes'}
            </button>
          </div>

          {notesError && <p className="error small">{notesError}</p>}
          {notes ? (
            <div className="fix-box">
              <div className="fix-head">
                <span>
                  Draft from {notesMeta?.count ?? 0} PRs
                  {notesMeta?.tokens ? ` · ${compact(notesMeta.tokens)} tokens` : ''}
                </span>
                <button type="button" className="fix-copy" onClick={() => void copyNotes()}>
                  {copiedNotes ? 'Copied' : 'Copy Markdown'}
                </button>
              </div>
              <pre className="ai-output in-box">{notes}</pre>
            </div>
          ) : (
            <p className="muted small">
              Choose a repository (or all repositories) and generate polished release notes grouped by highlights and
              reliability fixes.
            </p>
          )}
        </div>
      </section>

      <section className="card ask-card">
        <div className="card-head" style={{ marginBottom: 8 }}>
          <div>
            <h2>AI Workspace Assistant</h2>
            <p className="muted">Ask Gemini anything across all of your reviewed repositories and findings.</p>
          </div>
          {chatTokens > 0 && <span className="count-pill">{compact(chatTokens)} tokens</span>}
        </div>

        <div className="quick-prompts">
          {WORKSPACE_PROMPTS.map((p) => (
            <button key={p} type="button" className="prompt-chip" disabled={chatBusy} onClick={() => void sendChat(p)}>
              {p}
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

        {chatError && <p className="error small">{chatError}</p>}

        <form className="ask-form" onSubmit={onSubmit}>
          <input
            type="text"
            placeholder="Ask about trends, high-risk PRs, or recurring issues…"
            aria-label="Ask workspace AI question"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            disabled={chatBusy}
          />
          <button type="submit" className="ask-submit" disabled={chatBusy || !question.trim()}>
            {chatBusy ? 'Thinking…' : 'Ask'}
          </button>
        </form>
      </section>
    </>
  )
}
