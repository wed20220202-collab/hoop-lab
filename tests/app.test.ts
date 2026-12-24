import 'fake-indexeddb/auto'
import { it, expect, beforeEach, describe, vi, afterEach } from 'vitest'
import {
  award,
  dayKey,
  db,
  guest,
  weekKey,
  shotRate,
  streakOf,
  levelFor,
  dailyCap,
} from '../src/database'
import { makeBackup, parseBackup, csv, restore, wipe } from '../src/database/transfer'
import { packageStats, requestAdvice } from '../src/components/Coach'
import worker, { type Env } from '../worker/src/index'
import { prepareCoach } from '../worker/src/coaching'
import { inputSchema } from '../src/coachSchema'
beforeEach(async () => {
  await wipe()
  await db.profiles.put(guest)
})
afterEach(() => vi.unstubAllGlobals())
describe('記録と日付', () => {
  it('成功率の未計測と0%を区別', () => {
    expect(shotRate([])).toBeNull()
    expect(shotRate([{ made: false }])).toBe(0)
    expect(shotRate([{ made: false }, { made: true }, { made: false }])).toBe(33.3)
  })
  it('年末年始、週明け、閏日を現地時間で集計', () => {
    const jan = new Date(2026, 0, 1).getTime()
    expect(dayKey(jan - 1)).toBe('2025-12-31')
    expect(weekKey(jan)).toBe('2025-12-29')
    expect(weekKey(new Date(2026, 0, 5).getTime())).toBe('2026-01-05')
    expect(streakOf(new Set(['2024-02-28', '2024-02-29']), new Date(2024, 2, 1).getTime())).toBe(2)
  })
  it('並行して押しても重複せず日次上限、翌日再開、週3日達成', async () => {
    const t = new Date(2026, 5, 1, 21).getTime()
    await Promise.all(Array.from({ length: 6 }, () => award('training', t)))
    expect(await db.missions.count()).toBe(1)
    for (const x of ['shots', 'game', 'quiz', 'review', 'scan', 'rest', 'compare'] as const)
      await award(x, t)
    const total = async () => (await db.missions.toArray()).reduce((s, x) => s + x.xp, 0)
    expect(await total()).toBe(dailyCap)
    await award('training', t + 86400000)
    expect(levelFor(await total()).level).toBe(2)
    await award('rest', t + 86400000 * 2)
    expect(await db.missions.where('event').equals('weekly').count()).toBe(1)
    expect(await db.achievements.get('weekly')).toBeTruthy()
  })
  it('JSONの復元とCSVの数式対策。動画とAI同意は移行しない', async () => {
    await db.trainingSessions.add({
      id: 'a',
      at: 123456789,
      name: '=1+1',
      category: 'パス',
      seconds: 60,
      completed: false,
      drillIds: ['a'],
    })
    await db.settings.put({ id: 'app', theme: 'light', ai: true })
    await db.formAnalyses.add({
      ...analysis,
      video: new Blob(['not exportable']),
      detail: {
        kind: 'video',
        width: 600,
        height: 480,
        start: 0,
        end: 1,
        frames: [{ t: 0, p: Array(33).fill({ x: 0.5, y: 0.2, visibility: 1 }) }],
        total: 1,
        phases: [],
        focus: 0,
      },
    })
    await award('training')
    const s = await makeBackup()
    expect(s).not.toContain('"video":')
    const from = parseBackup(s)
    await wipe()
    await restore(from)
    expect((await db.settings.get('app'))?.ai).toBe(false)
    expect(await db.trainingSessions.count()).toBe(1)
    expect(await csv()).toContain("'=1+1")
    expect(() => parseBackup('{"data":{}}')).toThrow()
    await expect(
      restore({ ...from, trainingSessions: from.trainingSessions.concat(from.trainingSessions) }),
    ).rejects.toThrow()
    expect(await db.trainingSessions.count()).toBe(1)
  })
})
const analysis = {
  id: 'secret',
  at: 90,
  mode: 'shot',
  hand: 'right',
  direction: 'side',
  confidence: 0.91,
  advice: 'local',
  metrics: { knee: 120, elbow: 90, private: 22 },
} as const
const body = packageStats(analysis)
const env: Env = {
  GROQ_MODEL: 'openai/gpt-oss-20b',
  ALLOWED_ORIGINS: 'https://example.test',
  GROQ_API_KEY: 'test-only',
  COACH_LIMITER: { limit: async () => ({ success: true }) },
  TOTAL_LIMITER: { limit: async () => ({ success: true }) },
}
const run = (data: unknown = body, origin = env.ALLOWED_ORIGINS, bindings = env) =>
  worker.fetch(
    new Request(origin + '/api/coach', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(data),
    }),
    bindings,
  )
