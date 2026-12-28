import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronRight,
  CircleAlert,
  FlipHorizontal2,
  History,
  Lightbulb,
  ScanLine,
  SlidersHorizontal,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { award, fmtDate, type Analysis } from '../../database'
import { Coach } from '../../components/Coach'
import { difference, guidance, manualDelta } from './guidance'
import {
  compactShotElbow,
  comparableMetric,
  isReleaseMetric,
  isUnresolvedSideShot,
  previousAnalysis,
  releaseReview,
  reviewShot,
  sameReference,
} from './comparison'
import { draw } from './overlay'
import {
  clamp,
  formatValue,
  labelOf,
  metricInfo,
  modes,
  nearest,
  round,
  sd,
  shoot,
  visible,
  type PoseDetail,
} from './math'
import Playback, { usePlayer, useUrl, type Player } from './Playback'

const tabs = {
  raw: '元の映像',
  skeleton: '骨格表示',
  focus: '指摘箇所のみ',
  compare: '数値比較',
  split: '左右並列',
  ghost: '重ね合わせ',
}
type View = keyof typeof tabs
type Props = {
  analysis: Analysis
  history: Analysis[]
  compare: string | null
  media?: Blob
  flipped: boolean
  onReset: () => void
}

function timeAt(d: PoseDetail, progress: number) {
  return d.start + progress * (d.end - d.start)
}

function Pane({
  analysis,
  blob,
  player,
  view,
  t,
  mirror,
  selected,
  cue,
  focus,
  reference,
  small = false,
  playing = false,
}: {
  analysis: Analysis
  blob?: Blob
  player?: Player
  view: View
  t: number
  mirror: boolean
  selected: string
  cue: string
  focus: boolean
  reference?: Analysis
  small?: boolean
  playing?: boolean
}) {
  const d = analysis.detail!,
    video = d.kind === 'video',
    canvas = useRef<HTMLCanvasElement>(null)
  const localRef = useRef<HTMLVideoElement>(null)
  const ref = player?.ref ?? localRef
  const [failed, setFailed] = useState(false)
  const url = useUrl(blob)
  const ratio = d.width / d.height
  const frame = nearest(d.frames, t)
  const { joint } = metricInfo(selected, analysis.hand)
  const point = frame.p[joint]
  const aligned = Math.abs(t - frame.t) <= 0.22
  const zoom = focus && visible(point) && !small && aligned
  const origin = zoom ? (mirror ? 1 - point.x : point.x) * 100 + '% ' + point.y * 100 + '%' : '50% 50%'
  const ghost = reference?.detail
  const progress = d.end > d.start ? (t - d.start) / (d.end - d.start) : 0
  const comparison = ghost?.frames.length ? nearest(ghost.frames, timeAt(ghost, progress)) : undefined
  useEffect(() => {
    const v = localRef.current
    if (!v || v.readyState === 0) return
    // Throttle only during playback. While paused, a frame step or the last
    // slider position must supersede a previous seek, even if it is still in flight.
    if (playing && (v.seeking || Math.abs(v.currentTime - t) <= 0.035)) return
    v.currentTime = t
  }, [t, playing])
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const trace = d.frames.filter((q) => q.t <= t && q.t >= t - 0.85)
    draw(c, {
      frame: view === 'raw' || !aligned ? undefined : frame,
      width: d.width,
      height: d.height,
      mirror,
      hand: analysis.hand,
      frontDribble: analysis.mode === 'dribble' && analysis.direction === 'front',
      sideShotVideo: video && analysis.direction === 'side' && shoot(analysis.mode),
      trace,
      joint,
      cue: small ? '' : cue,
      flagsOnly: view === 'focus',
      primary: !small && view === 'focus',
      reference: view === 'ghost' ? comparison : undefined,
      refAspect: ghost ? ghost.width / ghost.height : undefined,
    })
  }, [
    frame,
    view,
    mirror,
    joint,
    cue,
    d,
    small,
    t,
    comparison,
    ghost,
    aligned,
    analysis.hand,
    analysis.mode,
    analysis.direction,
    video,
  ])
  return (
    <div className="ps-pane">
      <div className="ps-stage" style={{ aspectRatio: ratio, maxWidth: ratio * 53 + 'svh' }}>
        <div
          className="ps-layers"
          style={{ transform: zoom ? 'scale(1.85)' : undefined, transformOrigin: origin }}
        >
          {url &&
            !failed &&
            (video ? (
              <video
                muted
                playsInline
                preload="auto"
                ref={ref}
                src={url}
                style={{ transform: mirror ? 'scaleX(-1)' : undefined }}
                onLoadedMetadata={(e) => {
                  e.currentTarget.currentTime = t
                }}
                onError={() => setFailed(true)}
              />
            ) : (
              <img
                src={url}
                alt="分析した画像"
                style={{ transform: mirror ? 'scaleX(-1)' : undefined }}
                onError={() => setFailed(true)}
              />
            ))}
          <canvas ref={canvas} />
        </div>
      </div>
      {(view === 'split' || failed) && (
        <p className="ps-small">
          {small ? '比較対象' : '今回'} ・ {fmtDate(analysis.at)}
          {!url || failed ? '（骨格のみ）' : ''}
        </p>
      )}
      {!aligned && view !== 'raw' && <p className="ps-small">この時点の骨格は測定不可</p>}
    </div>
  )
}

