import { useCallback, useEffect, useState } from 'react'
import { api, GITHUB_LOGIN_URL, UnauthorizedError, type AuthUser } from './api'
import { AiLab } from './pages/AiLab'
import { AiStudio } from './pages/AiStudio'
import { Overview } from './pages/Overview'
import { ReviewDetail } from './pages/ReviewDetail'
import { Reviews } from './pages/Reviews'

type Route =
  { name: 'overview' } | { name: 'reviews' } | { name: 'ai' } | { name: 'lab' } | { name: 'detail'; id: string }

function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '')
  const detail = /^\/reviews\/([^/]+)$/.exec(path)
  if (detail) return { name: 'detail', id: decodeURIComponent(detail[1]!) }
  if (path === '/reviews') return { name: 'reviews' }
  if (path === '/ai') return { name: 'ai' }
  if (path === '/lab') return { name: 'lab' }
  return { name: 'overview' }
}

function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash))
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

type Theme = 'system' | 'light' | 'dark'
const THEME_KEY = 'pr-reviewer.theme'

function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY)
      return saved === 'light' || saved === 'dark' ? saved : 'system'
    } catch {
      return 'system'
    }
  })
  useEffect(() => {
    if (theme === 'system') document.documentElement.removeAttribute('data-theme')
    else document.documentElement.setAttribute('data-theme', theme)
    try {
      localStorage.setItem(THEME_KEY, theme)
    } catch {
      // Not persisted; fine.
    }
  }, [theme])
  const next: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' }
  return [theme, () => setTheme(next[theme])]
}

const AUTH_ERRORS: Record<string, string> = {
  cancelled: 'GitHub sign-in was cancelled. Try again when you are ready.',
  invalid_state: 'Your sign-in session expired. Please try again.',
  oauth_failed: 'Could not connect your GitHub account. Please try again.',
}

function readAuthError(): string | null {
  const code = new URLSearchParams(window.location.search).get('auth_error')
  return code ? (AUTH_ERRORS[code] ?? AUTH_ERRORS['oauth_failed']!) : null
}

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
        <path d="m8 7-5 5 5 5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="m16 7 5 5-5 5" strokeLinecap="round" strokeLinejoin="round" />
        <path d="m14 4-4 16" strokeLinecap="round" />
      </svg>
    </span>
  )
}

function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  )
}

function OverviewIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="9" rx="1.5" />
      <rect x="14" y="3" width="7" height="5" rx="1.5" />
      <rect x="14" y="12" width="7" height="9" rx="1.5" />
      <rect x="3" y="16" width="7" height="5" rx="1.5" />
    </svg>
  )
}

function ReviewsIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <circle cx="6" cy="6" r="2.5" />
      <circle cx="18" cy="18" r="2.5" />
      <path d="M6 8.5V19" strokeLinecap="round" />
      <path d="M13 6h2.5a2.5 2.5 0 0 1 2.5 2.5v7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="m15 3-2.5 3L15 9" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function SparkleIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path
        d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M19 17l.9 2.1L22 20l-2.1.9L19 23l-.9-2.1L16 20l2.1-.9L19 17Z"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function LabIcon() {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <path d="M9 3h6" strokeLinecap="round" />
      <path d="M10 3v6.5L5.2 18a2 2 0 0 0 1.7 3h10.2a2 2 0 0 0 1.7-3L14 9.5V3" strokeLinejoin="round" />
      <path d="M8.5 14h7" strokeLinecap="round" />
    </svg>
  )
}

