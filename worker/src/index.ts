import { feedbackSchema, inputSchema, type Feedback } from '../../src/coachSchema'
import { z } from 'zod'
// Groq strict outputs supports a subset of JSON Schema. Keep all field constraints
// in Zod, and send the object shape without versioned schema URLs or size hints.
const schema = z.toJSONSchema(feedbackSchema, {
  override: ({ jsonSchema }) => {
    for (const field of ['minLength', 'maxLength', 'minimum', 'maximum', 'maxItems']) {
      delete jsonSchema[field]
    }
  },
})
delete schema.$schema
function outputOptions(model: string) {
  if (model === 'openai/gpt-oss-20b' || model === 'openai/gpt-oss-120b') {
    return {
      reasoning_effort: 'low',
      include_reasoning: false,
      response_format: {
        type: 'json_schema',
        json_schema: { name: 'hoop_lab_coach', strict: true, schema },
      },
    }
  }
  return { response_format: { type: 'json_object' } }
}
type Limiter = { limit: (x: { key: string }) => Promise<{ success: boolean }> }
export type Env = {
  GROQ_API_KEY: string
  GROQ_MODEL: string
  ALLOWED_ORIGINS: string
  COACH_LIMITER: Limiter
  TOTAL_LIMITER: Limiter
}
const limit = 4096
// Volatile and best effort. No user ID or IP in the cache.
const recent = new Map<string, { until: number; feedback: Feedback }>()
const prompt = `あなたは学生バスケットボール選手を指導する親しみやすいコーチです。
初心者にも理解できる日本語を使い、選手を否定する言葉や威圧的な表現を避けてください。
計測されたデータだけを根拠にし、確認できていない動作は想像で補わず「判断できません」と伝えます。
改善方法は具体的で実践しやすく、無理なトレーニングや過度な反復を勧めないでください。
痛みやけがを診断しません。痛みがあれば中止し大人に相談するよう伝えます。
映像上の2次元角度です。成功・失敗やボールの軌道とリリース時刻は判断できません。理想角度を断定しません。
shot=シュート、free=フリースロー、dribble=ドリブル、defense=守備、jump=ジャンプ。
角度に触れる場合は、以下の基準を守り、数値と単位を添えてください。
・trunk は「体幹の軸と鉛直の差」。0°なら体幹はまっすぐ立っています。
・shoulder は「両肩を結ぶ線と水平の差」。0°なら左右の肩は同じ高さです。
この2つは基準が違うので別々の文で説明します。傾きの方向、重心の位置、動きの安定性をこれらの角度だけで断定しません。
elbowとkneeは利き手側の肘と膝、leftKneeとrightKneeは正面から見た左右の膝です。関節角度は180°に近いほど伸びています。setupは構え、extensionは肘伸展量、spreadはその標準偏差。単位は度。ただしtimingは腕と膝の最大伸展速度の時間差（腕−膝、ms）、holdはフォロー維持推定秒。confidenceは検出信頼度で技術点ではありません。differencesは今回−前回、ある場合のみ変化を説明。
観察・良い点・最大3件の優先順位付きの確認候補・軽い練習・次の目標を簡潔に、推測と測定値を分け、次のJSONのみ返してください。各配列は0〜3件、priorityは1〜3の整数です。
{"summary":"","strengths":[],"improvements":[{"bodyPart":"","observation":"","reason":"","action":"","priority":1}],"recommendedDrills":[{"name":"","description":"","repetitions":"","duration":""}],"nextGoal":"","encouragement":""}`
async function readBounded(r: Request) {
  if (Number(r.headers.get('content-length')) > limit) throw Error('large')
  const reader = r.body?.getReader()
  if (!reader) throw Error('empty')
  const buf = new Uint8Array(limit)
  let used = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (used + value.length > limit) {
      void reader.cancel()
      throw Error('large')
    }
    buf.set(value, used)
    used += value.length
  }
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, used)))
}
export default {
  async fetch(req: Request, env: Env) {
    const url = new URL(req.url)
    const origin = req.headers.get('origin')
    if (url.pathname !== '/api/coach' || url.search) return new Response(null, { status: 404 })
    if (
      !origin ||
      origin === 'null' ||
      !env.ALLOWED_ORIGINS?.split(',')
        .map((x) => x.trim())
        .includes(origin)
    )
      return new Response(null, { status: 403 })
    const headers = {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    const fail = (status: number) => Response.json({ error: 'local_advice' }, { status, headers })
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (req.method !== 'POST') return fail(405)
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return fail(415)
    if (!env.COACH_LIMITER || !env.TOTAL_LIMITER || !env.GROQ_API_KEY) return fail(503)
    try {
      const ip = req.headers.get('cf-connecting-ip') || 'local'
      if (!(await env.COACH_LIMITER.limit({ key: ip })).success) return fail(429)
    } catch {
      return fail(503)
    }
    let raw: unknown
    try {
      raw = await readBounded(req)
    } catch (e) {
      return fail(e instanceof Error && e.message === 'large' ? 413 : 400)
    }
    const input = inputSchema.safeParse(raw)
    if (!input.success || Object.keys(input.data.differences).some((k) => !(k in input.data.metrics)))
      return fail(400)
    const model = env.GROQ_MODEL || 'openai/gpt-oss-20b'
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([model, origin, input.data])),
    )
    const key = Array.from(new Uint8Array(hash)).join('.')
    for (const [k, v] of recent) if (v.until <= Date.now()) recent.delete(k)
    const cached = recent.get(key)
    if (cached) return Response.json(cached.feedback, { headers })
    const abort = new AbortController(),
      timeout = setTimeout(() => abort.abort(), 16000)
    try {
      if (!(await env.TOTAL_LIMITER.limit({ key: 'coach' })).success) return fail(429)
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.GROQ_API_KEY, 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          model,
          max_completion_tokens: 2500,
          ...outputOptions(model),
          messages: [
            { role: 'system', content: prompt },
            { role: 'user', content: JSON.stringify(input.data) },
          ],
        }),
      })
      if (!res.ok) return fail(res.status === 429 ? 429 : 502)
      const output = (await res.json()) as { choices?: { message: { content: string } }[] }
      const result = feedbackSchema.safeParse(JSON.parse(output.choices?.[0].message.content ?? 'null'))
      if (!result.success) return fail(502)
      if (recent.size >= 64) recent.delete(recent.keys().next().value!)
      recent.set(key, { feedback: result.data, until: Date.now() + 300000 })
      return Response.json(result.data, { headers })
    } catch {
      return fail(abort.signal.aborted ? 504 : 502)
    } finally {
      clearTimeout(timeout)
    }
  },
}
