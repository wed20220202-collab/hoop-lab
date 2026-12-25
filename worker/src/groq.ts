import { z } from 'zod'
import type { prepareCoach } from './coaching'
import type { Feedback } from '../../src/coachSchema'
import type { Env } from './index'

type Plan = ReturnType<typeof prepareCoach>
type Failure = {
  code: string
  status: number
  retryable: boolean
  wait?: number // Internal retry delay in milliseconds.
  retryAfter?: number // Validated seconds for the client on a provider 429.
}
type Result = { feedback: Feedback } | Failure
export type Diagnostics = { attempts: number; retry?: string }

function failure(code: string, status = 502, retryable = false): Failure {
  return { code, status, retryable }
}

function outputOptions(model: string, shape: z.ZodObject) {
  if (model !== 'openai/gpt-oss-20b' && model !== 'openai/gpt-oss-120b')
    return { response_format: { type: 'json_object' } }
  const schema = z.toJSONSchema(shape)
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

// A long Japanese explanation copied with even one punctuation change is
// outside its enum. On a format failure ask for two closed choices only.
// Neither the rejected generation nor any measurements are forwarded.
function choiceRetry(plan: Plan, model: string) {
  const choices = (items: string[]) =>
    Object.fromEntries(items.map((item, i) => [String.fromCharCode(65 + i), item]))
  const topics = choices(plan.context.topics)
  const menus = choices(plan.context.menus)
  const schema = z.strictObject({
    focus: z.enum(Object.keys(topics)),
    practice: z.enum(Object.keys(menus)),
  })
  const body = JSON.stringify({
    model,
    max_completion_tokens: 1200,
    ...outputOptions(model, schema),
    messages: [
      {
        role: 'system',
        content:
          'バスケットボールの指導者として、判定済みの所見に合う解説をtopicsから、練習をmenusから一つずつ選んでください。changesがあれば前回差を説明する候補を優先します。JSONのfocusには解説の英字キー、practiceには練習の英字キーだけを入れてください。',
      },
      { role: 'user', content: JSON.stringify({ ...plan.context, topics, menus }) },
    ],
  })
  function expand(answer: unknown) {
    const result = schema.safeParse(answer)
    if (!result.success) return
    return {
      focus: topics[result.data.focus],
      practice: menus[result.data.practice],
      watch: '',
      purpose: '',
      cue: '',
    }
  }
  return { body, expand }
}

// Groq can also return 400 *after* generation, when the model's output
// fails JSON validation. A generic bad request is not sufficient to retry.
// Inspect only a bounded error envelope, never log or reuse failed text.
async function generationFailure(res: Response): Promise<boolean> {
  const reader = res.body?.getReader()
  if (!reader) return false
  const buf = new Uint8Array(16 * 1024)
  let used = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      if (used + value.length > buf.length) return false
      buf.set(value, used)
      used += value.length
    }
    const error = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, used)),
    )?.error
    if (!error || (error.type && error.type !== 'invalid_request_error')) return false
    return (
      error.code === 'json_validate_failed' ||
      error.code === 'json_schema_validation_failed' ||
      error.code === 'failed_generation' ||
      (error.code == null &&
        typeof error.failed_generation === 'string' &&
        error.failed_generation.length > 0)
    )
  } catch {
    return false
  } finally {
    void reader.cancel().catch(() => {})
  }
}

// Date.parse alone accepts fractions, ISO dates and invalid calendar days.
// Normalize the two legacy HTTP-date forms and require an exact UTC round trip.
function retryAfterSeconds(value: string) {
  if (/^\d+$/.test(value)) {
    const seconds = Number(value)
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : undefined
  }
  const now = Date.now()
  const rfc850 =
    /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d\d)-(\w{3})-(\d\d) (\d\d:\d\d:\d\d) GMT$/.exec(
      value,
    )
  const asctime = /^(\w{3}) (\w{3}) ( [1-9]|[1-3]\d) (\d\d:\d\d:\d\d) (\d{4})$/.exec(value)
  let canonical = value
  if (rfc850) {
    const [, weekday, day, month, yy, time] = rfc850
    // A two-digit year more than 50 years ahead denotes a date in the past.
    const horizon = new Date(now)
    horizon.setUTCFullYear(horizon.getUTCFullYear() + 50)
    const last = horizon.getUTCFullYear()
    const year = last - ((last - Number(yy)) % 100)
    canonical = `${weekday.slice(0, 3)}, ${day} ${month} ${year} ${time} GMT`
    if (Date.parse(canonical) > horizon.getTime()) return
  } else if (asctime) {
    const [, weekday, month, day, time, year] = asctime
    canonical = `${weekday}, ${day.replace(' ', '0')} ${month} ${year} ${time} GMT`
  }
  if (canonical.length !== 29) return
  const date = new Date(canonical)
  if (date.toUTCString() !== canonical || date.getTime() <= now) return
  return Math.ceil((date.getTime() - now) / 1000)
}