function Login({ error }: { error: string | null }) {
  return (
    <div className="login-split">
      <section className="login-hero">
        <div className="login-hero-brand">
          <BrandMark />
          <span>AI PR - REVIEWER</span>
        </div>

        <div className="login-hero-copy">
          <h2>Catch real bugs before they hit main.</h2>
          <p>
            Every pull request diff is inspected line by line with Gemini, validated against the real patch, and posted
            directly as focused inline review feedback.
          </p>
        </div>

        <div className="diff-preview" aria-hidden="true">
          <div className="diff-preview-head">
            <span>src/auth/session.ts</span>
            <span>line 42</span>
          </div>
          <div className="diff-line">41 const user = await findUser(req.userId)</div>
          <div className="diff-line add">42+ return user.email.toLowerCase()</div>
          <div className="diff-note">
            <strong>Critical · Gemini review:</strong> <code>user</code> can be <code>null</code> if the account was
            deleted while the token is still active. Guard before reading <code>user.email</code>.
          </div>
        </div>

        <div className="login-hero-foot">Scoped to your GitHub account · Zero write access to your code</div>
      </section>

      <main className="login-panel">
        <div className="login-box">
          <h1>Sign in to your workspace</h1>
          <p className="muted">
            Connect your GitHub account to explore automated review history, token usage, and repository insights.
          </p>
          <a className="github-btn" href={GITHUB_LOGIN_URL}>
            <GitHubIcon />
            <span>Connect with GitHub</span>
          </a>
          {error && <p className="login-error">{error}</p>}
          <div className="login-meta">
            <span>• Only reviews for your repos and authored PRs are shown.</span>
            <span>• Uses read-only identity via GitHub OAuth cookies.</span>
          </div>
        </div>
      </main>
    </div>
  )
}

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [checking, setChecking] = useState(true)
  const [authError, setAuthError] = useState<string | null>(() => readAuthError())
  const route = useRoute()
  const [theme, cycleTheme] = useTheme()

  useEffect(() => {
    let cancelled = false
    api.me().then(
      (me) => {
        if (cancelled) return
        setUser(me)
        setChecking(false)
      },
      (e: unknown) => {
        if (cancelled) return
        if (!(e instanceof UnauthorizedError)) {
          setAuthError('Could not reach the server. Please try again.')
        }
        setUser(null)
        setChecking(false)
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  const onUnauthorized = useCallback(() => {
    setUser(null)
  }, [])

  const logout = useCallback(async () => {
    await api.logout()
    setUser(null)
  }, [])

  if (checking) {
    return (
      <div className="login-loading">
        <p className="muted">Checking session…</p>
      </div>
    )
  }

  if (!user) return <Login error={authError} />

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <a className="brand" href="#/">
            <BrandMark />
            <span>AI PR - REVIEWER</span>
          </a>
          <span className="sidebar-sub">Automated code review</span>
        </div>

        <div>
          <div className="sidebar-section-label">Workspace</div>
          <nav>
            <a href="#/" aria-current={route.name === 'overview' ? 'page' : undefined}>
              <OverviewIcon />
              <span>Overview</span>
            </a>
            <a href="#/reviews" aria-current={route.name === 'reviews' || route.name === 'detail' ? 'page' : undefined}>
              <ReviewsIcon />
              <span>Reviews</span>
            </a>
            <a href="#/ai" aria-current={route.name === 'ai' ? 'page' : undefined}>
              <SparkleIcon />
              <span>AI Studio</span>
            </a>
            <a href="#/lab" aria-current={route.name === 'lab' ? 'page' : undefined}>
              <LabIcon />
              <span>AI Review Lab</span>
            </a>
          </nav>
        </div>

        <div className="sidebar-spacer" />

        <div className="sidebar-footer">
          <a
            className="user-card"
            href={user.profileUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`@${user.login}`}
          >
            {user.avatarUrl && <img src={user.avatarUrl} alt="" width="30" height="30" />}
            <span className="user-card-info">
              <span className="user-card-handle">@{user.login}</span>
              <span className="user-card-status">
                <span className="status-dot" aria-hidden="true" />
                Connected
              </span>
            </span>
          </a>
          <div className="sidebar-actions">
            <button type="button" className="sidebar-btn" onClick={cycleTheme} title="Change theme">
              Theme: {theme}
            </button>
            <button type="button" className="sidebar-btn" onClick={logout}>
              Sign out
            </button>
          </div>
        </div>
      </aside>

      <main className="workspace">
        {route.name === 'overview' && <Overview onUnauthorized={onUnauthorized} />}
        {route.name === 'reviews' && <Reviews onUnauthorized={onUnauthorized} />}
        {route.name === 'ai' && <AiStudio onUnauthorized={onUnauthorized} />}
        {route.name === 'lab' && <AiLab onUnauthorized={onUnauthorized} />}
        {route.name === 'detail' && <ReviewDetail id={route.id} onUnauthorized={onUnauthorized} />}
      </main>
    </div>
  )
}
