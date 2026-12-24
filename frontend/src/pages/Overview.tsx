import { api } from '../api'
import { BarList, StatTile } from '../components/Badges'
import { DailyChart } from '../components/DailyChart'
import { compact, formatDuration } from '../format'
import { useApi } from '../useApi'

export function Overview({ onUnauthorized }: { onUnauthorized: () => void }) {
  const { data: stats, error, loading } = useApi(api.stats, [], onUnauthorized)

  if (loading && !stats) return <p className="muted">Loading…</p>
  if (error || !stats) return <p className="error">Could not load statistics: {error}</p>

  const { totals } = stats
  if (totals.reviews === 0) {
    return (
      <div className="card empty">
        <span className="empty-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="m8 7-5 5 5 5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="m16 7 5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
            <path d="m14 4-4 16" strokeLinecap="round" />
          </svg>
        </span>
        <h2>No reviews yet</h2>
        <p className="muted">
          Open a pull request on a repository where the GitHub App is installed. Reviews appear here within a minute.
        </p>
        <div className="empty-steps">
          <span className="empty-step">1. Push a branch</span>
          <span className="empty-step">2. Open a PR</span>
          <span className="empty-step">3. Review findings appear here</span>
        </div>
      </div>
    )
  }

  const tokens = totals.inputTokens + totals.outputTokens
  const score = stats.healthScore ?? 100
  const byRisk = stats.byRisk ?? { high: 0, medium: 0, low: 0 }

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Overview</h1>
          <p>Live pull request review activity, AI risk signals, and token usage for your GitHub account.</p>
        </div>
        <a href="#/ai" className="model-chip model-chip-link">
          Open AI Studio →
        </a>
      </div>

      <section className="bento-top">
        <StatTile label="Reviews" value={compact(totals.reviews)} hint={`${totals.completed} completed`} hero />
        <div className="tiles-grid">
          <StatTile
            label="Comments posted"
            value={compact(totals.commentsPosted)}
            hint={`across ${compact(totals.filesReviewed)} files`}
          />
          <StatTile label="Average review time" value={formatDuration(totals.avgDurationMs)} hint="completed reviews" />
          <StatTile
            label="Model tokens"
            value={compact(tokens)}
            hint={`${compact(totals.inputTokens)} in · ${compact(totals.outputTokens)} out`}
          />
          {totals.failed > 0 ? (
            <StatTile label="Failed reviews" value={String(totals.failed)} hint="see the Reviews tab" alert />
          ) : (
            <StatTile label="AI code health" value={`${score}/100`} hint="risk & severity composite" />
          )}
        </div>
      </section>

      <section className="ai-banner card">
        <div>
          <span className="ai-eyebrow">AI Intelligence · Score {score}/100</span>
          <h2>Turn your review history into action</h2>
          <p className="muted small">
            Generate an executive AI brief, draft Markdown release notes from reviewed PRs, or chat with Gemini across
            every repository.
          </p>
        </div>
        <div className="ai-banner-actions">
          <a href="#/lab" className="prompt-chip ai-banner-secondary">
            AI Review Lab
          </a>
          <a href="#/ai" className="ask-submit ai-banner-btn">
            Launch AI Studio
          </a>
        </div>
      </section>

      <section className="bento-main">
        <DailyChart days={stats.byDay} />
        <div className="side-stack">
          <div className="card">
            <h2>Comments by severity</h2>
            <BarList
              empty="No comments yet."
              rows={[
                { label: '▲ Critical', value: stats.bySeverity.critical, tone: 'critical' },
                { label: '◆ Warning', value: stats.bySeverity.warning, tone: 'warning' },
                { label: '● Suggestion', value: stats.bySeverity.suggestion, tone: 'info' },
              ]}
            />
          </div>
          <div className="card">
            <h2>AI risk distribution</h2>
            <BarList
              empty="No risk scores yet."
              rows={[
                { label: 'High risk', value: byRisk.high, tone: 'critical' },
                { label: 'Medium risk', value: byRisk.medium, tone: 'warning' },
                { label: 'Low risk', value: byRisk.low, tone: 'info' },
              ]}
            />
          </div>
          <div className="card">
            <h2>Busiest repositories</h2>
            <BarList
              empty="No repositories yet."
              rows={stats.byRepo.map((r) => ({
                label: r.repo,
                value: r.reviews,
                hint: r.reviews === 1 ? 'review' : 'reviews',
              }))}
            />
          </div>
        </div>
      </section>
    </>
  )
}
