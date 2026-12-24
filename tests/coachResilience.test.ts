import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { feedbackSchema, inputSchema } from '../src/coachSchema'
import { prepareCoach } from '../worker/src/coaching'
import worker, { type Env } from '../worker/src/index'

// Synthetic public-test readings. Only the Worker runs here. All upstream calls are mocked.
const input = inputSchema.parse({
  mode: 'dribble',
  hand: 'left',
  metrics: { elbow: 103, leftKnee: 142, rightKnee: 152, trunk: 11, shoulder: 5 },
  confidence: 0.95,
  differences: { elbow: 5, leftKnee: -4, rightKnee: 8, trunk: -3, shoulder: -1 },
})
const { context } = prepareCoach(input)
const answer = {
  focus: context.topics[0],
  practice: context.menus[0],
  watch: '肘の角度',
  purpose: '腕の開きの変化',
  cue: '肘に注目してみよう。',
}
const reply = (content: string) =>
  Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] })
const error = (status: number) => new Response('private-upstream-body', { status })

// Origin is part of the cache key. Each case starts cold even with the same readings.
let sequence = 0
function setup() {
  const origin = 'https://test-' + ++sequence + '.example'
  const upstream = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', upstream)
  const total = vi.fn(async () => ({ success: true }))
  const env: Env = {
    ALLOWED_ORIGINS: origin,
    GROQ_MODEL: 'openai/gpt-oss-20b',
    GROQ_API_KEY: 'test-only-key',
    COACH_LIMITER: { limit: async () => ({ success: true }) },
    TOTAL_LIMITER: { limit: total },
  }
  const send = () =>
    worker.fetch(
      new Request('https://worker.example/api/coach', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: origin,
          'CF-Connecting-IP': '192.0.2.20',
        },
        body: JSON.stringify(input),
      }),
      env,
    )
  return { upstream, total, send }
}

