import type { LlmReviewInput, LlmReviewOutput, LlmReviewer } from './types.js'

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models'

const SUBMIT_REVIEW_TOOL = {
  functionDeclarations: [
    {
      name: 'submit_review',
      description:
        'Submit the review findings for this part of the diff. Use an empty list when there is nothing to report.',
      parameters: {
        type: 'OBJECT',
        properties: {
          comments: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                path: { type: 'STRING', description: 'File path exactly as shown in the diff header.' },
                line: { type: 'INTEGER', description: 'New-file line number shown next to the line.' },
                severity: { type: 'STRING', enum: ['critical', 'warning', 'suggestion'] },
                body: { type: 'STRING', description: 'What is wrong and what to do about it.' },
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

interface GeminiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        functionCall?: {
          name?: string
          args?: { comments?: unknown }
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

/** Reviews one diff chunk with Gemini, forcing structured output through a function call. */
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

  async review(input: LlmReviewInput): Promise<LlmReviewOutput> {
    const url = `${GEMINI_API_BASE}/${encodeURIComponent(this.model)}:generateContent`
    const body = JSON.stringify({
      systemInstruction: {
        parts: [{ text: input.system }],
      },
      contents: [{ role: 'user', parts: [{ text: input.user }] }],
      tools: [SUBMIT_REVIEW_TOOL],
      toolConfig: {
        functionCallingConfig: {
          mode: 'ANY',
          allowedFunctionNames: ['submit_review'],
        },
      },
      generationConfig: {
        maxOutputTokens: 4096,
      },
    })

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

      if (response.ok) {
        const parts = data?.candidates?.[0]?.content?.parts ?? []
        const callPart = parts.find((part) => part.functionCall?.name === 'submit_review')
        const rawComments = callPart?.functionCall?.args?.comments
        const comments = Array.isArray(rawComments) ? rawComments : []

        return {
          comments,
          usage: {
            inputTokens: data?.usageMetadata?.promptTokenCount ?? 0,
            outputTokens: data?.usageMetadata?.candidatesTokenCount ?? 0,
          },
        }
      }

      const detail = data?.error?.message ?? (text.slice(0, 200) || response.statusText)
      lastError = new Error(`Gemini API error (${response.status}): ${detail}`)

      if (!RETRYABLE_STATUSES.has(response.status) || attempt === this.maxRetries) {
        throw lastError
      }
      await new Promise((resolve) => setTimeout(resolve, this.retryDelayMs * 2 ** attempt))
    }

    throw lastError ?? new Error('Gemini API request failed')
  }
}
