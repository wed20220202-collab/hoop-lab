import { prepareCoach } from './coaching'
import { getAdvice, type Diagnostics } from './groq'
import { coachVersion } from '../../src/coachFacts'
import { inputSchema, type Feedback } from '../../src/coachSchema'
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

    const requestId = crypto.randomUUID().slice(0, 8)
    const diag: Diagnostics = { attempts: 0 }
    const resultHeaders = (cache: 'hit' | 'miss', error?: string) => ({
      ...headers,
      'Access-Control-Expose-Headers':
        'X-Coach-Request-Id, X-Coach-Attempts, X-Coach-Cache, X-Coach-Error, X-Coach-Retry',
      'X-Coach-Request-Id': requestId,
      'X-Coach-Attempts': String(diag.attempts),
      'X-Coach-Cache': cache,
      ...(diag.retry && { 'X-Coach-Retry': diag.retry }),
      ...(error && { 'X-Coach-Error': error }),
    })
    const fail = (status: number, code = 'invalid_input', retryAfter?: number) => {
      if (status >= 500) console.warn('coach', { requestId, status, code, ...diag })
      const headers = new Headers(resultHeaders('miss', code))
      if (status === 429 && retryAfter !== undefined) {
        headers.set('Retry-After', String(retryAfter))
        headers.append('Access-Control-Expose-Headers', 'Retry-After')
      }
      return Response.json({ error: 'local_advice' }, { status, headers })
    }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (req.method !== 'POST') return fail(405)
    if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return fail(415)
    if (!env.COACH_LIMITER || !env.TOTAL_LIMITER || !env.GROQ_API_KEY) return fail(503, 'missing_config')
    try {
      const ip = req.headers.get('cf-connecting-ip') || 'local'
      if (!(await env.COACH_LIMITER.limit({ key: ip })).success) return fail(429, 'quota')
    } catch {
      return fail(503, 'rate_check')
    }
    let raw: unknown
    try {
      raw = await readBounded(req)
    } catch (e) {
      return fail(e instanceof Error && e.message === 'large' ? 413 : 400)
    }
    const input = inputSchema.safeParse(raw)
    if (!input.success) return fail(400)
    const model = env.GROQ_MODEL || 'openai/gpt-oss-20b'
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([coachVersion, model, origin, input.data])),
    )
    const key = Array.from(new Uint8Array(hash)).join('.')
    for (const [k, v] of recent) if (v.until <= Date.now()) recent.delete(k)
    const cached = recent.get(key)
    if (cached) return Response.json(cached.feedback, { headers: resultHeaders('hit') })
    try {
      const result = await getAdvice(env, model, prepareCoach(input.data), diag, req.signal)
      if ('code' in result) return fail(result.status, result.code, result.retryAfter)
      if (diag.retry) console.info('coach', { requestId, status: 200, ...diag })
      if (recent.size >= 64) recent.delete(recent.keys().next().value!)
      recent.set(key, { feedback: result.feedback, until: Date.now() + 300000 })
      return Response.json(result.feedback, { headers: resultHeaders('miss') })
    } catch {
      return fail(500, 'worker_failed')
    }
  },
}
