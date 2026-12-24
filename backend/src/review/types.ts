export type Severity = 'critical' | 'warning' | 'suggestion'
export type RiskLevel = 'low' | 'medium' | 'high'

/** Higher number = more important. */
export const SEVERITY_RANK: Record<Severity, number> = {
  suggestion: 1,
  warning: 2,
  critical: 3,
}

export const RISK_RANK: Record<RiskLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
}

export interface DiffLine {
  type: 'add' | 'del' | 'ctx'
  /** Line number in the new file. Undefined for deleted lines. */
  newLine?: number
  text: string
}

export interface Hunk {
  header: string
  lines: DiffLine[]
}

export interface FileDiff {
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed'
  hunks: Hunk[]
  binary: boolean
}

export interface RawComment {
  path: string
  line: number
  severity: Severity
  body: string
  /** Optional replacement snippet for that line, posted as a GitHub suggestion block. */
  suggestionCode?: string
}

export interface ReviewComment extends RawComment {
  fingerprint: string
}

export interface LlmUsage {
  inputTokens: number
  outputTokens: number
}

export interface LlmReviewInput {
  system: string
  user: string
}

export interface LlmReviewOutput {
  comments: unknown[]
  riskLevel?: RiskLevel
  riskReason?: string
  highlights?: string[]
  usage: LlmUsage
}

export interface LlmChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface LlmChatInput {
  system: string
  messages: LlmChatMessage[]
}

export interface LlmChatOutput {
  answer: string
  usage: LlmUsage
}

export interface LlmJsonInput {
  system: string
  user: string
  responseSchema: Record<string, unknown>
  maxOutputTokens?: number
}

export interface LlmJsonOutput {
  data: unknown
  usage: LlmUsage
}

/** Anything that can review one chunk of a diff. Faked in tests. */
export interface LlmReviewer {
  readonly model: string
  review(input: LlmReviewInput): Promise<LlmReviewOutput>
  /** Optional interactive Q&A capability for the dashboard's "Ask AI" panel. */
  ask?(input: LlmChatInput): Promise<LlmChatOutput>
  /** Optional structured JSON generation for AI Review Lab, Autofix, and Deep Explain. */
  generateJson?(input: LlmJsonInput): Promise<LlmJsonOutput>
}
