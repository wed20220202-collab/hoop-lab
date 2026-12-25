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
const compact = { focus: 'A', practice: 'A' }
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
const generationError = (code?: string) =>
  Response.json(
    {
      error: {
        type: 'invalid_request_error',
        code,
        failed_generation: 'private-upstream-body',
        message: 'private-upstream-body',
      },
    },
    { status: 400 },
  )

// Origin is part of the cache key. Each case starts cold even with the same readings.
let sequence = 0
function setup(readings = input) {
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
        body: JSON.stringify(readings),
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

describe('上流429の待ち時間', () => {
  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(1994, 10, 6, 8, 49, 24, 500))
  })

  it.each([
    ['00042', '42'],
    ['Sun, 06 Nov 1994 08:49:37 GMT', '13'],
    ['Sunday, 06-Nov-94 08:49:37 GMT', '13'],
    ['Sun Nov  6 08:49:25 1994', '1'],
  ])('再試行せず、%s を正の秒数だけにして公開する', async (after, seconds) => {
    const { upstream, total, send } = setup()
    upstream.mockResolvedValueOnce(
      new Response('private-upstream-body', {
        status: 429,
        headers: {
          'Retry-After': after,
          'X-RateLimit-Limit-Requests': '123456',
          'X-RateLimit-Reset-Requests': 'private-upstream-body',
        },
      }),
    )
    const r = await send()
    expect(r.status).toBe(429)
    expect(r.headers.get('Retry-After')).toBe(seconds)
    const exposed = r.headers.get('Access-Control-Expose-Headers')?.toLowerCase().split(/,\s*/)
    expect(exposed).toEqual(expect.arrayContaining(['retry-after', 'x-coach-request-id']))
    expect(r.headers.get('X-Coach-Error')).toBe('provider_429')
    expect(r.headers.get('X-Coach-Attempts')).toBe('1')
    expect(r.headers.has('X-Coach-Retry')).toBe(false)
    expect(JSON.stringify([...r.headers])).not.toMatch(/private-upstream-body|x-ratelimit/i)
    expect(await r.json()).toEqual({ error: 'local_advice' })
    expect(upstream).toHaveBeenCalledTimes(1)
    expect(total).toHaveBeenCalledTimes(1)
  })

  it.each([
    '',
    '0',
    '-1',
    '+1',
    '1.5',
    '1e3',
    '9007199254740993',
    '30, 60',
    '1994-11-06T08:49:37Z',
    'Sun, 06 Nov 1994 08:49:24 GMT',
    'Mon, 06 Nov 1994 08:49:37 GMT',
    'Wed, 31 Apr 1996 08:49:37 GMT',
    'Sun, 06 Nov 1994 08:49:37 GMT private-upstream-body',
  ])('無効な値や過去の日時 %s は渡さない', async (after) => {
    const { upstream, send } = setup()
    upstream.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': after } }))
    const r = await send()
    expect(r.status).toBe(429)
    expect(r.headers.has('Retry-After')).toBe(false)
    expect(await r.json()).toEqual({ error: 'local_advice' })
    expect(upstream).toHaveBeenCalledTimes(1)
  })

  it('Workerの上限には待ち時間を追加しない', async () => {
    const { upstream, total, send } = setup()
    total.mockResolvedValueOnce({ success: false })
    const r = await send()
    expect(r.status).toBe(429)
    expect(r.headers.get('X-Coach-Error')).toBe('quota')
    expect(r.headers.has('Retry-After')).toBe(false)
    expect(upstream).not.toHaveBeenCalled()
  })
})