describe('コーチの通信', () => {
  it('送信対象を限定し、異なる条件の差を除く', () => {
    expect(body).toEqual({
      mode: 'shot',
      hand: 'right',
      confidence: 0.91,
      metrics: { knee: 120, elbow: 90 },
      differences: {},
    })
    expect(inputSchema.safeParse({ ...body, name: 'secret' }).success).toBe(false)
    expect(packageStats(analysis, { ...analysis, at: 1, direction: 'front' }).differences).toEqual({})
  })
  it('未設定では通信しない', async () => {
    const spy = vi.fn()
    vi.stubGlobal('fetch', spy)
    await expect(requestAdvice(body, new AbortController().signal, '')).rejects.toThrow('API未設定')
    expect(spy).not.toHaveBeenCalled()
    expect((await run(body, env.ALLOWED_ORIGINS, { ...env, GROQ_API_KEY: '' })).status).toBe(503)
  })
  it('Origin、長さ、未知の項目、任意プロンプト、制限超過を拒否', async () => {
    expect((await run(body, 'https://other.test')).status).toBe(403)
    expect((await run('a'.repeat(4097))).status).toBe(413)
    expect((await run({ ...body, prompt: 'secret' })).status).toBe(400)
    expect((await run({ ...body, differences: { nickname: 3 } })).status).toBe(400)
    expect((await run({ ...body, metrics: { knee: 183 } })).status).toBe(400)
    expect(
      (
        await run(body, env.ALLOWED_ORIGINS, {
          ...env,
          COACH_LIMITER: { limit: async () => ({ success: false }) },
        })
      ).status,
    ).toBe(429)
  })
  it.each([429, 500])('Groq %i はローカルに切り替え', async (status) => {
    vi.stubGlobal('fetch', async () => new Response('upstream private', { status }))
    const r = await run()
    expect(r.status).toBe(status === 429 ? 429 : 502)
    expect(await r.text()).toBe('{"error":"local_advice"}')
  })
  it('公開版の送信形式を限定し、JSONでない回答を破棄', async () => {
    const upstream = vi.fn(async (_url: string, _options: RequestInit) =>
      Response.json({ choices: [{ message: { content: 'invalid JSON' } }] }),
    )
    vi.stubGlobal('fetch', upstream)
    const origin = 'https://wed20220202-collab.github.io'
    const config = { ...env, ALLOWED_ORIGINS: origin }
    expect((await run(body, 'http://localhost:5173', config)).status).toBe(403)
    expect((await run(body, origin, config)).status).toBe(502)
    expect(upstream).toHaveBeenCalledTimes(2)
    const [url, options] = upstream.mock.calls[0]
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions')
    const payload = JSON.parse(String(options.body))
    const context = JSON.parse(payload.messages[1].content)
    expect(context.measured).toEqual(['右肘', '右膝'])
    expect(context.mode).toBe('シュートフォーム')
    expect(context).not.toHaveProperty('metrics')
    expect(context).not.toHaveProperty('differences')
    expect(context).not.toHaveProperty('confidence')
    expect(payload.messages[1].content).not.toMatch(/[0-9]/)
    expect(payload.messages).toHaveLength(2)
    expect(payload.response_format.type).toBe('json_schema')
    const format = payload.response_format.json_schema
    expect(format.strict).toBe(true)
    expect(format.schema.additionalProperties).toBe(false)
    expect(format.schema.required).toEqual(Object.keys(format.schema.properties))
    expect(format.schema.properties.focus.enum).toEqual(context.topics)
    expect(format.schema.properties.practice.enum).toEqual(context.menus)
    expect(format.schema.properties).not.toHaveProperty('summary')
    expect(payload.include_reasoning).toBe(false)
    expect(options.body).not.toContain(env.GROQ_API_KEY)
    upstream.mockClear()
    expect((await run(body, origin, { ...config, GROQ_MODEL: 'alternate' })).status).toBe(502)
    const alternate = JSON.parse(String(upstream.mock.calls[0][1].body))
    expect(alternate.response_format.type).toBe('json_object')
    expect(alternate.reasoning_effort).toBeUndefined()
  })
  it('Groqの応答待ちが16秒を超えたら中止し、504を返す', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let start!: () => void
      const started = new Promise<void>((resolve) => {
        start = resolve
      })
      vi.stubGlobal(
        'fetch',
        (_url: string, options: RequestInit) =>
          new Promise((_resolve, reject) => {
            options.signal?.addEventListener('abort', () => reject(new Error('timeout')))
            start()
          }),
      )
      const request = run({ ...body, confidence: 0.86 })
      await started
      await vi.advanceTimersByTimeAsync(16001)
      expect((await request).status).toBe(504)
    } finally {
      vi.useRealTimers()
    }
  })
  it('出力の型を検証して許可Originにだけ回答', async () => {
    const plan = prepareCoach(inputSchema.parse(body))
    const result = {
      focus: plan.context.topics[0],
      practice: plan.context.menus[0],
      watch: '膝と肘の動き',
      purpose: '動き始めの違い',
      cue: '楽に動ける速さで試してみよう。',
    }
    const stub = (o: unknown) =>
      vi.stubGlobal('fetch', async () =>
        Response.json({ choices: [{ message: { content: JSON.stringify(o) } }] }),
      )
    stub({ ...result, extra: 1 })
    expect((await run()).status).toBe(502)
    stub(result)
    const r = await run()
    expect(await r.json()).toEqual(plan.assemble(result))
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe(env.ALLOWED_ORIGINS)
    const repeat = vi.fn()
    vi.stubGlobal('fetch', repeat)
    expect((await run()).status).toBe(200)
    expect(repeat).not.toHaveBeenCalled()
  })
})
