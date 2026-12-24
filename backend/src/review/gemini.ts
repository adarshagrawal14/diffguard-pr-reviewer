import type {
  LlmChatInput,
  LlmChatOutput,
  LlmJsonInput,
  LlmJsonOutput,
  LlmReviewInput,
  LlmReviewOutput,
  LlmReviewer,
  RiskLevel,
} from './types.js'

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

const SUBMIT_REVIEW_TOOL = {
  functionDeclarations: [
    {
      name: 'submit_review',
      description:
        'Submit the review findings, risk assessment, and key change highlights for this part of the diff. Use an empty comments list when there is nothing to report.',
      parameters: {
        type: 'OBJECT',
        properties: {
          riskLevel: {
            type: 'STRING',
            enum: ['low', 'medium', 'high'],
            description: 'Overall risk of the changes in this diff chunk.',
          },
          riskReason: {
            type: 'STRING',
            description: 'One short sentence explaining the risk level.',
          },
          highlights: {
            type: 'ARRAY',
            items: { type: 'STRING' },
            description: 'Up to 4 short bullets summarizing the main changes.',
          },
          comments: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                path: { type: 'STRING', description: 'File path exactly as shown in the diff header.' },
                line: { type: 'INTEGER', description: 'New-file line number shown next to the line.' },
                severity: { type: 'STRING', enum: ['critical', 'warning', 'suggestion'] },
                body: { type: 'STRING', description: 'What is wrong and what to do about it.' },
                suggestionCode: {
                  type: 'STRING',
                  description: 'Optional replacement code snippet (no markdown fences) that fixes the issue.',
                },
              },
              required: ['path', 'line', 'severity', 'body'],
            },
          },
        },
        required: ['comments'],
      },
    },
  ],
}

interface GeminiFunctionArgs {
  comments?: unknown
  riskLevel?: unknown
  riskReason?: unknown
  highlights?: unknown
}

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string
        functionCall?: {
          name?: string
          args?: GeminiFunctionArgs
        }
      }>
    }
  }>
  usageMetadata?: {
    promptTokenCount?: number
    candidatesTokenCount?: number
  }
  error?: {
    message?: string
    status?: string
  }
}

export interface GeminiReviewerOptions {
  /** Custom fetch implementation (used in tests). */
  fetch?: typeof fetch
  /** Retries for transient HTTP 429 and 5xx errors. */
  maxRetries?: number
  /** Base delay between retries in milliseconds. */
  retryDelayMs?: number
}

const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504])
const RISK_LEVELS = new Set<RiskLevel>(['low', 'medium', 'high'])

/** Reviews diff chunks and answers follow-up questions about reviews using Gemini. */
export class GeminiReviewer implements LlmReviewer {
  private readonly fetchImpl: typeof fetch
  private readonly maxRetries: number
  private readonly retryDelayMs: number

  constructor(
    private readonly apiKey: string,
    readonly model: string,
    options: GeminiReviewerOptions = {},
  ) {
    this.fetchImpl = options.fetch ?? fetch
    this.maxRetries = options.maxRetries ?? 3
    this.retryDelayMs = options.retryDelayMs ?? 1000
  }

  private async postGenerateContent(payload: Record<string, unknown>): Promise<GeminiResponse | undefined> {
    const url = `${GEMINI_API_BASE}/${encodeURIComponent(this.model)}:generateContent`
    const body = JSON.stringify(payload)

    let lastError: Error | undefined
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body,
      })

      const text = await response.text()
      let data: GeminiResponse | undefined
      try {
        data = JSON.parse(text) as GeminiResponse
      } catch {
        data = undefined
      }

      if (response.ok) return data

      const detail = data?.error?.message ?? (text.slice(0, 200) || response.statusText)
      lastError = new Error(`Gemini API error (${response.status}): ${detail}`)

      if (!RETRYABLE_STATUSES.has(response.status) || attempt === this.maxRetries) {
        throw lastError
      }
      await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * 2 ** attempt))
    }

    throw lastError ?? new Error('Gemini API request failed')
  }

  async review(input: LlmReviewInput): Promise<LlmReviewOutput> {
    const data = await this.postGenerateContent({
      systemInstruction: { parts: [{ text: input.system }] },
      contents: [{ role: 'user', parts: [{ text: input.user }] }],
      tools: [SUBMIT_REVIEW_TOOL],
      toolConfig: {
        functionCallingConfig: {
          mode: 'ANY',
          allowedFunctionNames: ['submit_review'],
        },
      },
      generationConfig: { maxOutputTokens: 4096 },
    })

    const parts = data?.candidates?.[0]?.content?.parts ?? []
    const callPart = parts.find((part) => part.functionCall?.name === 'submit_review')
    const args = callPart?.functionCall?.args
    const comments = Array.isArray(args?.comments) ? args.comments : []
    const riskLevel =
      typeof args?.riskLevel === 'string' && RISK_LEVELS.has(args.riskLevel as RiskLevel)
        ? (args.riskLevel as RiskLevel)
        : undefined
    const riskReason =
      typeof args?.riskReason === 'string' && args.riskReason.trim() ? args.riskReason.trim().slice(0, 300) : undefined
    const highlights = Array.isArray(args?.highlights)
      ? args.highlights
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .map((item) => item.trim().slice(0, 200))
          .slice(0, 4)
      : undefined

    return {
      comments,
      riskLevel,
      riskReason,
      highlights: highlights && highlights.length > 0 ? highlights : undefined,
      usage: {
        inputTokens: data?.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data?.usageMetadata?.candidatesTokenCount ?? 0,
      },
    }
  }

  async ask(input: LlmChatInput): Promise<LlmChatOutput> {
    const data = await this.postGenerateContent({
      systemInstruction: { parts: [{ text: input.system }] },
      contents: input.messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: { maxOutputTokens: 1024 },
    })

    const parts = data?.candidates?.[0]?.content?.parts ?? []
    const answer = parts
      .map((p) => p.text ?? '')
      .join('')
      .trim()

    return {
      answer: answer || 'I could not generate an answer for that question. Try rephrasing it.',
      usage: {
        inputTokens: data?.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data?.usageMetadata?.candidatesTokenCount ?? 0,
      },
    }
  }

  async generateJson(input: LlmJsonInput): Promise<LlmJsonOutput> {
    const data = await this.postGenerateContent({
      systemInstruction: { parts: [{ text: input.system }] },
      contents: [{ role: 'user', parts: [{ text: input.user }] }],
      generationConfig: {
        maxOutputTokens: input.maxOutputTokens ?? 2048,
        responseMimeType: 'application/json',
        responseSchema: input.responseSchema,
      },
    })

    const parts = data?.candidates?.[0]?.content?.parts ?? []
    const text = parts
      .map((p) => p.text ?? '')
      .join('')
      .trim()

    let parsed: unknown
    try {
      parsed = text ? (JSON.parse(text) as unknown) : {}
    } catch {
      throw new Error('Gemini returned malformed JSON output')
    }

    return {
      data: parsed,
      usage: {
        inputTokens: data?.usageMetadata?.promptTokenCount ?? 0,
        outputTokens: data?.usageMetadata?.candidatesTokenCount ?? 0,
      },
    }
  }
}
