import { describe, expect, it } from 'vitest'
import { riskFromScore } from '../src/review/aiFeatures.js'
import { GeminiReviewer } from '../src/review/gemini.js'

interface Captured {
  url: string
  body: Record<string, any>
  headers: Headers
}

function reviewerReturning(
  responses: Array<{ body: unknown; status?: number }>,
  opts: { maxRetries?: number; retryDelayMs?: number } = {},
) {
  const captured: Captured[] = []
  let callIndex = 0
  const fakeFetch: typeof fetch = async (input, init) => {
    const res = responses[Math.min(callIndex++, responses.length - 1)]!
    captured.push({
      url: String(input),
      body: JSON.parse(String(init?.body)),
      headers: new Headers(init?.headers),
    })
    return new Response(typeof res.body === 'string' ? res.body : JSON.stringify(res.body), {
      status: res.status ?? 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  const reviewer = new GeminiReviewer('test-key', 'gemini-2.5-flash', {
    fetch: fakeFetch,
    maxRetries: opts.maxRetries ?? 0,
    retryDelayMs: opts.retryDelayMs ?? 0,
  })
  return { reviewer, captured }
}

const geminiResponse = (parts: unknown[], usage = { promptTokenCount: 321, candidatesTokenCount: 45 }) => ({
  candidates: [{ content: { role: 'model', parts } }],
  usageMetadata: usage,
})

describe('GeminiReviewer', () => {
  it('forces the submit_review function call and returns its comments with token usage', async () => {
    const comments = [{ path: 'a.ts', line: 3, severity: 'warning', body: 'Check for null.' }]
    const { reviewer, captured } = reviewerReturning([
      { body: geminiResponse([{ functionCall: { name: 'submit_review', args: { comments } } }]) },
    ])

    const out = await reviewer.review({ system: 'SYSTEM', user: 'USER' })

    expect(out).toEqual({ comments, usage: { inputTokens: 321, outputTokens: 45 } })

    const req = captured[0]!
    expect(req.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent')
    expect(req.headers.get('x-goog-api-key')).toBe('test-key')
    expect(req.body).toMatchObject({
      systemInstruction: { parts: [{ text: 'SYSTEM' }] },
      contents: [{ role: 'user', parts: [{ text: 'USER' }] }],
      toolConfig: {
        functionCallingConfig: {
          mode: 'ANY',
          allowedFunctionNames: ['submit_review'],
        },
      },
    })
    const declaration = req.body['tools'][0].functionDeclarations[0]
    expect(declaration.name).toBe('submit_review')
    expect(declaration.parameters.required).toContain('comments')
  })

  it('returns no comments when the model sends an empty list', async () => {
    const { reviewer } = reviewerReturning([
      { body: geminiResponse([{ functionCall: { name: 'submit_review', args: { comments: [] } } }]) },
    ])
    expect((await reviewer.review({ system: 's', user: 'u' })).comments).toEqual([])
  })

  it('treats a response without a usable function call as no findings instead of crashing', async () => {
    const noTool = reviewerReturning([{ body: geminiResponse([{ text: 'Looks fine.' }]) }])
    expect((await noTool.reviewer.review({ system: 's', user: 'u' })).comments).toEqual([])

    const badShape = reviewerReturning([
      { body: geminiResponse([{ functionCall: { name: 'submit_review', args: { comments: 'oops' } } }]) },
    ])
    expect((await badShape.reviewer.review({ system: 's', user: 'u' })).comments).toEqual([])

    const empty = reviewerReturning([{ body: {} }])
    expect(await empty.reviewer.review({ system: 's', user: 'u' })).toEqual({
      comments: [],
      usage: { inputTokens: 0, outputTokens: 0 },
    })
  })

  it('retries transient errors and succeeds on a later attempt', async () => {
    const comments = [{ path: 'a.ts', line: 1, severity: 'suggestion', body: 'Consider renaming.' }]
    const { reviewer, captured } = reviewerReturning(
      [
        { body: { error: { message: 'rate limit' } }, status: 429 },
        { body: geminiResponse([{ functionCall: { name: 'submit_review', args: { comments } } }]) },
      ],
      { maxRetries: 1, retryDelayMs: 0 },
    )

    const out = await reviewer.review({ system: 's', user: 'u' })
    expect(captured).toHaveLength(2)
    expect(out.comments).toEqual(comments)
  })

  it('parses riskLevel, riskReason, highlights, and suggestionCode from submit_review', async () => {
    const comments = [
      {
        path: 'a.ts',
        line: 3,
        severity: 'critical',
        body: 'Guard null user.',
        suggestionCode: 'if (!user) return null',
      },
    ]
    const { reviewer } = reviewerReturning([
      {
        body: geminiResponse([
          {
            functionCall: {
              name: 'submit_review',
              args: {
                riskLevel: 'high',
                riskReason: 'Unchecked null access.',
                highlights: ['Changed session lookup', '  ', 'Removed fallback'],
                comments,
              },
            },
          },
        ]),
      },
    ])

    const out = await reviewer.review({ system: 's', user: 'u' })
    expect(out.riskLevel).toBe('high')
    expect(out.riskReason).toBe('Unchecked null access.')
    expect(out.highlights).toEqual(['Changed session lookup', 'Removed fallback'])
    expect(out.comments).toEqual(comments)
  })

  it('answers follow-up questions via ask() using conversation roles', async () => {
    const { reviewer, captured } = reviewerReturning([
      {
        body: geminiResponse([{ text: 'Fix the null check first.' }], {
          promptTokenCount: 120,
          candidatesTokenCount: 8,
        }),
      },
    ])

    const res = await reviewer.ask({
      system: 'CONTEXT',
      messages: [
        { role: 'user', content: 'Hi' },
        { role: 'assistant', content: 'Hello' },
        { role: 'user', content: 'What first?' },
      ],
    })
    expect(res).toEqual({ answer: 'Fix the null check first.', usage: { inputTokens: 120, outputTokens: 8 } })
    expect(captured[0]!.body['contents']).toEqual([
      { role: 'user', parts: [{ text: 'Hi' }] },
      { role: 'model', parts: [{ text: 'Hello' }] },
      { role: 'user', parts: [{ text: 'What first?' }] },
    ])
  })

  it('generates structured JSON via generateJson() and rejects malformed JSON', async () => {
    const { reviewer, captured } = reviewerReturning([
      {
        body: geminiResponse([{ text: '{"verdict":"approve","riskScore":12}' }], {
          promptTokenCount: 80,
          candidatesTokenCount: 15,
        }),
      },
    ])
    const res = await reviewer.generateJson({
      system: 'JSON_SYS',
      user: 'JSON_USER',
      responseSchema: { type: 'OBJECT', properties: { verdict: { type: 'STRING' } } },
    })
    expect(res).toEqual({
      data: { verdict: 'approve', riskScore: 12 },
      usage: { inputTokens: 80, outputTokens: 15 },
    })
    expect(captured[0]!.body['generationConfig'].responseMimeType).toBe('application/json')

    const broken = reviewerReturning([{ body: geminiResponse([{ text: '{not-json' }]) }])
    await expect(
      broken.reviewer.generateJson({ system: 's', user: 'u', responseSchema: { type: 'OBJECT' } }),
    ).rejects.toThrow(/malformed JSON/)

    expect([riskFromScore(85), riskFromScore(50), riskFromScore(10)]).toEqual(['high', 'medium', 'low'])
  })

  it('surfaces non-retryable and exhausted API errors', async () => {
    const { reviewer, captured } = reviewerReturning(
      [{ body: { error: { message: 'API key not valid' } }, status: 400 }],
      { maxRetries: 2, retryDelayMs: 0 },
    )
    await expect(reviewer.review({ system: 's', user: 'u' })).rejects.toThrow(/400|API key not valid/)
    expect(captured).toHaveLength(1)

    const plainTextError = reviewerReturning([{ body: 'gateway error', status: 502 }])
    await expect(plainTextError.reviewer.review({ system: 's', user: 'u' })).rejects.toThrow(/502|gateway error/)
  })
})
