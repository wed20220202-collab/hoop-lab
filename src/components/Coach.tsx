import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { MessagesSquare, ShieldCheck } from 'lucide-react'
import { allowedMetrics, feedbackSchema, inputSchema, type Feedback } from '../coachSchema'
import { db, storageError, type Analysis } from '../database'
import { metricInfo, modes } from '../features/pose/math'
export const endpoint = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '') || ''
export function packageStats(a: Analysis, prev?: Analysis) {
  const metrics: Record<string, number> = {},
    differences: Record<string, number> = {}
  for (const key of allowedMetrics) {
    if (!Number.isFinite(a.metrics[key])) continue
    metrics[key] = a.metrics[key]
    if (
      prev &&
      prev.at < a.at &&
      prev.direction === a.direction &&
      prev.mode === a.mode &&
      prev.hand === a.hand &&
      prev.detail?.kind === a.detail?.kind &&
      Number.isFinite(prev.metrics[key])
    )
      differences[key] = Number((a.metrics[key] - prev.metrics[key]).toFixed(2))
  }
  return { mode: a.mode, hand: a.hand, metrics, confidence: a.confidence, differences }
}
export async function requestAdvice(body: unknown, signal: AbortSignal, url = endpoint) {
  if (!url) throw new Error('API未設定')
  const result = await fetch(url + '/api/coach', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    body: JSON.stringify(inputSchema.parse(body)),
    signal,
  })
  if (!result.ok) throw Error(String(result.status))
  return feedbackSchema.parse(await result.json())
}
function ResponseCard({ data: d }: { data: Feedback }) {
  return (
    <div className="stack">
      <h3>AIコーチのコメント · Groq</h3>
      <p>{d.summary}</p>
      {d.strengths.map((s, i) => (
        <p key={i}>良かった点　{s}</p>
      ))}
      {[...d.improvements]
        .sort((a, b) => a.priority - b.priority)
        .map((x, i) => (
          <div className="card" key={i}>
            <b>
              {i + 1}. {x.bodyPart}
            </b>
            <p>{x.observation}</p>
            <p>{x.reason}</p>
            <strong>{x.action}</strong>
          </div>
        ))}
      {d.recommendedDrills.map((x, i) => (
        <div key={i}>
          <h4>{x.name}</h4>
          <p>{x.description}</p>
          <p>
            {x.repetitions}　{x.duration}
          </p>
        </div>
      ))}
      <p>
        <b>次の目標　</b>
        {d.nextGoal}
      </p>
      <p>{d.encouragement}</p>
      <small className="muted">
        生成AIの回答には誤りが含まれる場合があります。迷ったら指導者と一緒に確認してください。
      </small>
    </div>
  )
}
export function Coach({ analysis: a, previous }: { analysis: Analysis; previous?: Analysis | null }) {
  const input = packageStats(a, previous ?? undefined),
    key = JSON.stringify(input)
  const enabled = useLiveQuery(async () => (await db.settings.get('app'))?.ai ?? false)
  const cached = useLiveQuery(() => db.aiFeedback.where('key').equals(key).first(), [key])
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => {
    setError('')
    setBusy(false)
    return () => ctl.current?.abort()
  }, [key, enabled])
  async function ask() {
    if (busy || !enabled || !endpoint || !navigator.onLine) return
    setBusy(true)
    setError('')
    const controller = new AbortController()
    ctl.current = controller
    const id = setTimeout(() => controller.abort(), 19500)
    try {
      const feedback = await requestAdvice(input, controller.signal)
      if (!controller.signal.aborted)
        await db.aiFeedback.put({ id: a.id, at: Date.now(), feedback, key }).catch(storageError)
    } catch (e) {
      if (ctl.current === controller)
        setError(
          (String(e).includes('429')
            ? '利用上限に達しました。'
            : 'AIに接続できないか、回答を確認できませんでした。') +
            'ローカルアドバイスをご利用ください。',
        )
    } finally {
      clearTimeout(id)
      if (ctl.current === controller) setBusy(false)
    }
  }
  const valid = inputSchema.safeParse(input).success
  return (
    <section className="card stack">
      <h2 className="headline">
        <MessagesSquare />
        外部AIコーチ
      </h2>
      {cached ? (
        <ResponseCard data={cached.feedback} />
      ) : !enabled || !endpoint ? (
        <p className="muted">
          外部AIは{!endpoint ? '未設定' : 'オフ'}です。端末内の分析とアドバイスを利用できます。
          <Link className="underline" to="/settings">
            AI利用設定
          </Link>
        </p>
      ) : !valid ? (
        <p>送信できる関節の計測値が不足しています。</p>
      ) : (
        <>
          <p className="row text-sm muted">
            <ShieldCheck size={18} />
            下の数値だけをCloudflare経由でGroqに送ります。画像・動画・名前は送りません。
          </p>
          <details>
            <summary>送信データを確認</summary>
            <p>
              {modes[a.mode]}　{a.hand === 'right' ? '右' : '左'}利き　信頼度 {a.confidence}
            </p>
            {Object.entries(input.metrics).map(([k, v]) => {
              const m = metricInfo(k, a.hand)
              return (
                <p key={k}>
                  {m.label}　{v}
                  {m.unit}{' '}
                  {k in input.differences ? '（前回差 ' + input.differences[k] + m.unit + '）' : ''}
                </p>
              )
            })}
          </details>
          <button className="btn secondary" disabled={busy} onClick={ask}>
            {busy ? '回答を待っています…' : '数値を送信してアドバイスを受ける'}
          </button>
          {(!navigator.onLine || error) && (
            <p role="status">{error || 'オフラインです。端末内のアドバイスをご利用ください。'}</p>
          )}
        </>
      )}
    </section>
  )
}
