import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  AlarmClock,
  ArrowLeft,
  ArrowRight,
  Award,
  Check,
  ChevronRight,
  CircleAlert,
  Eye,
  Hand,
  Play,
  Route,
  TimerReset,
  X,
  Zap,
} from 'lucide-react'
import { award, db, toast, type GameResult } from '../../database'
import { type Level, difficulties } from './questions'
import { Ball, Court, Dot } from './Court'
import {
  cells,
  dribbles,
  dribbleSequence,
  gameIntros,
  type Game,
  games,
  isRecord,
  meanTime,
  passer,
  passRound,
  units,
  visionRound,
} from './gameLogic'

const icons = [Zap, Eye, Route, Hand]
const colors = ['var(--orange)', 'var(--blue)', 'var(--success)', 'var(--warn)']
const subtitles = ['反応スピード', '位置の記憶', 'パスの判断', '合図でドリブル']
const visionMs = [2400, 1550, 1000]
const passMs = [6000, 4000, 2600]
const dribbleMs = [3800, 3100, 2300]
const reactionDelay = [1900, 3000, 4200]
const descriptions = [
  (l: Level) =>
    '待ち時間 1〜' +
    (1 + reactionDelay[l] / 1000) +
    '秒。緑の「タップ」が合図です。早く押すと、その回はやり直し。',
  (l: Level) => l + 3 + '人を' + visionMs[l] / 1000 + '秒間表示。全5問。',
  (l: Level) => l + 3 + '人の味方から' + passMs[l] / 1000 + '秒以内にタップ。赤い×印が守備です。全5問。',
  (l: Level) => '3秒の準備後、' + dribbleMs[l] / 1000 + '秒ごとに全10回の合図を出します。',
]
type ChallengeProps = { level: Level; finish: (score: number, times?: number[]) => void }

function Reaction({ level, finish }: ChallengeProps) {
  const [phase, setPhase] = useState<'wait' | 'tap' | 'early' | 'success'>('wait')
  const [times, setTimes] = useState<number[]>([])
  const [missed, setMissed] = useState(0)
  const started = useRef(0)
  const locked = useRef(false)
  const target = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (phase !== 'wait') return
    const t = setTimeout(() => setPhase('tap'), 1000 + Math.random() * reactionDelay[level])
    target.current?.focus({ preventScroll: true })
    return () => clearTimeout(t)
  }, [phase, level])
  useLayoutEffect(() => {
    if (phase === 'tap') started.current = performance.now()
    else if (phase === 'wait') {
      started.current = 0
      window.scrollTo(0, 0)
    }
  }, [phase])
  function tap() {
    if (locked.current) return
    locked.current = true
    if (phase === 'wait') {
      setPhase('early')
      setMissed((m) => m + 1)
    } else if (phase === 'tap') {
      const elapsed = Math.max(0, Math.round(performance.now() - started.current))
      const updated = [...times, elapsed]
      setTimes(updated)
      if (updated.length === 5) finish(meanTime(updated), updated)
      else setPhase('success')
    }
  }
  return (
    <>
      <div className="hliq-between">
        <b>計測 {times.length} / 5</b>
        <span className="muted">フライング {missed}回</span>
      </div>
      {phase === 'tap' || phase === 'wait' ? (
        <button
          ref={target}
          className={'hliq-reaction ' + (phase === 'tap' ? 'hliq-go' : '')}
          onPointerDown={(e) => {
            if (e.isPrimary && e.button === 0) tap()
          }}
          onKeyDown={(e) => {
            if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
              e.preventDefault()
              tap()
            }
          }}
          onClick={(e) => {
            if (e.detail === 0) tap()
          }}
        >
          {phase === 'tap' ? (
            <>
              <Zap size={54} />
              タップ！
            </>
          ) : (
            <>
              <AlarmClock size={50} />
              緑になるまで待つ
            </>
          )}
        </button>
      ) : (
        <>
          <div className="hliq-reaction hliq-react-result" role="status">
            {phase === 'early' ? (
              <>
                <CircleAlert size={46} />
                フライング
              </>
            ) : (
              <>
                <Check size={46} />
                {times.at(-1)} ms
              </>
            )}
          </div>
          <button
            className="btn primary"
            onClick={() => {
              locked.current = false
              setPhase('wait')
            }}
          >
            {phase === 'early' ? 'もう一度' : '次の計測へ'}
            <ArrowRight size={18} />
          </button>
        </>
      )}
      {times.length > 0 && <span className="muted">記録　{times.join(' / ')} ms</span>}
    </>
  )
}

