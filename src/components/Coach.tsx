import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Calculator, MessagesSquare, ShieldCheck } from 'lucide-react'
import { allowedMetrics, feedbackSchema, inputSchema, type Feedback } from '../coachSchema'
import { coachFacts, coachKey, metricDelta, signed } from '../coachFacts'
import { db, fmtDate, storageError, type Analysis } from '../database'
import { metricInfo, modes } from '../features/pose/math'
import './coach.css'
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
      differences[key] = metricDelta(a.metrics[key], prev.metrics[key])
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
function CalculatedResults({
  facts,
  previous,
}: {
  facts: ReturnType<typeof coachFacts>
  previous?: Analysis | null
}) {
  const comparable = facts.rows.filter((r) => r.previous != null && r.delta != null)
  return (
    <section className="card stack coach-facts">
      <div className="row justify-between">
        <h2 className="headline">
          <Calculator />
          今回の計測結果
        </h2>
        <span className="coach-source">端末で計算</span>
      </div>
      <p>{facts.summary}</p>
      {facts.rows.some((r) => r.key === 'trunk' || r.key === 'shoulder') && (
        <small className="muted">
          体幹や肩の値は画面上の傾きの大きさです。どちらに傾いているかは判定しません。
        </small>
      )}
      {previous && comparable.length > 0 && (
        <div className="coach-comparison">
          <h3>前回差（今回 − 前回）</h3>
          <p className="muted">比較した記録　{fmtDate(previous.at)}</p>
          <table aria-label="前回と今回の計測値と差">
            <thead>
              <tr>
                <th scope="col">項目</th>
                <th scope="col">前回</th>
                <th scope="col">今回</th>
                <th scope="col">前回差</th>
              </tr>
            </thead>
            <tbody>
              {comparable.map((r) => (
                <tr key={r.key}>
                  <th scope="row">{r.label}</th>
                  <td>
                    {r.previous}
                    {r.unit}
                  </td>
                  <td>
                    {r.value}
                    {r.unit}
                  </td>
                  <td>
                    {signed(r.delta!)}
                    {r.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">＋は増加、−は減少を表します。良し悪しを示す点数ではありません。</p>
        </div>
      )}
    </section>
  )
}

function ResponseCard({ data: d }: { data: Feedback }) {
  return (
    <div className="stack">
      <h3>AIコーチのコメント · Groq</h3>
      {d.strengths.map((s, i) => (
        <p key={i}>良かった点　{s}</p>
      ))}
      {[...d.improvements]
        .sort((a, b) => a.priority - b.priority)
        .map((x, i) => (
          <div className="coach-point" key={i}>
            <b>
              {i + 1}. {x.bodyPart}
            </b>
            <p className="coach-observation">
              <b>計算結果</b>　{x.observation}
            </p>
            <p>{x.reason}</p>
            <strong>{x.action}</strong>
          </div>
        ))}
      {d.recommendedDrills.length > 0 && <h3>おすすめの練習</h3>}
      {d.recommendedDrills.map((x, i) => (
        <div className="coach-drill" key={i}>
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
  const input = packageStats(a, previous ?? undefined)
  const checked = inputSchema.safeParse(input)
  const key = coachKey(input)
  return (
    <>
      {checked.success && <CalculatedResults facts={coachFacts(checked.data)} previous={previous} />}
      <ExternalCoach key={key} cacheKey={key} analysis={a} input={input} valid={checked.success} />
    </>
  )
}

function ExternalCoach({
  analysis: a,
  input,
  cacheKey: key,
  valid,
}: {
  analysis: Analysis
  input: ReturnType<typeof packageStats>
  cacheKey: string
  valid: boolean
}) {
  const enabled = useLiveQuery(async () => (await db.settings.get('app'))?.ai ?? false)
  const cached = useLiveQuery(
    async () => (await db.aiFeedback.where('key').equals(key).first()) ?? null,
    [key],
  )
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
  return (
    <section className="card stack">
      <h2 className="headline">
        <MessagesSquare />
        外部AIコーチ
      </h2>
      {cached === undefined || enabled === undefined ? (
        <p className="muted" role="status">
          保存済みの回答を確認しています…
        </p>
      ) : cached?.key === key && valid ? (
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
          <p className="coach-privacy muted">
            <ShieldCheck size={18} />
            <span>
              Cloudflareで数値をもとに判定し、Groqが結果を解説して練習を提案します。画像・動画・名前は送りません。
            </span>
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
                  {k in input.differences
                    ? '（前回差 ' + signed(input.differences[k]) + m.unit + '）'
                    : ''}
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
