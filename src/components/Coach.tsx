import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Calculator, MessagesSquare, ShieldCheck } from 'lucide-react'
import { allowedMetrics, feedbackSchema, inputSchema, type Feedback } from '../coachSchema'
import { coachFacts, coachKey, metricDelta, signed } from '../coachFacts'
import { db, fmtDate, storageError, type Analysis } from '../database'
import { metricInfo, modes, round } from '../features/pose/math'
import {
  compactShotElbow,
  comparableMetric,
  isReleaseMetric,
  isUnresolvedSideShot,
  localChanges,
  referencePoint,
  releaseReview,
  reviewShot,
  sameReference,
} from '../features/pose/comparison'
import { angleLimit, unreliable } from '../features/pose/uncertainty'
import './coach.css'
export const endpoint = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '') || ''
export function packageStats(analysis: Analysis, previous?: Analysis) {
  return reviewedStats(reviewShot(analysis), previous && reviewShot(previous))
}
function reviewedStats(a: Analysis, prev?: Analysis) {
  const metrics: Record<string, number> = {},
    differences: Record<string, number> = {}
  const dipUnresolved = isUnresolvedSideShot(a)
  const ambiguous = releaseReview(a.detail) === 'ambiguous'
  for (const key of allowedMetrics) {
    if (dipUnresolved && !['elbow', 'knee', 'trunk'].includes(key)) continue
    if (ambiguous && isReleaseMetric(key)) continue
    if (!Number.isFinite(a.metrics[key])) continue
    metrics[key] = a.metrics[key]
    if (prev && prev.at < a.at && comparableMetric(a, prev, key) && Number.isFinite(prev.metrics[key]))
      differences[key] = metricDelta(a.metrics[key], prev.metrics[key])
  }
  const uncertain = prev && Object.keys(differences).length > 0 && (unreliable(a) || unreliable(prev))
  return {
    mode: a.mode,
    hand: a.hand,
    metrics,
    confidence: a.confidence,
    differences,
    ...(dipUnresolved && { dipUnresolved: true as const }),
    ...(uncertain && { comparisonUncertain: true as const }),
  }
}
class CoachError extends Error {
  readonly retrySeconds?: number
  constructor(response: Response) {
    const code = response.headers.get('X-Coach-Error') ?? ''
    const id = response.headers.get('X-Coach-Request-Id') ?? ''
    const recognized =
      /^(?:provider_\d{3}|network|invalid_envelope|invalid_json|invalid_choice|empty_output|truncated|refusal|deadline|missing_config|rate_check|quota|worker_failed|invalid_input)$/.test(
        code,
      )
    const reference = [
      String(response.status),
      recognized ? code : '',
      /^[a-f0-9]{8}$/.test(id) ? id : '',
    ]
      .filter(Boolean)
      .join(' / ')
    const reason =
      response.status === 429
        ? '利用上限に達しました。時間をおいてお試しください。'
        : response.status === 504
          ? 'AIの回答が時間内に届きませんでした。'
          : 'AIの回答を取得できませんでした。'
    super(reason + 'ローカルアドバイスを利用できます。（診断コード ' + reference + '）')
    const delay = response.headers.get('Retry-After') ?? ''
    if (response.status === 429 && /^[1-9]\d{0,5}$/.test(delay)) this.retrySeconds = Number(delay)
  }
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
  if (!result.ok) throw new CoachError(result)
  return feedbackSchema.parse(await result.json())
}
function CalculatedResults({
  facts,
  analysis,
  previous,
}: {
  facts: ReturnType<typeof coachFacts>
  analysis: Analysis
  previous?: Analysis | null
}) {
  const deviceOnly = localChanges(analysis, previous)
  const comparable = [...facts.rows.filter((r) => r.previous != null && r.delta != null), ...deviceOnly]
  const timing = facts.rows.find((r) => r.key === 'timing')
  const point = referencePoint(analysis)
  const compact = compactShotElbow(analysis)
  const sideShot = analysis.detail?.sideShot
  const review = releaseReview(analysis.detail)
  const prior = previous && sameReference(analysis, previous) ? previous : undefined
  const priorReview = releaseReview(prior?.detail)
  const releaseLabels = '肘の伸展量とそのばらつき、腕の維持時間、腕と膝の時間差、動作候補の回数'
  return (
    <section className="card stack coach-facts">
      <div className="row justify-between">
        <h2 className="headline">
          <Calculator />
          今回の計測結果
        </h2>
        <span className="coach-source">端末で計算</span>
      </div>
      {analysis.detail?.kind === 'video' && (
        <small className="muted">
          角度の基準時点　{point}（{round(analysis.detail.focus, 2)} 秒）
        </small>
      )}
      {analysis.mode === 'dribble' &&
        analysis.direction === 'front' &&
        !Number.isFinite(analysis.metrics.elbow) && (
          <p className="muted">
            腕が短く映る場合や関節が隠れた場合は、肘の角度と前回差を表示しません。肘を比べたいときはドリブルする手の側から真横で撮影してください。
          </p>
        )}
      {analysis.direction === 'front' && (
        <small className="muted">
          正面の膝角度は画面上での左右の見え方です。膝の曲げ伸ばしの深さは真横から確認してください。
        </small>
      )}
      {sideShot && (
        <p className="muted">
          {sideShot.torsoVerified
            ? '肩と腰は元の映像と左右反転した映像で照合しました。角度は画面上の推定値です。'
            : '肩と腰の位置を反転映像で確認できません。体幹の角度は参考値です。骨格の位置を確認してください。'}
        </p>
      )}
      {compact && (
        <p className="ps-warning">
          「{point}」で肩・肘・手首を見分けにくいため、この時点の肘の角度と伸展量
          {prior && '、その前回差'}は表示しません。
        </p>
      )}
      {!compact && sideShot?.version === 3 && (
        <p className={sideShot.armVerified ? 'muted' : 'ps-warning'}>
          {!sideShot.torsoVerified && '角度は画面上の推定値です。'}「{point}」で
          {sideShot.armVerified
            ? '映像の向きを変えて肩・肘・手首の位置を再確認しました。'
            : '肩・肘・手首の位置を再確認できなかったため、元の推定値を表示しています。映像と骨格を見比べてください。'}
        </p>
      )}
      {!compact && prior && compactShotElbow(prior) && (
        <p className="muted">
          前回は肩・肘・手首を見分けにくいため、「{point}」の肘の角度や伸展量の前回差は表示しません。
        </p>
      )}
      {review === 'ambiguous' ? (
        <p className="ps-warning">
          手首がさらに上がり、肘が再び伸びて見えるため、リリースとフォロースルーの時点を特定できませんでした。
          {!compact && '沈み込みの角度は残し、'}
          {releaseLabels}は表示しません。
        </p>
      ) : priorReview === 'ambiguous' ? (
        <p className="muted">
          前回のリリース時点を特定できなかったため、{releaseLabels}の前回差は表示しません。
        </p>
      ) : prior && review !== priorReview ? (
        <p className="muted">
          リリースの確認方法が異なるため、{releaseLabels}
          の前回差は表示しません。比較するには両方の動画を再解析してください。
        </p>
      ) : null}
      {sideShot && review !== 'ambiguous' && analysis.metrics.extension != null && !timing && (
        <p className="ps-warning">
          腕の位置が不確かなコマがあるため、腕と膝の伸展速度のピーク時間差は表示しません。利き腕が見える側から真横で撮り直してください。
        </p>
      )}
      {timing &&
        prior &&
        review === priorReview &&
        prior.metrics.timing != null &&
        !comparableMetric(analysis, prior, 'timing') && (
          <p className="muted">
            時間差の確認方法が異なるため、この項目の前回差は表示しません。比較するには両方の動画を再解析してください。
          </p>
        )}
      {analysis.confidence < 0.8 && (
        <p className="ps-warning">
          検出が不十分なため数値は参考値です。関節を隠さず、明るい場所で撮り直してください。
        </p>
      )}
      <p>{facts.summary}</p>
      {timing && (
        <small className="muted">
          抽出したコマで腕の伸展速度が最大になる時刻から、膝の時刻を引いた値です。プラスなら膝、マイナスなら腕が先です。0
          ms は同じ区間内です。ボールが離れる時刻は測れません。
        </small>
      )}
      {analysis.mode === 'jump' && Number.isFinite(analysis.metrics.riseTime) && (
        <p>
          沈み込みから腰が最高点に達するまで {analysis.metrics.riseTime}{' '}
          秒です。滞空時間や跳躍高は判定できません。
        </p>
      )}
      {analysis.mode === 'dribble' && Number.isFinite(analysis.metrics.wristHeight) && (
        <p>
          {analysis.hand === 'left' ? '左' : '右'}手首は
          {analysis.metrics.wristHeight === 0
            ? '腰と同じ高さです。'
            : '腰より体幹長の' +
              Math.abs(analysis.metrics.wristHeight) +
              '%だけ' +
              (analysis.metrics.wristHeight > 0 ? '上' : '下') +
              'です。'}
          ボールの高さは判定できません。
        </p>
      )}
      {facts.rows.some((r) => r.key === 'trunk' || r.key === 'shoulder') && (
        <small className="muted">
          体幹や肩の値は画面上の傾きの大きさです。どちらに傾いているかは判定しません。
        </small>
      )}
      {previous && comparable.length > 0 && (
        <div className="coach-comparison">
          <h3>前回差（今回 − 前回）</h3>
          <p className="muted">比較対象の記録　{fmtDate(previous.at)}</p>
          {facts.comparisonNote && (
            <div className="coach-interpretation">
              <strong>{facts.review ? '骨格を再確認' : '角度差の読み方'}</strong>
              <p>{facts.comparisonNote}</p>
              <details>
                <summary>判定を保留する目安</summary>
                <p>
                  前回差の絶対値が、体幹・肩で{angleLimit('trunk')}°、横から見た膝で{angleLimit('knee')}
                  °、 肘・肘の伸展量・正面の膝で{angleLimit('elbow')}
                  °以内なら、フォームが変わったかどうかの判定を保留します。
                  {analysis.metrics.extension != null &&
                    '伸展量の差がこれを超えても、沈み込み時とリリース推定時の肘角の前回差が両方とも目安の範囲内なら判定を保留します。'}
                  これらは見比べるための暫定的な目安で、測定精度を保証する値ではありません。
                </p>
                <p>
                  前回か今回の検出の目安が0.8未満、または
                  {sideShot?.version === 3 ? '体幹や腕' : '肩と腰'}
                  の照合に失敗した場合も、角度差の判定を保留します。時間や移動幅は対象外です。
                </p>
              </details>
            </div>
          )}
          {unreliable(previous) && (
            <p className="ps-warning">
              前回の骨格には確認が必要な箇所があります。前回差は参考値として扱ってください。
            </p>
          )}
          {sideShot && (
            <p className="muted">
              撮影距離や開始時の構えが違うと比較に影響します。セットと腕の伸びが映像に合っているか確認してください。
            </p>
          )}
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
                <tr key={r.key} data-angle-policy={'policy' in r ? r.policy : undefined}>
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
                    {r.unit === '%' ? ' pt' : r.unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">＋は増加、−は減少を表します。良し悪しを示す点数ではありません。</p>
          {deviceOnly.length > 0 && (
            <p className="muted">
              {deviceOnly.some((r) => r.unit === '%') &&
                '％は体幹長に対する割合で、pt はその差（パーセントポイント）です。'}
              {deviceOnly.map((r) => '「' + r.label + '」').join('、')}は端末内だけで比較します。
            </p>
          )}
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
        <p key={i}>記録のポイント　{s}</p>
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
export function Coach({ analysis, previous }: { analysis: Analysis; previous?: Analysis | null }) {
  const a = reviewShot(analysis)
  const prior = previous ? reviewShot(previous) : undefined
  const input = reviewedStats(a, prior)
  const checked = inputSchema.safeParse(input)
  const key = coachKey(input)
  return (
    <>
      {checked.success && (
        <CalculatedResults facts={coachFacts(checked.data)} analysis={a} previous={prior} />
      )}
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
    [error, setError] = useState(''),
    [retryAt, setRetryAt] = useState(0)
  const ctl = useRef<AbortController | null>(null)
  useEffect(() => {
    setError('')
    setBusy(false)
    setRetryAt(0)
    return () => {
      ctl.current?.abort()
      ctl.current = null
    }
  }, [key, enabled])
  useEffect(() => {
    if (!retryAt) return
    // A server delay only unlocks the button. The user initiates each request.
    const timer = setTimeout(
      () => {
        setRetryAt(0)
        setError('')
      },
      Math.max(0, retryAt - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [retryAt])
  async function ask() {
    if (busy || retryAt || !enabled || !endpoint || !navigator.onLine) return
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
      if (ctl.current === controller) {
        if (e instanceof CoachError && e.retrySeconds) setRetryAt(Date.now() + e.retrySeconds * 1000)
        setError(
          e instanceof CoachError
            ? e.message
            : 'AIに接続できないか、回答を確認できませんでした。ローカルアドバイスをご利用ください。',
        )
      }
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
              一時的な通信障害や回答の形式エラーが起きたときは、CloudflareからGroqへ同じ測定内容で最大1回再試行します。回答形式を切り替える場合があります。
            </p>
            <p>
              {modes[a.mode]}　{a.hand === 'right' ? '右' : '左'}利き　検出の目安 {a.confidence}
            </p>
            {input.comparisonUncertain && (
              <p>比較する骨格の確認が必要という印も送ります。前回の検出値や座標は送りません。</p>
            )}
            {input.dipUnresolved && (
              <p>沈み込みを特定できなかったことと代表コマの角度を伝えます。前回差は送りません。</p>
            )}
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
          <button className="btn secondary" disabled={busy || !!retryAt} onClick={ask}>
            {busy ? '回答を待っています…' : '数値を送信してアドバイスを受ける'}
          </button>
          {(!navigator.onLine || error) && (
            <p role="status">{error || 'オフラインです。端末内のアドバイスをご利用ください。'}</p>
          )}
          {!!retryAt && (
            <p className="muted" role="status">
              再送の目安は
              {new Date(retryAt).toLocaleString('ja-JP', {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
              です。自動では送信しません。
            </p>
          )}
        </>
      )}
    </section>
  )
}