function Meter({ duration }: { duration: number }) {
  // Also show a numeric countdown for people who reduce motion.
  const [remaining, setRemaining] = useState(duration)
  useEffect(() => {
    const until = performance.now() + duration
    const timer = setInterval(() => setRemaining(Math.max(0, until - performance.now())), 100)
    return () => clearInterval(timer)
  }, [duration])
  return (
    <div className="hliq-meter">
      <progress value={remaining} max={duration} />
      {(remaining / 1000).toFixed(1)}秒
    </div>
  )
}

function CourtGame({ level, finish, vision }: ChallengeProps & { vision: boolean }) {
  const [round, setRound] = useState(1)
  const [points, setPoints] = useState(0)
  const [answer, setAnswer] = useState<number | null>(null)
  const [memorizing, setMemorizing] = useState(vision)
  const [quiz, setQuiz] = useState(() => visionRound(level))
  const [pass, setPass] = useState(() => passRound(level))
  const deadline = useRef(0)
  const settled = useRef(false)
  const correct = vision ? quiz.answer : pass.answer
  const revealed = answer !== null
  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [round])
  const select = useCallback(
    (index: number) => {
      if (settled.current) return
      settled.current = true
      if (!vision && deadline.current > 0 && performance.now() >= deadline.current) index = -1
      setAnswer(index)
      if (index === correct) setPoints((p) => p + 1)
    },
    [correct, vision],
  )
  useEffect(() => {
    if (revealed) return
    const duration = vision ? visionMs[level] : passMs[level]
    deadline.current = performance.now() + duration
    const timer = setTimeout(() => {
      if (vision) setMemorizing(false)
      else select(-1)
    }, duration)
    return () => clearTimeout(timer)
  }, [level, select, vision, revealed, round])
  function next() {
    if (round === 5) {
      finish(points)
      return
    }
    settled.current = false
    setRound((i) => i + 1)
    setMemorizing(vision)
    setAnswer(null)
    if (vision) setQuiz(visionRound(level))
    else setPass(passRound(level))
  }
  const msg = memorizing
    ? '選手の位置を覚えよう'
    : vision
      ? '背番号 ' + quiz.number + ' はどこ？'
      : 'パスが通る味方は？'
  return (
    <>
      <div className="hliq-between">
        <span className="eyebrow">ROUND 0{round} / 05</span>
        <b>{points}問正解</b>
      </div>
      <h3 role="status" className="hliq-gameQuestion">
        {msg}
      </h3>
      {memorizing || (!vision && !revealed) ? (
        <Meter key={round} duration={vision ? visionMs[level] : passMs[level]} />
      ) : (
        <div className="hliq-meter hliq-empty-meter" aria-hidden />
      )}
      {vision ? (
        <Court label="コートを9分割した回答エリア">
          <path
            d="M108 5V283M212 5V283M5 98H315M5 190H315"
            stroke="#acc6e4"
            strokeDasharray="4 3"
            fill="none"
          />
          {cells.map(([x, y], i) => {
            const player = quiz.shown.indexOf(i) + 1
            const canSelect = !memorizing && !revealed
            const choose = () => select(i)
            return (
              <g
                key={i}
                aria-label={
                  canSelect
                    ? ['上', '中', '下'][Math.floor(i / 3)] + '段の' + ['左', '中央', '右'][i % 3]
                    : undefined
                }
                role={canSelect ? 'button' : undefined}
                tabIndex={canSelect ? 0 : undefined}
                style={canSelect ? { cursor: 'pointer' } : undefined}
                onClick={canSelect ? choose : undefined}
                onKeyDown={(e) => {
                  if (canSelect && (e.key === ' ' || e.key === 'Enter')) {
                    e.preventDefault()
                    choose()
                  }
                }}
              >
                <rect
                  x={x - 49}
                  y={y - 43}
                  width="98"
                  height="86"
                  rx="6"
                  fill={
                    revealed && correct === i
                      ? '#31d89b55'
                      : revealed && answer === i
                        ? '#ff526366'
                        : 'transparent'
                  }
                />
                {canSelect && <Dot point={[x, y]} team="target" label="?" size={16} />}
                {(memorizing || revealed) && player > 0 && (
                  <Dot
                    point={[x, y]}
                    team={revealed && i === correct ? 'success' : 'blue'}
                    label={String(player)}
                    size={18}
                  />
                )}
              </g>
            )
          })}
        </Court>
      ) : (
        <Court label="青い味方をタップしてパス">
          {revealed &&
            pass.targets.map(([x, y], i) => (
              <line
                key={i}
                x1={passer[0]}
                y1={passer[1]}
                x2={x}
                y2={y}
                stroke={i === correct ? '#c6ff39' : '#ff5263'}
                strokeWidth="2.7"
                strokeDasharray="6 5"
              />
            ))}
          <Dot point={passer} team="blue" label="1" size={16} />
          <Ball point={[177, 234]} />
          {pass.blockers.map((p, i) => (
            <Dot key={i} point={p} team="red" size={13} />
          ))}
          {pass.targets.map((p, i) => (
            <Dot
              key={i}
              point={p}
              team={revealed && i === correct ? 'success' : 'blue'}
              label={String(i + 2)}
              size={18}
              title={i + 2 + '番にパス'}
              choose={revealed ? undefined : () => select(i)}
            />
          ))}
        </Court>
      )}
      {revealed && (
        <>
          <div role="status" className="hliq-comment">
            <strong className="row">
              {answer === correct ? (
                <>
                  <Check size={18} />
                  正解！
                </>
              ) : answer === -1 ? (
                <>
                  <TimerReset size={19} />
                  時間切れ
                </>
              ) : (
                <>
                  <X size={18} />
                  惜しい！
                </>
              )}
            </strong>
            {vision
              ? '背番号 ' +
                quiz.number +
                ' は' +
                ['上', '中', '下'][Math.floor(correct / 3)] +
                '段の' +
                ['左', '中央', '右'][correct % 3] +
                'にいました。'
              : (answer !== correct && answer !== -1
                  ? '選んだ' + (answer + 2) + '番への直線上には守備がいます。'
                  : '') +
                (correct + 2) +
                '番への線だけが空いています。赤の点線は守備が途中でカットできるコースです。'}
          </div>
          <button className="btn primary" onClick={next}>
            {round === 5 ? '結果を見る' : '次の問題へ'}
            <ArrowRight size={18} />
          </button>
        </>
      )}
    </>
  )
}

