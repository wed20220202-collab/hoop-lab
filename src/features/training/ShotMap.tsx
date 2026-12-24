import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ArrowLeft, ChartNoAxesColumn, Check, Circle, Crosshair, MapPin, Undo2, X } from 'lucide-react'
import { award, db, fmtDate, storageError, toast, useUI, type ShotRecord } from '../../database'
import {
  areaFor,
  compareDays,
  corner,
  courtHeight as H,
  courtWidth as W,
  freeThrow,
  guessType,
  pct,
  periods,
  periodStart,
  referenceLimit,
  shotStats,
  shotTypes,
  threeY,
  zoneStats,
  type Area,
  type Spot,
  type Stat,
} from './shooting'
import './training.css'

const y = threeY(95)
const m = threeY(101)
const paths: Record<Area, string> = {
  ゴール下: 'M101 0H199V116H101Z',
  左ミドル: `M18 0H101V${m}A135 135 0 0 1 18 ${corner}Z`,
  右ミドル: `M282 0H199V${m}A135 135 0 0 0 282 ${corner}Z`,
  正面ミドル: `M101 116H199V${m}A135 135 0 0 1 101 ${m}Z`,
  左コーナー3: `M0 0H18V${corner}H0Z`,
  右コーナー3: `M282 0H300V${corner}H282Z`,
  左ウイング3: `M0 ${corner}H18A135 135 0 0 0 95 ${y}V280H0Z`,
  右ウイング3: `M300 ${corner}H282A135 135 0 0 1 205 ${y}V280H300Z`,
  正面3: `M95 ${y}A135 135 0 0 0 205 ${y}V280H95Z`,
  フリースロー: 'M138 116A12 12 0 1 0 162 116A12 12 0 1 0 138 116',
}
const centers: Record<Area, [number, number]> = {
  ゴール下: [150, 67],
  左ミドル: [58, 75],
  右ミドル: [242, 75],
  正面ミドル: [150, 146],
  左コーナー3: [10, 30],
  右コーナー3: [290, 30],
  左ウイング3: [49, 201],
  右ウイング3: [251, 201],
  正面3: [150, 213],
  フリースロー: [150, 116],
}

function shade(percentage: number) {
  return percentage >= 60 ? '#31D89B' : percentage >= 30 ? '#FFB547' : '#FF5263'
}

const clamp = (v: number) => Math.max(0, Math.min(1, v))