function Note({ a }: { a: Analysis }) {
  const d = a.detail
  const video = d?.kind === 'video'
  const shot = shoot(a.mode)
  return (
    <details className="ps-explain">
      <summary>数値の読み方と計測の限界</summary>
      <p>
        画像上の2次元の値です。
        {a.direction === 'front'
          ? '正面からは膝や肘の曲がりが小さく映る場合があります。体幹角度は左右の傾きです。'
          : '横からの体幹角度は鉛直線との開きです。肩幅や左右差は正面から確認してください。'}
      </p>
      <p>
        体幹長は肩から腰までの画面上の距離です。％はこの長さを基準にした比率です。骨盤の横ずれは両足首の中点との差で、重心や床反力は測定していません。
      </p>
      <p>
        検出の目安は、対象関節の見えやすさの平均に、採用できたコマの比率を掛けた値です。正確さの保証や競技力の評価には使えません。
      </p>
      {video && (
        <p>
          「ばらつき」は標準偏差です。青い破線は参考線、重ね合わせでは比較対象の骨格です。矢印は確認箇所や前の姿勢との差を示します。撮影角度は揃えてください。
        </p>
      )}
      {video && shot && (
        <p>
          動作区間は推定で、条件を満たす部分だけを表示します。伸展量は沈み込みからリリース推定までの肘の開き、時間差は肘と膝の最大伸展速度の時刻差です。正の値なら腕が後です。腕の維持時間は、伸ばした姿勢をその後も確認できた時間です。
        </p>
      )}
      {shot && (
        <p>
          ボールを追跡していないため、シュートの成否・回転・軌道・飛距離・正確なリリース時刻は分かりません。
        </p>
      )}
    </details>
  )
}