// No third-party text, HTTP bodies, exception messages or input values are
// passed through to diagnostics. Respect explicit delays within our deadline.
async function serviceError(res: Response): Promise<Failure> {
  const status = res.status
  const retryable =
    status === 400 ? await generationFailure(res) : [408, 500, 502, 503, 504].includes(status)
  const error = failure('provider_' + status, status === 429 ? 429 : 502, retryable)
  const after = res.headers.get('Retry-After')
  if (after && status === 429) error.retryAfter = retryAfterSeconds(after)
  if (after && retryable) {
    const ms = /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after) - Date.now()
    if (!Number.isNaN(ms)) error.wait = ms
  }
  if (status !== 400) void res.body?.cancel().catch(() => {})
  return error
}

const envelope = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({ content: z.string().nullish(), refusal: z.string().nullish() }),
      }),
    )
    .min(1),
})

async function attempt(
  plan: Plan,
  key: string,
  body: string,
  signal: AbortSignal,
  retry?: ReturnType<typeof choiceRetry>,
): Promise<Result> {
  let res: Response
  try {
    res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      // Workers supports manual redirects. Treat 3xx as a non-retryable error.
      redirect: 'manual',
      signal,
      body,
    })
  } catch {
    return failure('network', 502, true)
  }
  if (!res.ok) return serviceError(res)

  let raw: unknown
  try {
    raw = await res.json()
  } catch {
    return failure('invalid_envelope', 502, true)
  }
  const parsed = envelope.safeParse(raw)
  if (!parsed.success) return failure('invalid_envelope', 502, true)
  const { message, finish_reason } = parsed.data.choices[0]
  if (message.refusal || finish_reason === 'content_filter') return failure('refusal')
  if (finish_reason === 'length') return failure('truncated', 502, true)
  if (!message.content?.trim()) return failure('empty_output', 502, true)
  let answer: unknown
  try {
    answer = JSON.parse(message.content)
  } catch {
    return failure('invalid_json', 502, true)
  }
  const checked = plan.schema.safeParse(retry ? retry.expand(answer) : answer)
  if (!checked.success) return failure('invalid_choice', 502, true)
  return { feedback: plan.assemble(checked.data) }
}

const budget = 16_000

export async function getAdvice(
  env: Env,
  model: string,
  plan: Plan,
  diag: Diagnostics,
  client: AbortSignal,
): Promise<Result> {
  const request = {
    model,
    max_completion_tokens: 1200,
    ...outputOptions(model, plan.schema),
    messages: [
      { role: 'system', content: plan.prompt },
      { role: 'user', content: JSON.stringify(plan.context) },
    ],
  }
  const body = JSON.stringify(request)
  let retry: ReturnType<typeof choiceRetry> | undefined
  const deadline = Date.now() + budget
  const controller = new AbortController()
  const abort = () => controller.abort()
  const timer = setTimeout(abort, budget)
  client.addEventListener('abort', abort, { once: true })
  const expired = () => client.aborted || controller.signal.aborted || Date.now() >= deadline
  try {
    while (true) {
      if (expired()) return failure('deadline', 504)
      try {
        if (!(await env.TOTAL_LIMITER.limit({ key: 'coach' })).success) return failure('quota', 429)
      } catch {
        return failure('rate_check', 503)
      }
      if (expired()) return failure('deadline', 504)
      diag.attempts++
      const result = await attempt(plan, env.GROQ_API_KEY, retry?.body ?? body, controller.signal, retry)
      if (expired()) return failure('deadline', 504)
      if ('feedback' in result || !result.retryable || diag.attempts >= 2) return result

      // Reserve enough time to finish the second call within the original budget.
      const delay = Math.max(result.wait ?? 0, 250 + Math.floor(Math.random() * 200))
      if (Date.now() + delay + 3000 >= deadline) return result
      diag.retry = result.code
      if (
        ['provider_400', 'invalid_choice', 'invalid_json', 'truncated', 'empty_output'].includes(
          result.code,
        )
      )
        retry = choiceRetry(plan, model)
      await new Promise<void>((resolve) => setTimeout(resolve, delay))
    }
  } finally {
    clearTimeout(timer)
    client.removeEventListener('abort', abort)
  }
}