describe('AIコーチの上流400の分類', () => {
  const shot = inputSchema.parse({
    mode: 'shot',
    hand: 'right',
    metrics: { elbow: 90, knee: 88, trunk: 26, extension: 80, timing: 170 },
    confidence: 0.96,
    differences: {},
  })
  const choices = prepareCoach(shot).context
  const valid = { ...answer, focus: choices.topics[0], practice: choices.menus[0] }

  it.each(['json_validate_failed', 'json_schema_validation_failed', 'failed_generation', undefined])(
    'シュートでJSON生成エラー（%s）を識別した場合だけ出力形式を切り替えて再試行する',
    async (code) => {
      const { upstream, total, send } = setup(shot)
      upstream
        .mockResolvedValueOnce(generationError(code))
        .mockResolvedValueOnce(reply(JSON.stringify(compact)))
      const result = await send()
      expect(result.status).toBe(200)
      expect(result.headers.get('X-Coach-Retry')).toBe('provider_400')
      expect(result.headers.get('X-Coach-Attempts')).toBe('2')
      expect(result.headers.has('X-Coach-Error')).toBe(false)
      expect(total).toHaveBeenCalledTimes(2)
      const [first, second] = upstream.mock.calls.map(([, options]) => JSON.parse(String(options?.body)))
      expect(first.response_format.type).toBe('json_schema')
      expect(second.model).toBe(first.model)
      expect(second.response_format.type).toBe('json_schema')
      const shape = second.response_format.json_schema
      expect(shape.strict).toBe(true)
      expect(shape.schema.required).toEqual(['focus', 'practice'])
      expect(shape.schema.additionalProperties).toBe(false)
      const retry = JSON.parse(second.messages[1].content)
      expect(shape.schema.properties.focus.enum).toEqual(Object.keys(retry.topics))
      expect(shape.schema.properties.practice.enum).toEqual(Object.keys(retry.menus))
      expect(retry.topics.A).toBe(valid.focus)
      expect(retry.menus.A).toBe(valid.practice)
      expect(retry.changes).toEqual(choices.changes)
      expect(retry.findings).toEqual(choices.findings)
      expect(JSON.stringify(second)).not.toContain('private-upstream-body')
      const feedback = feedbackSchema.parse(await result.json())
      expect(feedback.summary).toContain('右肘 90°')
      expect(feedback.summary).toContain('170 ms')
      const cached = await send()
      expect(cached.headers.get('X-Coach-Cache')).toBe('hit')
      expect(await cached.json()).toEqual(feedback)
      expect(upstream).toHaveBeenCalledTimes(2)
    },
  )

  it.each([
    ['候補にない英字', () => reply(JSON.stringify({ ...compact, focus: 'Z' })), 'invalid_choice'],
    ['余分な欄', () => reply(JSON.stringify({ ...compact, cue: '不明' })), 'invalid_choice'],
    [
      '出力形式を変えても候補外の回答は拒否',
      () => reply(JSON.stringify({ ...valid, focus: '不明' })),
      'invalid_choice',
    ],
    ['再度の生成失敗は打ち切り', () => generationError('json_validate_failed'), 'provider_400'],
  ] as const)('%s、失敗をキャッシュしない', async (_, again, code) => {
    const { upstream, send } = setup(shot)
    upstream
      .mockResolvedValueOnce(generationError('json_validate_failed'))
      .mockResolvedValueOnce(again())
    const r = await send()
    expect(r.ok).toBe(false)
    expect(r.headers.get('X-Coach-Error')).toBe(code)
    expect(r.headers.get('X-Coach-Retry')).toBe('provider_400')
    expect(await r.json()).toEqual({ error: 'local_advice' })
    expect(upstream).toHaveBeenCalledTimes(2)
    upstream.mockResolvedValueOnce(reply(JSON.stringify(valid)))
    expect((await send()).status).toBe(200)
    expect(upstream).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['入力エラー', () => generationError('invalid_parameter')],
    ['拒否', () => generationError('content_filter')],
    [
      'エラー本文が大き過ぎる',
      () =>
        Response.json(
          { error: { code: 'json_validate_failed', message: 'x'.repeat(16384) } },
          { status: 400 },
        ),
    ],
    ['詳細不明', () => Response.json({ error: { type: 'invalid_request_error' } }, { status: 400 })],
  ] as const)('%sの場合は再試行しない', async (_, bad) => {
    const { upstream, send } = setup(shot)
    upstream.mockResolvedValueOnce(bad())
    const r = await send()
    expect(r.ok).toBe(false)
    expect(r.headers.get('X-Coach-Error')).toBe('provider_400')
    expect(r.headers.has('X-Coach-Retry')).toBe(false)
    expect(await r.json()).toEqual({ error: 'local_advice' })
    expect(upstream).toHaveBeenCalledTimes(1)
  })
})

it('ジャンプで生成エラー後に英字から解説と練習を復元し、前回差を変更しない', async () => {
  const jump = inputSchema.parse({
    mode: 'jump',
    hand: 'right',
    confidence: 0.99,
    metrics: { leftKnee: 139.8, rightKnee: 178.9, trunk: 0.7, shoulder: 1.4 },
    differences: { leftKnee: 15.4, rightKnee: 11.4, trunk: -0.4, shoulder: -2.6 },
  })
  const { upstream, send } = setup(jump)
  upstream
    .mockResolvedValueOnce(generationError('json_validate_failed'))
    .mockResolvedValueOnce(reply(JSON.stringify({ focus: 'B', practice: 'B' })))
  const response = await send()
  expect(response.status).toBe(200)
  const feedback = feedbackSchema.parse(await response.json())
  const { context: options } = prepareCoach(jump)
  expect(feedback.summary).toContain('左膝（投影） +15.4°')
  expect(feedback.summary).toContain('体幹と鉛直の差 -0.4°')
  expect(feedback.improvements[0].reason).toContain(options.topics[1])
  expect(feedback.recommendedDrills[0].name).toBe(options.menus[1])
  expect(upstream).toHaveBeenCalledTimes(2)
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
    const recovery = ['壊れたJSON', '必須項目の欠落'].includes(_) ? compact : answer
    upstream.mockImplementationOnce(fail).mockResolvedValueOnce(reply(JSON.stringify(recovery)))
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
    expect(res.headers.has('Retry-After')).toBe(false)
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
    expect(res.headers.has('Retry-After')).toBe(false)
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