// Check diagnostics on both recovered and terminal failures, including thrown errors.
beforeEach(() => {
  const logs: unknown[][] = []
  for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const)
    vi.spyOn(console, name).mockImplementation((...args) => {
      logs.push(args)
    })
  return () => {
    const text = JSON.stringify(logs, (_, value) => (value instanceof Error ? value.message : value))
    expect(text).not.toMatch(
      /private-upstream-body|test-only-key|192\.0\.2\.20|leftKnee|rightKnee|confidence|左肘|膝の投影角/,
    )
    expect(text).not.toContain(answer.focus)
  }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ドリブルのAIコーチの一時障害', () => {
  it.each([
    ['HTTP 502', async () => error(502)],
    ['HTTP 503', async () => error(503)],
    [
      '通信例外',
      async () => {
        throw new TypeError('private-upstream-body')
      },
    ],
    ['壊れたJSON', async () => reply('{"focus":"private-upstream-body')],
    ['必須項目の欠落', async () => reply(JSON.stringify({ focus: answer.focus }))],
  ] as const)('%s の後に1回だけ再試行し、正しい回答だけを保存', async (_, fail) => {
    const { upstream, total, send } = setup()
    upstream.mockImplementationOnce(fail).mockResolvedValueOnce(reply(JSON.stringify(answer)))
    const res = await send()
    expect(res.status).toBe(200)
    expect(res.headers.get('X-Coach-Attempts')).toBe('2')
    expect(res.headers.get('X-Coach-Retry')).toBeTruthy()
    expect(res.headers.has('X-Coach-Error')).toBe(false)
    const feedback = feedbackSchema.parse(await res.json())
    expect(feedback.summary).toContain('左右差10°')
    expect(feedback.summary).toContain('左肘 +5°')
    expect(feedback.recommendedDrills[0].name).toBe(answer.practice)
    const cached = await send()
    expect(cached.headers.get('X-Coach-Cache')).toBe('hit')
    expect(cached.headers.get('X-Coach-Attempts')).toBe('0')
    expect(cached.headers.has('X-Coach-Retry')).toBe(false)
    expect(await cached.json()).toEqual(feedback)
    expect(upstream).toHaveBeenCalledTimes(2)
    expect(total).toHaveBeenCalledTimes(2)
  })

  it.each([400, 401, 429])('HTTP %i は再試行しない', async (status) => {
    const { upstream, total, send } = setup()
    upstream.mockResolvedValueOnce(error(status))
    const res = await send()
    if (status === 429) expect(res.status).toBe(429)
    expect(res.headers.get('X-Coach-Error')).toBe('provider_' + status)
    expect(res.ok).toBe(false)
    expect(await res.json()).toEqual({ error: 'local_advice' })
    expect(upstream).toHaveBeenCalledTimes(1)
    expect(total).toHaveBeenCalledTimes(1)
  })

  it('連続障害は合計2回で打ち切り、上流の応答は端末に返さない', async () => {
    const { upstream, total, send } = setup()
    upstream.mockImplementation(async () => error(502))
    const res = await send()
    expect(res.status).toBe(502)
    expect(res.headers.get('X-Coach-Attempts')).toBe('2')
    expect(res.headers.get('X-Coach-Error')).toBe('provider_502')
    expect(res.headers.get('X-Coach-Request-Id')).toMatch(/^[0-9a-f]{8}$/)
    expect(await res.json()).toEqual({ error: 'local_advice' })
    expect(upstream).toHaveBeenCalledTimes(2)
    expect(total).toHaveBeenCalledTimes(2)
  })

  it('Workerの互換日付に対応したmanualでリダイレクトを追わず、再送しない', async () => {
    const { upstream, send } = setup()
    upstream.mockResolvedValueOnce(Response.redirect('https://other.example/test', 307))
    const r = await send()
    expect(upstream.mock.calls[0][1]?.redirect).toBe('manual')
    expect(upstream).toHaveBeenCalledTimes(1)
    expect(r.headers.get('X-Coach-Error')).toBe('provider_307')
    expect(r.headers.has('Location')).toBe(false)
    expect(await r.json()).toEqual({ error: 'local_advice' })
  })

  it('再試行の前にも全体の利用上限を確認する', async () => {
    const { upstream, total, send } = setup()
    total.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false })
    upstream.mockResolvedValueOnce(error(503))
    expect((await send()).status).toBe(429)
    expect(total).toHaveBeenCalledTimes(2)
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['watch', '   '],
    ['purpose', '長'.repeat(101)],
    ['cue', ''],
    ['cue', '長'.repeat(181)],
  ] as const)(
    '補足文 %s の空欄・長さ違反をその箇所だけ補い、1回で解説と練習を返す',
    async (part, bad) => {
      const { upstream, send } = setup()
      upstream.mockResolvedValueOnce(reply(JSON.stringify({ ...answer, [part]: bad })))
      const res = await send()
      expect(res.status).toBe(200)
      expect(res.headers.get('X-Coach-Attempts')).toBe('1')
      const feedback = feedbackSchema.parse(await res.json())
      const point = feedback.improvements[0]
      expect(point.reason).toContain(answer.focus)
      if (part !== 'watch') expect(point.reason).toContain(answer.watch)
      if (part !== 'purpose') expect(point.reason).toContain(answer.purpose)
      if (part !== 'cue') expect(point.action).toBe(answer.cue)
      expect(point.action.trim()).not.toBe('')
      expect(point.reason + point.action).not.toContain('長長長')
      expect(feedback.recommendedDrills[0].name).toBe(answer.practice)
      expect(upstream).toHaveBeenCalledTimes(1)
    },
  )

  it('待ち時間が制限を超える Retry-After を無視して再送しない', async () => {
    const { upstream, send } = setup()
    upstream.mockResolvedValueOnce(new Response(null, { status: 503, headers: { 'Retry-After': '60' } }))
    const res = await send()
    expect(res.headers.get('X-Coach-Error')).toBe('provider_503')
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it('モデルが回答を拒否したら再送せず、拒否文を返さない', async () => {
    const { upstream, send } = setup()
    upstream.mockResolvedValueOnce(
      Response.json({ choices: [{ message: { refusal: 'private-upstream-body', content: null } }] }),
    )
    const res = await send()
    expect(res.headers.get('X-Coach-Error')).toBe('refusal')
    expect(await res.json()).toEqual({ error: 'local_advice' })
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['invalid_choice', () => reply(JSON.stringify({ ...answer, practice: 'private-upstream-body' }))],
    ['invalid_json', () => reply('private-upstream-body')],
    ['invalid_envelope', () => new Response('not an envelope')],
    [
      'truncated',
      () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }),
    ],
    ['empty_output', () => reply('')],
  ] as const)('回答の不備 %s が続いたら診断コードを返し、失敗は保存しない', async (code, bad) => {
    const { upstream, send } = setup()
    upstream
      .mockResolvedValueOnce(bad())
      .mockResolvedValueOnce(bad())
      .mockResolvedValueOnce(reply(JSON.stringify(answer)))
    const res = await send()
    expect(res.status).toBe(502)
    expect(res.headers.get('X-Coach-Error')).toBe(code)
    expect(res.headers.get('X-Coach-Retry')).toBe(code)
    expect(await res.json()).toEqual({ error: 'local_advice' })
    expect((await send()).status).toBe(200)
    expect(upstream).toHaveBeenCalledTimes(3)
  })
})