function Dribble({ level, finish }: ChallengeProps) {
  const [sequence] = useState(() => dribbleSequence(level))
  const [index, setIndex] = useState(-3)
  const [score, setScore] = useState<number | null>(null)
  useEffect(() => {
    if (index === 10) return
    const timer = setTimeout(() => setIndex((n) => n + 1), index < 0 ? 1000 : dribbleMs[level])
    return () => clearTimeout(timer)
  }, [index, level])
  const move = dribbles[sequence[index]]
  if (index === 10)
    return (
      <>
        <h3>合図に合わせられた回数は？</h3>
        <span className="muted">カメラ判定はありません。自己申告で記録します。</span>
        <div className="hliq-count">
          {Array.from({ length: 11 }, (_, i) => (
            <button
              className="btn secondary"
              aria-pressed={score === i}
              onClick={() => setScore(i)}
              key={i}
            >
              {i}
            </button>
          ))}
        </div>
        <button
          className="btn primary"
          disabled={score === null}
          onClick={() => {
            if (score !== null) finish(score)
          }}
        >
          記録して結果を見る
        </button>
      </>
    )
  return (
    <div
      className="hliq-dribble"
      style={{ background: move?.color ?? 'var(--panel)', color: move ? '#0b1019' : 'var(--text)' }}
      role="status"
    >
      <span>{move ? index + 1 + ' / 10' : '準備'}</span>
      <b>{move ? move.icon : -index}</b>
      <strong>{move ? move.name : '周囲を確認しよう'}</strong>
    </div>
  )
}