function Court({
  spot,
  set,
  records,
  zones,
  heat,
}: {
  spot: Spot | null
  set: (p: Spot) => void
  records: ShotRecord[]
  zones: ReturnType<typeof zoneStats>['zones']
  heat: boolean
}) {
  function pick(e: MouseEvent<SVGSVGElement>) {
    const bounds = e.currentTarget.getBoundingClientRect()
    set({
      x: clamp((e.clientX - bounds.left) / bounds.width),
      y: clamp((e.clientY - bounds.top) / bounds.height),
    })
  }
  function move(e: KeyboardEvent<SVGSVGElement>) {
    if (!e.key.startsWith('Arrow') && !['Enter', ' '].includes(e.key)) return
    e.preventDefault()
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    set({ x: clamp((spot?.x ?? 0.5) + dx * 0.04), y: clamp((spot?.y ?? 0.7) + dy * 0.04) })
  }
  return (
    <svg
      className="hl-court"
      viewBox="0 0 300 280"
      tabIndex={0}
      onClick={pick}
      onKeyDown={move}
      role="application"
      aria-label="シュート位置を選択。コートをタップ、または矢印キーで移動"
    >
      <rect width="300" height="280" fill="#111D2C" />
      <path d={paths['ゴール下']} fill="#20334B" />
      <g stroke="#35465B" strokeWidth=".5" opacity=".32">
        {Array.from({ length: 29 }, (_, i) => (
          <path key={i} d={`M${10 + i * 10} 0V280`} />
        ))}
      </g>
      {heat &&
        zones.map((z) => (
          <path
            key={z.area}
            d={paths[z.area]}
            stroke="#72869B"
            strokeWidth=".55"
            fill={z.rate === null ? 'none' : shade(z.rate)}
            fillOpacity={z.attempts < referenceLimit ? 0.36 : 0.7}
          />
        ))}
      <g fill="none" stroke="#8296B0" strokeWidth="1.4">
        <rect x=".7" y=".7" width="298.6" height="278.6" />
        <path d={`M18 0V${corner}A135 135 0 0 0 282 ${corner}V0`} />
        <path d="M101 0V116H199V0M114 116A36 36 0 0 0 186 116M114 280A36 36 0 0 1 186 280" />
        <path strokeDasharray="4 4" d="M114 116A36 36 0 0 1 186 116" />
        <path d="M125 25V31.5A25 25 0 0 0 175 31.5V25M95 41H101M95 65H101M95 87H101M205 41H199M205 65H199M205 87H199" />
        <path strokeWidth="3" d="M132 24H168" />
        <circle cx="150" cy="31.5" r="5" stroke="#FF792D" strokeWidth="2" />
      </g>
      {heat
        ? zones.map((z) => {
            if (z.rate === null) return null
            const [x, y] = centers[z.area]
            const side = z.area.includes('コーナー')
            const rate = Math.round(z.rate) + '%' + (z.attempts < referenceLimit ? '*' : '')
            return (
              <g key={z.area} transform={`translate(${x} ${y}) rotate(${side ? -90 : 0})`}>
                <rect
                  x="-28"
                  y={side ? -7.5 : -12}
                  width="56"
                  height={side ? 15 : 24}
                  rx="4"
                  fill="#0A101C"
                  opacity=".92"
                />
                <text
                  fontSize={side ? 8 : 10}
                  fontWeight="700"
                  textAnchor="middle"
                  y={side ? 3 : -1}
                  fill="#fff"
                >
                  {side ? rate + ' / ' + z.attempts + '本' : rate}
                </text>
                {!side && (
                  <text fontSize="8" textAnchor="middle" y="8" fill="#E4E8EF">
                    {z.made}/{z.attempts}
                  </text>
                )}
              </g>
            )
          })
        : records.slice(-300).map((s) => (
            <g key={s.id} transform={`translate(${s.x * W} ${s.y * H})`}>
              {s.made ? (
                <circle stroke="#31D89B" strokeWidth="2.5" fill="#133F37" r="4.5" />
              ) : (
                <path
                  d="M-3.5 -3.5L3.5 3.5M-3.5 3.5L3.5 -3.5"
                  stroke="#FF5263"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />
              )}
            </g>
          ))}
      {!heat && spot && (
        <g
          transform={`translate(${spot.x * W} ${spot.y * H})`}
          fill="none"
          stroke="#fff"
          strokeWidth="1.6"
        >
          <circle stroke="#FF741F" strokeWidth="3" r="10.5" />
          <circle r="8.6" />
          <path d="M0 -11V-16M0 11V16M-11 0H-16M11 0H16" />
        </g>
      )}
      {!spot && !records.length && !heat && (
        <text x="150" y="211" fill="#C3D1E2" textAnchor="middle" fontSize="12" fontWeight="600">
          打った位置をタップ
        </text>
      )}
    </svg>
  )
}

function PreviousDays({ records }: { records: ShotRecord[] }) {
  const { change, current, prior } = compareDays(records)
  const day = (time: number) =>
    new Date(time).toLocaleDateString('ja-JP', { month: 'numeric', day: 'numeric' })
  return (
    <div className="hl-previous">
      <h3>前回との比較</h3>
      {change != null && current && prior ? (
        <>
          <p>
            {day(prior.at)}　{pct(prior.rate)}（{prior.made}/{prior.attempts}）
          </p>
          <p>
            {day(current.at)}　{pct(current.rate)}（{current.made}/{current.attempts}）
          </p>
          <strong>
            {change > 0 ? '+' : ''}
            {Number(change.toFixed(1))} ポイント
          </strong>
        </>
      ) : (
        <p>2日分の記録がそろうと比較できます。</p>
      )}
      <small>選択中の区分で、期間を問わず直近の記録日を比較</small>
    </div>
  )
}

function ZoneHighlights({ summary }: { summary: ReturnType<typeof zoneStats> }) {
  return (
    <div className="hl-highlight">
      {summary.best && summary.worst ? (
        <>
          <p>
            <span>得意エリア</span>
            <b>{summary.best.area}</b>　{pct(summary.best.rate)}（{summary.best.made}/
            {summary.best.attempts}）
          </p>
          <p>
            <span>苦手エリア</span>
            <b>{summary.worst.area}</b>　{pct(summary.worst.rate)}（{summary.worst.made}/
            {summary.worst.attempts}）
          </p>
        </>
      ) : (
        <p>
          各{referenceLimit}
          本以上のエリアが2か所以上あり、成功率に差が出ると得意・苦手エリアを表示します。
        </p>
      )}
    </div>
  )
}

