export type Status = 'running' | 'completed' | 'skipped' | 'failed'
export type Severity = 'critical' | 'warning' | 'suggestion'
export type RiskLevel = 'low' | 'medium' | 'high'

export interface ReviewComment {
  path: string
  line: number
  severity: Severity
  body: string
  suggestionCode?: string
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface AskResponse {
  answer: string
  usage: { inputTokens: number; outputTokens: number }
}

export interface ReviewSummary {
  id: string
  owner: string
  repo: string
  prNumber: number
  headSha: string
  prTitle: string
  prUrl: string
  author: string
  status: Status
  skipReason?: string
  error?: string
  filesReviewed: number
  filesSkipped: number
  chunks: number
  droppedChunks: number
  model: string
  inputTokens: number
  outputTokens: number
  riskLevel?: RiskLevel
  riskReason?: string
  highlights?: string[]
  summary?: string
  startedAt: string
  finishedAt?: string
  durationMs?: number
  commentCount: number
}

export interface ReviewDetail extends Omit<ReviewSummary, 'commentCount'> {
  comments: ReviewComment[]
}

export interface Stats {
  totals: {
    reviews: number
    completed: number
    skipped: number
    failed: number
    commentsPosted: number
    filesReviewed: number
    inputTokens: number
    outputTokens: number
    avgDurationMs: number
  }
  bySeverity: Record<Severity, number>
  byRisk: Record<RiskLevel, number>
  healthScore: number
  byDay: { date: string; reviews: number; comments: number }[]
  byRepo: { repo: string; reviews: number; comments: number }[]
}

export interface AiStatus {
  provider: string
  model: string
  enabled: boolean
  maxDiffChars: number
  reviewConcurrency: number
  capabilities: string[]
}

export interface AiInsightsResponse {
  healthScore: number
  report: string
  usage: { inputTokens: number; outputTokens: number }
}

export interface ReleaseNotesResponse {
  markdown: string
  reviewCount: number
  usage: { inputTokens: number; outputTokens: number }
}

export type LabFocus = 'all' | 'security' | 'performance' | 'concurrency' | 'reliability'
export type TestFramework = 'vitest' | 'jest' | 'pytest' | 'go'

export interface LabReviewResponse {
  verdict: 'approve' | 'comment' | 'request_changes'
  riskScore: number
  riskLevel: RiskLevel
  riskReason: string
  highlights: string[]
  summary: string
  comments: ReviewComment[]
  savedReviewId?: string
  usage: { inputTokens: number; outputTokens: number }
}

export interface SecurityVulnerability {
  cwe: string
  title: string
  severity: Severity
  location: string
  exploitScenario: string
  remediation: string
  patchedCode?: string
}

export interface SecurityAuditResponse {
  threatLevel: 'none' | 'low' | 'medium' | 'high' | 'critical'
  summary: string
  vulnerabilities: SecurityVulnerability[]
  usage: { inputTokens: number; outputTokens: number }
}

export interface TestScenario {
  name: string
  kind: 'edge-case' | 'failure-path' | 'security' | 'regression'
  description: string
}

export interface TestGenResponse {
  framework: TestFramework
  testCode: string
  scenarios: TestScenario[]
  usage: { inputTokens: number; outputTokens: number }
}

export interface AutofixResponse {
  patch: string
  checklist: string[]
  usage: { inputTokens: number; outputTokens: number }
}

export interface DeepExplainResponse {
  rootCause: string
  impact: string
  fixSteps: string[]
  exampleCode: string
  usage: { inputTokens: number; outputTokens: number }
}

export interface ReviewPage {
  total: number
  page: number
  limit: number
  items: ReviewSummary[]
}

export interface AuthUser {
  login: string
  name: string
  avatarUrl: string
  profileUrl: string
}

export class UnauthorizedError extends Error {
  constructor() {
    super('Unauthorized')
  }
}

export const GITHUB_LOGIN_URL = '/api/auth/github/login'

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { credentials: 'same-origin' })
  if (res.status === 401) throw new UnauthorizedError()
  if (!res.ok) throw new Error(`Request failed (${res.status})`)
  return (await res.json()) as T
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.status === 401) throw new UnauthorizedError()
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(data.error ?? `Request failed (${res.status})`)
  }
  return (await res.json()) as T
}

export const api = {
  me: () => get<{ user: AuthUser }>('/api/auth/me').then((data) => data.user),
  logout: async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
  },
  stats: () => get<Stats>('/api/stats'),
  aiStatus: () => get<AiStatus>('/api/ai/status'),
  aiInsights: () => post<AiInsightsResponse>('/api/ai/insights', {}),
  aiReleaseNotes: (repo?: string) => post<ReleaseNotesResponse>('/api/ai/release-notes', repo ? { repo } : {}),
  aiChat: (question: string, history: ChatMessage[]) => post<AskResponse>('/api/ai/chat', { question, history }),
  labReview: (input: { title?: string; code: string; focus: LabFocus; saveToHistory: boolean }) =>
    post<LabReviewResponse>('/api/ai/lab/review', input),
  labSecurity: (code: string) => post<SecurityAuditResponse>('/api/ai/lab/security', { code }),
  labTests: (code: string, framework: TestFramework) => post<TestGenResponse>('/api/ai/lab/tests', { code, framework }),
  autofix: (id: string) => post<AutofixResponse>(`/api/reviews/${encodeURIComponent(id)}/autofix`, {}),
  explain: (id: string, commentIndex: number) =>
    post<DeepExplainResponse>(`/api/reviews/${encodeURIComponent(id)}/explain`, { commentIndex }),
  reviews: (params: { page: number; status?: string; repo?: string }) => {
    const q = new URLSearchParams({ page: String(params.page), limit: '15' })
    if (params.status) q.set('status', params.status)
    if (params.repo) q.set('repo', params.repo)
    return get<ReviewPage>(`/api/reviews?${q}`)
  },
  review: (id: string) => get<ReviewDetail>(`/api/reviews/${encodeURIComponent(id)}`),
  ask: (id: string, question: string, history: ChatMessage[]) =>
    post<AskResponse>(`/api/reviews/${encodeURIComponent(id)}/ask`, { question, history }),
}
