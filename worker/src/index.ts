import { prepareCoach, prompt } from './coaching'
import { coachVersion } from '../../src/coachFacts'
import { inputSchema, type Feedback } from '../../src/coachSchema'
import { z } from 'zod'
// Groq strict outputs supports a subset of JSON Schema. Keep all field constraints
// in Zod, and send the object shape without versioned schema URLs or size hints.
function outputOptions(model: string, shape: ReturnType<typeof prepareCoach>['schema']) {
  if (model === 'openai/gpt-oss-20b' || model === 'openai/gpt-oss-120b') {
    const schema = z.toJSONSchema(shape, {
      override: ({ jsonSchema }) => {
        delete jsonSchema.minLength
        delete jsonSchema.maxLength
      },
    })
    delete schema.$schema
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
    if (!input.success) return fail(400)
    const model = env.GROQ_MODEL || 'openai/gpt-oss-20b'
    const hash = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(JSON.stringify([coachVersion, model, origin, input.data])),
    )
    const key = Array.from(new Uint8Array(hash)).join('.')
    for (const [k, v] of recent) if (v.until <= Date.now()) recent.delete(k)
    const cached = recent.get(key)
    if (cached) return Response.json(cached.feedback, { headers })
    const abort = new AbortController(),
      timeout = setTimeout(() => abort.abort(), 16000)
    try {
      if (!(await env.TOTAL_LIMITER.limit({ key: 'coach' })).success) return fail(429)
      const plan = prepareCoach(input.data)
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.GROQ_API_KEY, 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          model,
          max_completion_tokens: 1200,
          ...outputOptions(model, plan.schema),
          messages: [
            { role: 'system', content: prompt },
            { role: 'user', content: JSON.stringify(plan.context) },
          ],
        }),
      })
      if (!res.ok) return fail(res.status === 429 ? 429 : 502)
      const output = (await res.json()) as { choices?: { message: { content: string } }[] }
      const result = plan.assemble(JSON.parse(output.choices?.[0].message.content ?? 'null'))
      if (recent.size >= 64) recent.delete(recent.keys().next().value!)
      recent.set(key, { feedback: result, until: Date.now() + 300000 })
      return Response.json(result, { headers })
    } catch {
      return fail(abort.signal.aborted ? 504 : 502)
    } finally {
      clearTimeout(timeout)
    }
  },
}