function Totals({ data }: { data: Stat }) {
  return (
    <div className="hl-totals" aria-live="polite">
      <div>
        <span>成功率</span>
        <strong>{data.rate == null ? '—' : pct(data.rate)}</strong>
      </div>
      <div>
        <span>成功数</span>
        <strong>
          {data.made}
          <small>本</small>
        </strong>
      </div>
      <div>
        <span>総試投数</span>
        <strong>
          {data.attempts}
          <small>本</small>
        </strong>
      </div>
    </div>
  )
}

export default function ShotMap() {
  const all = useLiveQuery(() => db.shotRecords.orderBy('at').toArray(), [], [])
  const [spot, setSpot] = useState<Spot | null>(null)
  const [type, setType] = useState<string>('ミドルシュート')
  const [context, setContext] = useState('練習')
  const [heat, setHeat] = useState(false)
  const [range, setRange] = useState<(typeof periods)[number]>('すべて')
  const [filter, setFilter] = useState('すべて')
  const [busy, setBusy] = useState(false)
  const actions = useRef<HTMLDivElement>(null)
  const now = useUI((s) => s.now)
  const start = periodStart(range, new Date(now))
  const byKind = useMemo(
    () => (filter === 'すべて' ? all : all.filter((s) => s.context === filter)),
    [filter, all],
  )
  const records = useMemo(() => byKind.filter((s) => s.at >= start), [byKind, start])
  const summary = useMemo(() => zoneStats(records), [records])
  const recent = all.at(-1)
  function showActions() {
    // Keep the input pair above the fixed navigation on short phones.
    requestAnimationFrame(() => {
      const bottom = actions.current?.getBoundingClientRect().bottom
      if (bottom === undefined) return
      const edge = document.querySelector('.rail')?.getBoundingClientRect().top || innerHeight
      const offset = bottom - (edge > 0 ? edge : innerHeight) + 35
      if (offset > 0) window.scrollBy({ top: offset })
    })
  }
  function select(p: Spot) {
    const suggested = guessType(p)
    setType(suggested)
    setSpot(suggested === 'フリースロー' ? freeThrow : p)
    setHeat(false)
    showActions()
  }
  async function record(made: boolean) {
    if (!spot || busy) return
    setBusy(true)
    try {
      const shot: ShotRecord = {
        id: crypto.randomUUID(),
        at: Date.now(),
        ...spot,
        made,
        type,
        context,
        area: areaFor(spot, type),
      }
      await db.shotRecords.add(shot)
      if (filter !== 'すべて' && filter !== context) setFilter(context)
      void award('shots')
    } catch (e) {
      storageError(e)
    } finally {
      setBusy(false)
    }
  }
  async function undo() {
    if (busy || !recent) return
    setBusy(true)
    try {
      await db.shotRecords.delete(recent.id)
      toast('直前の1本を取り消しました')
    } catch (e) {
      storageError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="stack hl-training hl-shots">
      <header className="hl-page-head">
        <div>
          <p className="eyebrow">SHOT MAP</p>
          <h1>シュートマップ</h1>
        </div>
        <Link className="hl-text-btn" to="/training">
          <ArrowLeft size={17} />
          練習へ
        </Link>
      </header>
      <div className="hl-shot-grid">
        <section className="card hl-court-card">
          <div className="hl-court-actions">
            <div className="hl-segment">
              <button aria-pressed={!heat} onClick={() => setHeat(false)}>
                <Crosshair size={16} />
                記録
              </button>
              <button aria-pressed={heat} onClick={() => setHeat(true)}>
                <ChartNoAxesColumn size={16} />
                ヒートマップ
              </button>
            </div>
            <button className="hl-undo" disabled={!recent || busy} onClick={undo}>
              <Undo2 size={17} />
              取消
            </button>
          </div>
          <Court set={select} spot={spot} records={records} zones={summary.zones} heat={heat} />
          {heat ? (
            <>
              <div className="hl-legend">
                <span>60%以上</span>
                <span>30〜60%未満</span>
                <span>30%未満</span>
                <small>* 参考値</small>
              </div>
              <p className="hl-small">
                {range} ・ {filter === 'すべて' ? '練習と試合' : filter}の成功率。
                {records.length ? '色のない場所は未計測です。' : 'この条件の記録はまだありません。'}
                コートをタップして記録に戻れます。
              </p>
            </>
          ) : (
            <>
              <div className="hl-position" aria-live="polite">
                <MapPin size={16} />
                <strong>{spot ? areaFor(spot, type) : '位置を選択'}</strong>
                <span>{spot ? '同じ場所から連続入力できます' : 'コートをタップ'}</span>
              </div>
              <div className="hl-shot-options">
                <select
                  aria-label="シュート種別"
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value)
                    if (e.target.value === 'フリースロー') {
                      setSpot(freeThrow)
                      showActions()
                    }
                  }}
                >
                  {shotTypes.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <div className="hl-segment">
                  {['練習', '試合'].map((kind) => (
                    <button key={kind} aria-pressed={kind === context} onClick={() => setContext(kind)}>
                      {kind}
                    </button>
                  ))}
                </div>
              </div>
              <div className="hl-record-btns" ref={actions}>
                <button disabled={!spot || busy} onClick={() => record(true)}>
                  <Circle size={20} strokeWidth={3} />
                  成功
                </button>
                <button disabled={!spot || busy} onClick={() => record(false)}>
                  <X size={24} strokeWidth={3} />
                  失敗
                </button>
              </div>
              <div className="hl-recent" aria-live="polite">
                {recent ? (
                  <>
                    {recent.made ? <Check size={16} /> : <X size={16} />} 直前　{fmtDate(recent.at)}　
                    {recent.context}・{recent.area}　{recent.made ? '成功' : '失敗'}
                  </>
                ) : (
                  '種別は位置から仮選択します。入力前に確認してください。'
                )}
              </div>
              {records.length > 300 && (
                <p className="hl-small">コートの記号は直近300本を表示します。集計には全件を含めます。</p>
              )}
            </>
          )}
        </section>

        <section className="card hl-zone-card">
          <div className="hl-plan-head">
            <h2>シュート集計</h2>
            <select value={filter} aria-label="集計区分" onChange={(e) => setFilter(e.target.value)}>
              {['すべて', '練習', '試合'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </div>
          <div className="hl-segment">
            {periods.map((p) => (
              <button key={p} aria-pressed={range === p} onClick={() => setRange(p)}>
                {p}
              </button>
            ))}
          </div>
          <Totals data={shotStats(records)} />
          <h3>エリア別成功率</h3>
          <div className="hl-zone-list">
            {summary.zones.map((z) => (
              <div key={z.area}>
                <span>{z.area}</span>
                <span className="hl-rate-bar" aria-hidden="true">
                  <i style={{ width: (z.rate ?? 0) + '%' }} />
                </span>
                <strong>
                  {pct(z.rate)}
                  {z.attempts > 0 && z.attempts < referenceLimit && '*'}
                </strong>
                <small>
                  {z.made}/{z.attempts}
                </small>
              </div>
            ))}
          </div>
          <p className="hl-small">
            成功数 / 試投数　* {referenceLimit}本未満は参考値です。
            <br />
            今週は月曜から、今月は1日からの集計です。
          </p>
          <ZoneHighlights summary={summary} />
          <PreviousDays records={byKind} />
          <details className="hl-small">
            <summary>エリアと表示の見方</summary>
            <p>
              3ポイントラインと制限区域の寸法は
              <a
                href="https://www.japanbasketball.jp/files/referee/rule/2026rule.pdf#page=9"
                target="_blank"
                rel="noopener noreferrer"
              >
                JBA 2026 競技規則 第2条
              </a>
              を参照しています。ライン上は2点エリアとして集計します。
            </p>
            <p>
              ゴール下は制限区域内です。ミドル、ウイングなどの区分はこのアプリでの集計用です。フリースローは選択した種別、それ以外はコート上の位置で集計します。
            </p>
            <p>
              ヒートマップの色と5本の目安は記録の見分けやすさのために設けています。競技力の評価基準ではありません。
            </p>
          </details>
        </section>
      </div>
    </div>
  )
}