export default function Games() {
  const [game, setGame] = useState<Game | null>(null)
  const [level, setLevel] = useState<Level>(0)
  const [active, setActive] = useState(false)
  const [result, setResult] = useState<GameResult | null>(null)
  const saved = useRef(false)
  const history =
    useLiveQuery(
      async () =>
        [...(await db.reactionRecords.toArray()), ...(await db.gameResults.toArray())].sort(
          (a, b) => b.at - a.at,
        ),
      [],
    ) ?? []
  const rows = history.filter(
    (r) => r.game === game && r.level === difficulties[level] && r.id !== result?.id,
  )
  const g = game ? games.indexOf(game) : 0
  const Icon = icons[g]
  const previous = rows.map((r) => r.score)
  const scores = result ? [result.score, ...previous] : previous
  const best = scores.length ? (g === 0 ? Math.min(...scores) : Math.max(...scores)) : undefined
  useEffect(() => {
    if (!active) return
    const stop = () => {
      if (document.hidden) {
        setActive(false)
        toast('画面を離れたためゲームを中断しました')
      }
    }
    document.addEventListener('visibilitychange', stop)
    return () => document.removeEventListener('visibilitychange', stop)
  }, [active])
  function reset() {
    setActive(false)
    setResult(null)
  }
  async function finish(score: number, times?: number[]) {
    if (!game || saved.current) return
    saved.current = true
    const entry: GameResult = {
      game,
      id: crypto.randomUUID(),
      at: Date.now(),
      times,
      level: difficulties[level],
      score,
      best: isRecord(game, score, previous),
    }
    setResult(entry)
    setActive(false)
    window.scrollTo(0, 0)
    try {
      await (g === 0 ? db.reactionRecords : db.gameResults).add(entry)
      await award('game')
    } catch {
      toast('ゲーム記録を保存できませんでした。端末の空き容量を確認してください。')
    }
  }
  if (!game)
    return (
      <div className="stack">
        <div className="hliq-pair">
          {games.map((name, i) => {
            const Symbol = icons[i]
            return (
              <button
                key={name}
                className="card hliq-game-card"
                onClick={() => {
                  setGame(name)
                  window.scrollTo(0, 0)
                }}
              >
                <span className="hliq-symbol" style={{ color: colors[i] }}>
                  <Symbol size={32} />
                </span>
                <span>
                  <strong className="hliq-display">{name}</strong>
                  <span className="muted">{subtitles[i]}</span>
                </span>
                <ChevronRight className="muted" size={20} />
              </button>
            )
          })}
        </div>
        <small className="muted">
          難易度ごとに自己ベストを記録します。結果はゲーム内の記録です。端末や操作環境にも左右されます。
        </small>
      </div>
    )
  return (
    <div className={'hliq-game-wrap stack' + (active ? ' hliq-playing' : '')}>
      <div className="hliq-between">
        <button
          className="hliq-back"
          onClick={() => {
            if (active || result) reset()
            else setGame(null)
          }}
        >
          <ArrowLeft size={18} />
          {active ? '中断する' : result ? '設定へ' : 'ゲーム一覧'}
        </button>
        {(active || result) && <span className="muted">{difficulties[level]}</span>}
      </div>
      <article className="card stack">
        <div className="row">
          <Icon color={colors[g]} size={25} />
          <h2 className="hliq-display">{game}</h2>
        </div>
        {active ? (
          g === 0 ? (
            <Reaction level={level} finish={finish} />
          ) : g === 3 ? (
            <Dribble level={level} finish={finish} />
          ) : (
            <CourtGame vision={g === 1} level={level} finish={finish} />
          )
        ) : (
          <>
            {result ? (
              <div className="hliq-end" role="status">
                <span className="eyebrow">
                  {result.best ? 'NEW BEST' : g === 0 ? 'AVERAGE' : 'RESULT'}
                </span>
                <div className="hliq-display">
                  {result.score}
                  <small>{units[g]}</small>
                </div>
                {result.times && <p className="muted">{result.times.join(' / ')} ms</p>}
                {g === 3 && <p>自己申告の記録</p>}
                {result.best && (
                  <strong>
                    <Award size={19} /> 自己ベスト更新！
                  </strong>
                )}
                {rows.length > 0 && (
                  <p>
                    前回 {rows[0].score}
                    {units[g]}（{result.score > rows[0].score ? '+' : ''}
                    {result.score - rows[0].score}
                    {g === 0 ? ' ms' : '回'}）
                  </p>
                )}
              </div>
            ) : (
              <>
                <p>{gameIntros[g]}</p>
                <div className="hliq-options">
                  {difficulties.map((name, i) => (
                    <button key={name} aria-pressed={level === i} onClick={() => setLevel(i as Level)}>
                      {name}
                    </button>
                  ))}
                </div>
                <p className="muted">{descriptions[g](level)}</p>
                {g === 3 && (
                  <>
                    <div className="hliq-options">
                      {dribbles.slice(0, level === 0 ? 2 : 3).map((move) => (
                        <div style={{ background: move.color }} key={move.name}>
                          <b>{move.icon}</b>
                          {move.name}
                        </div>
                      ))}
                    </div>
                    <div className="hliq-comment">
                      ボールが使える十分な広さを確保し、端末は手を離して見える位置に固定しましょう。人や物が近づいたら中断してください。
                    </div>
                  </>
                )}
              </>
            )}
            <button
              className="btn primary"
              onClick={() => {
                saved.current = false
                setResult(null)
                setActive(true)
                window.scrollTo(0, 0)
              }}
            >
              <Play size={18} />
              {result ? 'もう一度挑戦' : 'スタート'}
            </button>
            <div className="hliq-between">
              <span className="muted">自己ベスト・{difficulties[level]}</span>
              <b>{best === undefined ? '未計測' : best + units[g]}</b>
            </div>
            {rows.length > 0 && (
              <details className="hliq-history">
                <summary>過去の記録</summary>
                {rows.slice(0, 20).map((r) => (
                  <div key={r.id} className="hliq-between">
                    <span className="muted">{new Date(r.at).toLocaleString('ja-JP')}</span>
                    <b>
                      {r.score}
                      {units[g]}
                    </b>
                  </div>
                ))}
              </details>
            )}
          </>
        )}
      </article>
    </div>
  )
}