export default function Results({ analysis, history, compare, media, flipped, onReset }: Props) {
  const a = useMemo(() => reviewShot(analysis), [analysis])
  const d = a.detail
  const matching = history.filter(
    (item) =>
      item.id !== a.id && item.mode === a.mode && item.direction === a.direction && item.hand === a.hand,
  )
  // Keep side-by-side viewing for older recordings. Only comparable
  // observations can receive delta labels or equality marks.
  const available = matching
  const candidates = matching.filter((item) => item.at < a.at)
  const prior = previousAnalysis(a, candidates)
  const [otherId, setOtherId] = useState(compare)
  const requested = available.find((item) => item.id === otherId)
  const record =
    requested ??
    prior ??
    candidates.find((item) => item.detail?.kind === d?.kind) ??
    candidates[0] ??
    available[0]
  const previous = useMemo(() => record && reviewShot(record), [record])
  const [view, setView] = useState<View>(requested ? 'compare' : 'skeleton')
  const [mirror, setMirror] = useState(flipped)
  const [zoom, setZoom] = useState(false)
  const [error, setError] = useState('')
  const video = d?.kind === 'video'
  const prompt = guidance(a, video)
  const [selected, setSelected] = useState(
    a.metrics[prompt.key] != null ? prompt.key : Object.keys(a.metrics)[0],
  )
  const player = usePlayer(d?.start ?? 0, d?.end ?? 0, d?.focus ?? 0, setError)
  const stage = useRef<HTMLDivElement>(null)
  const comparing = !!previous && (view === 'compare' || view === 'split' || view === 'ghost')
  const comparable = comparing && sameReference(a, previous)
  const compactComparison =
    comparable && previous.id !== prior?.id && compactShotElbow(previous) && !compactShotElbow(a)
  const unresolved = isUnresolvedSideShot(a)
  const missingDip = comparing && (unresolved || isUnresolvedSideShot(previous))
  const progress = video && d.end > d.start ? clamp((player.t - d.start) / (d.end - d.start), 0, 1) : 0
  const ambiguous = releaseReview(d) === 'ambiguous'
  const metrics = Object.entries(a.metrics).filter(([key]) => !ambiguous || !isReleaseMetric(key))
  const baseline = previous?.metrics
  const previousAmbiguous = releaseReview(previous?.detail) === 'ambiguous'
  const current = selected === prompt.key ? prompt.cue : metricInfo(selected, a.hand).label
  const reproducibility = Number.isFinite(a.metrics.extension)
    ? [a, ...candidates]
        .filter((x) => Number.isFinite(x.metrics.extension) && comparableMetric(a, x, 'extension'))
        .slice(0, 5)
        .map((x) => x.metrics.extension)
    : []
  useEffect(() => {
    if (comparing) void award('compare')
  }, [comparing])
  function select(key: string) {
    setSelected(key)
    setZoom(selected === key ? !zoom : true)
    const phase =
      key === 'riseTime'
        ? '腰の最高点'
        : key.startsWith('setup')
          ? 'セット'
          : key === 'hold'
            ? 'フォロースルー'
            : key === 'extension'
              ? 'リリース推定'
              : key === 'timing'
                ? '伸び上がり'
                : ''
    if (view === 'raw') setView('skeleton')
    if (d) player.setTime(d.phases.find((p) => p.label === phase)?.t ?? d.focus)
    stage.current?.scrollIntoView({ block: 'nearest' })
  }
  return (
    <div className="stack ps-root">
      <div className="ps-between">
        <div>
          <p className="eyebrow">Scan report</p>
          <h1>分析結果</h1>
        </div>
        <button type="button" className="btn secondary" onClick={onReset}>
          <ScanLine size={17} />
          新しい分析
        </button>
      </div>
      <div className="ps-summary">
        {modes[a.mode]}　・　{labelOf(a.hand)}利き　・　{a.direction === 'front' ? '正面' : '真横'}　・　
        {fmtDate(a.at)}
      </div>
      <div className="ps-results">
        <div className="stack">
          {!!d?.frames.length && (
            <section className="card stack ps-visual">
              <div className="ps-between">
                <h2>{video ? '動作の確認' : '姿勢の確認'}</h2>
                <div className="ps-controls">
                  <button
                    className="ps-icon"
                    aria-label="左右反転表示"
                    aria-pressed={mirror}
                    onClick={() => setMirror(!mirror)}
                  >
                    <FlipHorizontal2 size={19} />
                  </button>
                  <button
                    className="ps-icon"
                    aria-label={zoom ? '拡大を解除' : '確認箇所を拡大'}
                    aria-pressed={zoom}
                    onClick={() => setZoom(!zoom)}
                  >
                    {zoom ? <ZoomOut size={19} /> : <ZoomIn size={19} />}
                  </button>
                </div>
              </div>
              <div className={'ps-panes' + (view === 'split' ? ' is-split' : '')} ref={stage}>
                <Pane
                  analysis={a}
                  blob={media ?? a.video}
                  view={view}
                  player={player}
                  t={player.t}
                  selected={selected}
                  cue={current}
                  mirror={mirror}
                  focus={zoom}
                  reference={previous}
                />
                {view === 'split' && !!previous?.detail?.frames?.length && (
                  <Pane
                    key={previous.id}
                    analysis={previous}
                    blob={previous.video}
                    view={view}
                    t={timeAt(previous.detail, progress)}
                    selected={selected}
                    cue=""
                    mirror={mirror}
                    focus={false}
                    small
                    playing={player.running}
                  />
                )}
              </div>
              {video && <Playback player={player} start={d.start} end={d.end} phases={d.phases} />}
              {!!error && (
                <p role="alert" className="ps-warning">
                  {error}
                </p>
              )}
              <div className="ps-tags">
                {(Object.keys(tabs) as View[])
                  .filter((key) =>
                    key === 'raw'
                      ? media || a.video
                      : key === 'compare'
                        ? previous
                        : key === 'split' || key === 'ghost'
                          ? previous?.detail?.frames?.length
                          : true,
                  )
                  .map((key) => (
                    <button
                      type="button"
                      key={key}
                      aria-pressed={view === key}
                      onClick={() => {
                        setView(key)
                        setZoom(false)
                      }}
                    >
                      {key === 'raw' ? (video ? '元動画' : '元画像') : tabs[key]}
                    </button>
                  ))}
              </div>
              {!(media || a.video) && (
                <p className="ps-small">元の映像は保存されていません。骨格と数値で確認できます。</p>
              )}
              {previous ? (
                <div className="stack ps-compare">
                  <label>
                    <span className="ps-small">
                      <History size={15} />
                      比較対象 ・ 同じモード、利き手と方向
                    </span>
                    <select
                      aria-label="比較する記録"
                      value={previous.id}
                      onChange={(e) => {
                        setOtherId(e.target.value)
                        setView('compare')
                      }}
                    >
                      {available.map((item) => (
                        <option value={item.id} key={item.id}>
                          {fmtDate(item.at)} ・ {item.detail?.kind === 'video' ? '動画' : '画像'}
                        </option>
                      ))}
                    </select>
                  </label>
                  {comparing && (
                    <p className="ps-small">
                      {comparable
                        ? difference(a, previous, selected)
                        : missingDip
                          ? '沈み込みの時点をそろえられないため、差は表示しません。'
                          : '計測方式・撮影の種類・動作の時点が違うので、差は判定しません。'}
                      {prior && previous.id !== prior.id && '手動比較とコーチの前回差は別です。'}
                      {view === 'ghost'
                        ? '青の破線が比較対象です。腰を基準に揃えます。'
                        : view === 'split' && video && previous.detail?.kind === 'video'
                          ? '両方の区間の進み具合を揃えて再生します。'
                          : ''}
                    </p>
                  )}
                </div>
              ) : (
                !unresolved && <p className="ps-small">同じモード・利き手・方向で次も測ると比較できます。</p>
              )}
              {video && shoot(a.mode) && (unresolved || d.phases.length === 0) && (
                <p className="ps-warning">
                  <CircleAlert size={16} />
                  {unresolved
                    ? '沈み込みを特定できませんでした。利き手側の真横にスマホを固定し、構えから打ち終わりまでを撮影してください。'
                    : 'シュート動作の区切りは推定できません。利き手側の真横から一連の動きを撮影してください。'}
                </p>
              )}
            </section>
          )}
          <section className="card stack ps-coach">
            <div className="row">
              <Lightbulb size={20} />
              <h2>ローカルアドバイス</h2>
            </div>
            {d?.sideShot && (
              <p className="ps-small">
                {d.phases.some((p) => p.label === 'リリース推定') &&
                  'リリース推定は、肘の伸びが止まる付近の目安です。ボールが手を離れる瞬間とはずれることがあります。'}
                {!unresolved &&
                  !prior &&
                  candidates.some(
                    (item) =>
                      item.detail?.kind === 'video' &&
                      item.detail.sideShot?.version !== d.sideShot?.version,
                  ) &&
                  '以前の計測方式の記録は比較から除きました。新しい方式で2本測ると前回差を確認できます。'}
              </p>
            )}
            <p>{prompt.advice}</p>
            <div className="ps-next">
              <b>次の練習で</b>
              <p>{prompt.next}</p>
            </div>
            {reproducibility.length >= 2 && (
              <p className="ps-small">
                同じ設定の直近 {reproducibility.length} 本で、肘の伸展量のばらつきは{' '}
                {round(sd(reproducibility))}° です。
              </p>
            )}
          </section>
          <Coach analysis={a} previous={prior} />
        </div>
        <section className="card stack ps-readings">
          <div className="ps-between">
            <h2 className="row">
              <SlidersHorizontal size={18} />
              計測データ
            </h2>
            <small>検出の目安 {round(a.confidence, 2)} / 1</small>
          </div>
          {d && (
            <p className="ps-small">
              {video
                ? d.frames.length +
                  ' / ' +
                  d.total +
                  ' コマを採用。角度は代表時点 ' +
                  round(d.focus, 2) +
                  ' 秒の値です。'
                : '画像の瞬間だけを計測しました。'}
              項目をタップすると拡大します。
            </p>
          )}
          {a.confidence < 0.8 && (
            <p className="ps-warning">
              <CircleAlert size={17} />
              一部の関節を読み取りにくい可能性があります。全身が明るく映る位置に端末を固定してください。
            </p>
          )}
          <div className="ps-metrics">
            {comparing && (
              <>
                <p className="ps-small">
                  {comparable
                    ? '小さな角度差は骨格の検出誤差でも生じるため、判定を保留します。差の大きさや符号だけでフォームの良し悪しは判断できません。'
                    : missingDip
                      ? '沈み込みの時点をそろえられないため、それぞれの計測値だけを表示します。'
                      : '計測条件が異なるため、数値は参考表示です。'}
                </p>
                {compactComparison && (
                  <p className="ps-small">
                    比較対象の映像で肩・肘・手首を見分けにくいため、沈み込み時の肘の角度と伸展量は比較できません。
                  </p>
                )}
                <div className="ps-between ps-small">
                  <span>項目</span>
                  <span>今回　/　比較対象</span>
                </div>
              </>
            )}
            {metrics.map(([k, n]) => {
              const info = metricInfo(k, a.hand)
              const before = previousAmbiguous && isReleaseMetric(k) ? undefined : baseline?.[k]
              const comparison = comparing ? manualDelta(a, previous, k) : undefined
              const policy = comparison?.policy
              const stable = comparison != null && info.unit !== '°' && before != null && n === before
              return (
                <button
                  key={k}
                  type="button"
                  className={'ps-metric' + (stable ? ' ps-steady' : '')}
                  aria-pressed={selected === k}
                  disabled={!d?.frames.length}
                  onClick={() => select(k)}
                >
                  <span>
                    {stable ? <Check size={15} /> : k === prompt.key ? <CircleAlert size={15} /> : null}
                    {info.label}
                  </span>
                  <strong>
                    {n}
                    <small>{info.unit}</small>
                  </strong>
                  {comparing && (
                    <span className="ps-delta">
                      {before != null ? formatValue(k, before, a.hand) : '未計測'}
                      {comparable && isReleaseMetric(k) && previousAmbiguous && (
                        <small><br />リリース未特定</small>
                      )}
                      {comparable && isReleaseMetric(k) && before != null && !comparison && (
                        <small><br />確認方法が異なります</small>
                      )}
                      {(policy === 'hold' || policy === 'review') && (
                        <small>
                          <br />
                          {policy === 'hold' ? '判定保留' : '骨格要確認'}
                        </small>
                      )}
                    </span>
                  )}
                  {!!d?.frames.length && <ChevronRight size={15} />}
                </button>
              )
            })}
          </div>
          <Note a={a} />
        </section>
      </div>
    </div>
  )
}
