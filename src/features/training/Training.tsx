import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  ArrowRight,
  Check,
  ChevronRight,
  Clock3,
  Crosshair,
  ListFilter,
  Pause,
  Play,
  RefreshCw,
  SkipForward,
  Timer as TimerIcon,
  Users,
  X,
} from 'lucide-react'
import { award, db, toast, type TrainingSession } from '../../database'
import { categories, drills, levels, type Drill } from './data'
import {
  advance,
  begin,
  clock,
  lengths,
  makePlan,
  pause,
  restMs,
  timeOnDrill,
  type PlanOptions,
  type Timer,
} from './planner'
import { Diagram, Instruction } from './Diagram'
import './training.css'

function gear(d: Drill) {
  return d.hoop ? 'ボール・リング' : d.ball ? 'ボール' : '道具なし'
}

function info(d: Drill) {
  return [d.level, d.players + '人〜', gear(d)].join(' ・ ')
}

function DrillRow({ d, open, order }: { d: Drill; open: () => void; order?: number }) {
  return (
    <button className="hl-drill-row" onClick={open}>
      {order === undefined ? (
        <Diagram drill={d} mini />
      ) : (
        <span className="hl-order">{String(order + 1).padStart(2, '0')}</span>
      )}
      <span className="hl-row-copy">
        <strong>{d.name}</strong>
        <small>
          {order === undefined ? d.category + ' ・ ' : ''}
          {info(d)}
        </small>
      </span>
      <span className="hl-duration">{d.minutes}分</span>
      <ChevronRight size={18} className="muted" />
    </button>
  )
}

function DrillDetails({ drill, close, start }: { drill: Drill; close: () => void; start: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="hl-drill-dialog"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      aria-labelledby="hl-detail-title"
    >
      <header>
        <div>
          <p className="eyebrow">
            {drill.category} ・ {drill.minutes}分
          </p>
          <h2 id="hl-detail-title">{drill.name}</h2>
          <p className="muted">{info(drill)}</p>
        </div>
        <button aria-label="閉じる" className="hl-cross" onClick={close}>
          <X size={21} />
        </button>
      </header>
      <Instruction drill={drill} />
      <footer>
        <button className="btn secondary" onClick={close}>
          戻る
        </button>
        <button className="btn primary" onClick={start}>
          <Play size={18} fill="currentColor" />
          この練習を始める
        </button>
      </footer>
    </dialog>
  )
}

function Builder({
  initialMinutes,
  focus,
  open,
  run,
}: {
  initialMinutes: number
  focus: string
  open: (id: string) => void
  run: (drills: Drill[]) => void
}) {
  const [options, setOptions] = useState<PlanOptions>({
    minutes: lengths.find((n) => n === initialMinutes) ?? 15,
    players: 1,
    ball: true,
    hoop: true,
    focus: categories.find((c) => c === focus) ?? '',
  })
  const [seed, setSeed] = useState(0)
  const plan = useMemo(() => makePlan(options, seed), [options, seed])
  const matches = (id: string) =>
    drills.some(
      (d) =>
        d.category === id &&
        d.players <= options.players &&
        d.minutes <= options.minutes &&
        (!d.hoop || options.hoop) &&
        (!d.ball || options.ball),
    )
  const noMatch = options.focus && !matches(options.focus)
  const canChange = drills.some((_, i) => {
    const other = makePlan(options, seed + i + 1)
    return other.some((d, k) => d.id !== plan[k]?.id)
  })
  function switchPlan() {
    for (let i = seed + 1; i <= seed + drills.length; i++) {
      if (makePlan(options, i).some((d, k) => d.id !== plan[k]?.id)) {
        setSeed(i)
        break
      }
    }
  }
  return (
    <div className="hl-plan-grid">
      <section className="card hl-choices">
        <h2>練習条件</h2>
        <fieldset>
          <legend>
            練習時間 <small>休憩を除く</small>
          </legend>
          <div className="hl-segment">
            {lengths.map((n) => (
              <button
                key={n}
                aria-pressed={options.minutes === n}
                onClick={() => setOptions({ ...options, minutes: n })}
              >
                {n}分
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>参加人数</legend>
          <div className="hl-segment">
            {['1人', '2人', 'チーム'].map((label, i) => (
              <button
                key={label}
                aria-pressed={Math.min(3, options.players) === i + 1}
                onClick={() => setOptions({ ...options, players: i + 1 })}
              >
                {label}
              </button>
            ))}
          </div>
          {options.players >= 3 && (
            <select
              aria-label="チームの人数"
              value={options.players}
              onChange={(e) => setOptions({ ...options, players: Number(e.target.value) })}
            >
              {[3, 4, 5, 6].map((n) => (
                <option value={n} key={n}>
                  {n}人{n === 6 ? '以上' : ''}
                </option>
              ))}
            </select>
          )}
        </fieldset>
        <fieldset>
          <legend>使える道具</legend>
          <div className="hl-gear">
            {(['ball', 'hoop'] as const).map((key) => (
              <button
                key={key}
                aria-pressed={options[key]}
                onClick={() => setOptions({ ...options, [key]: !options[key] })}
              >
                <span>{options[key] && <Check size={14} strokeWidth={3} />}</span>
                {key === 'ball' ? 'ボール' : 'リング'}
                {options[key] ? 'あり' : 'なし'}
              </button>
            ))}
          </div>
        </fieldset>
        <label>
          重点項目
          <select
            value={options.focus}
            onChange={(e) => setOptions({ ...options, focus: e.target.value as PlanOptions['focus'] })}
          >
            <option value="">おまかせ</option>
            {categories.map((c) => (
              <option value={c} key={c} disabled={!matches(c)}>
                {c}
                {matches(c) ? '' : '（条件外）'}
              </option>
            ))}
          </select>
        </label>
        {noMatch && (
          <p className="hl-warning">
            この条件で「{options.focus}」の練習はありません。他の種目を表示しています。
          </p>
        )}
      </section>
      <section className="card hl-generated">
        <div className="hl-plan-head">
          <div>
            <p className="eyebrow">TODAY’S PLAN</p>
            <h2>今日のメニュー</h2>
          </div>
          <div>
            <b>{options.minutes}</b> 分
          </div>
        </div>
        <div className="hl-plan-actions">
          <p>
            {plan.length}種目{plan.length > 1 && ' ・ 種目間の休憩 30秒'}
          </p>
          {canChange && (
            <button onClick={switchPlan}>
              <RefreshCw size={15} />
              組み替える
            </button>
          )}
        </div>
        <div className="hl-plan-list" aria-live="polite">
          {plan.map((d, i) => (
            <DrillRow key={i} d={d} open={() => open(d.id)} order={i} />
          ))}
        </div>
        <p className="hl-small">
          種目をタップして手順を確認できます。体調に合わせて無理なく行いましょう。
        </p>
        <button className="btn primary hl-full" onClick={() => run(plan)}>
          <Play size={18} fill="currentColor" />
          練習を始める
        </button>
      </section>
    </div>
  )
}

function Catalog({ open }: { open: (id: string) => void }) {
  const [category, setCategory] = useState('')
  const [level, setLevel] = useState('')
  const shown = drills.filter(
    (d) => (!category || category === d.category) && (!level || level === d.level),
  )
  return (
    <div className="card hl-catalog">
      <div className="hl-filters">
        <ListFilter size={20} className="muted" />
        <select aria-label="カテゴリ" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">全カテゴリ</option>
          {categories.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <select aria-label="難易度" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">全難易度</option>
          {levels.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
        <span>{shown.length}件</span>
      </div>
      <div className="hl-catalog-grid">
        {shown.map((d) => (
          <DrillRow key={d.id} d={d} open={() => open(d.id)} />
        ))}
      </div>
      {!shown.length && (
        <p className="hl-small">該当する練習がありません。難易度やカテゴリを変えてください。</p>
      )}
    </div>
  )
}

function Session({ session }: { session: Timer }) {
  const [now, setNow] = useState(() => Date.now())
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const plan = useMemo(() => session.ids.map((id) => drills.find((d) => d.id === id)!), [session.ids])
  const d = plan[session.index]
  const rest = session.restUntil
  const running = session.started !== null
  const spent = d ? timeOnDrill(session, d, now) : 0
  const elapsed = session.spent.reduce((s, v, i) => s + (i === session.index ? spent : v), 0)
  const remaining = rest === null ? (d?.minutes ?? 0) * 60_000 - spent : Math.max(0, rest - now)
  const progress = 1 - remaining / (rest !== null ? restMs : (d?.minutes ?? 1) * 60_000)

  useEffect(() => {
    setNow(Date.now())
    if (!running && rest === null) return
    const id = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(id)
  }, [running, rest, session.index])

  async function put(t: Timer) {
    try {
      await db.trainingTimer.put(t)
    } catch {
      toast('タイマーを保存できません。空き容量をご確認ください。')
    }
  }

  useEffect(() => {
    if (d && remaining <= 0 && (running || rest !== null)) {
      void put(advance(session, d, Date.now()))
    }
  }, [remaining, d, running, rest, session])

  async function finish(save: boolean) {
    if (busy) return
    setBusy(true)
    const at = Date.now()
    const records: TrainingSession[] = plan.flatMap((drill, i) => {
      const seconds = Math.floor((session.spent[i] ?? 0) / 1000)
      return seconds
        ? [
            {
              id: session.id + '-' + i,
              at,
              sessionId: session.id,
              category: drill.category,
              seconds,
              completed: seconds >= drill.minutes * 60,
              name: drill.name,
              drillIds: [drill.id],
            },
          ]
        : []
    })
    try {
      await db.transaction('rw', db.trainingTimer, db.trainingSessions, async () => {
        if (save && records.length) await db.trainingSessions.bulkPut(records)
        await db.trainingTimer.delete(session.id)
      })
      if (save && records.length) {
        toast('練習を記録しました')
        try {
          await award('training')
        } catch {
          toast('練習を保存しました。XPの更新はできませんでした。')
        }
      } else toast('タイマーを終了しました')
      window.scrollTo(0, 0)
    } catch {
      setBusy(false)
      toast('保存できませんでした。端末の空き容量をご確認ください。')
    }
  }

  if (!d || confirm)
    return (
      <section className="card hl-summary">
        <p className="eyebrow">{confirm ? 'END SESSION' : 'SESSION REPORT'}</p>
        <h2>{confirm ? '練習を終了しますか？' : '練習おつかれさま！'}</h2>
        <b className="hl-clock">{clock(Math.floor(elapsed / 1000) * 1000)}</b>
        <p className="hl-small">休憩を除いた実施時間</p>
        {plan.map((item, i) => (
          <div className="hl-result-item" key={i}>
            <span>{item.name}</span>
            <span>{clock(Math.floor(session.spent[i]! / 1000) * 1000)}</span>
          </div>
        ))}
        <div className="stack">
          {elapsed >= 1000 && (
            <button className="btn primary" disabled={busy} onClick={() => finish(true)}>
              <Check size={18} />
              記録して終了
            </button>
          )}
          {confirm && (
            <button className="btn secondary" disabled={busy} onClick={() => setConfirm(false)}>
              タイマーに戻る
            </button>
          )}
          <button className="hl-text-btn" disabled={busy} onClick={() => finish(false)}>
            記録せずに終了
          </button>
        </div>
      </section>
    )

  const next = plan[session.index + 1]
  return (
    <div className="hl-plan-grid hl-active-session">
      <section className="card hl-timer">
        <p className="eyebrow">
          {rest ? 'REST' : 'SESSION'} ・ {session.index + 1} / {plan.length}
        </p>
        <h2>{rest ? '休憩タイム' : d.name}</h2>
        <div className="hl-clock-face">
          <svg viewBox="0 0 180 180" aria-hidden="true">
            <circle fill="none" stroke="var(--panel)" strokeWidth="8" r="82" cx="90" cy="90" />
            <circle
              fill="none"
              stroke={rest ? 'var(--blue)' : 'var(--orange)'}
              strokeWidth="8"
              r="82"
              cx="90"
              cy="90"
              pathLength="100"
              strokeLinecap="round"
              strokeDasharray={Math.max(0, 100 - progress * 100) + ' 100'}
            />
          </svg>
          <span className="hl-clock" role="timer">
            {clock(remaining)}
          </span>
          <small>
            {rest ? '休憩後は手動で再開' : running ? '練習中' : spent ? '一時停止' : '準備中'}
          </small>
        </div>
        <div className="stack">
          {rest ? (
            <button
              className="btn primary"
              onClick={() => put({ ...session, restUntil: null, started: Date.now() })}
            >
              <Play size={17} fill="currentColor" />
              休憩を終えて開始
            </button>
          ) : (
            <button
              className="btn primary"
              onClick={() =>
                put(running ? pause(session, d, Date.now()) : { ...session, started: Date.now() })
              }
            >
              {running ? (
                <>
                  <Pause size={18} fill="currentColor" />
                  一時停止
                </>
              ) : (
                <>
                  <Play size={18} fill="currentColor" />
                  {spent ? '再開する' : '開始する'}
                </>
              )}
            </button>
          )}
          {!rest && (
            <div className="hl-timer-actions">
              <button
                className="btn secondary"
                onClick={() => put({ ...pause(session, d, Date.now()), restUntil: Date.now() + restMs })}
              >
                <Clock3 size={16} />
                30秒休憩
              </button>
              {next && (
                <button
                  className="btn secondary"
                  onClick={() => put(advance(session, d, Date.now(), true))}
                >
                  <SkipForward size={16} />
                  次の練習へ
                </button>
              )}
            </div>
          )}
          <button
            className="hl-text-btn"
            onClick={async () => {
              await put(pause(session, d, Date.now()))
              setConfirm(true)
            }}
          >
            途中で終了
          </button>
        </div>
        {(rest || next) && (
          <p className="hl-upcoming">
            {rest ? '休憩後' : '次の練習'}　{rest ? d.name : next?.name}
          </p>
        )}
      </section>
      <section className="card">
        <p className="eyebrow">
          {d.category} ・ {d.minutes}分
        </p>
        <h2>{d.name}</h2>
        <p className="hl-small">{info(d)}</p>
        <Instruction drill={d} />
      </section>
    </div>
  )
}

export default function Training() {
  const [query, setQuery] = useSearchParams()
  const state = useLiveQuery(
    async () => ({
      timer: await db.trainingTimer.toCollection().first(),
      profile: await db.profiles.get('me'),
    }),
    [],
  )
  const timer = state?.timer
  const details = drills.find((d) => d.id === query.get('drill'))
  const isLibrary = query.get('view') === 'library'
  const initialMinutes = Number(query.get('minutes') ?? state?.profile?.minutes)
  const starting = useRef(false)
  function choose(id?: string) {
    const params = new URLSearchParams(query)
    if (id) params.set('drill', id)
    else params.delete('drill')
    setQuery(params, { replace: true, preventScrollReset: true })
  }
  async function run(plan: Drill[]) {
    if (starting.current) return
    starting.current = true
    try {
      await db.transaction('rw', db.trainingTimer, async () => {
        if (!(await db.trainingTimer.count()))
          await db.trainingTimer.add(begin(plan, crypto.randomUUID(), Date.now()))
      })
      if (details) choose()
      window.scrollTo(0, 0)
    } catch {
      toast('練習を開始できません。端末の空き容量をご確認ください。')
    } finally {
      starting.current = false
    }
  }
  return (
    <div className="stack hl-training">
      <header className="hl-page-head">
        <div>
          <p className="eyebrow">TRAINING</p>
          <h1>トレーニング</h1>
        </div>
        <Link to="/shots" className="hl-shot-link">
          <Crosshair size={22} />
          <span>シュートマップ</span>
          <ArrowRight size={18} />
        </Link>
      </header>
      {timer ? (
        <Session session={timer} />
      ) : (
        state && (
          <>
            <nav className="hl-tabs" aria-label="練習の選び方">
              <button aria-pressed={!isLibrary} onClick={() => setQuery({})}>
                <TimerIcon size={18} />
                メニュー作成
              </button>
              <button aria-pressed={isLibrary} onClick={() => setQuery({ view: 'library' })}>
                <Users size={18} />
                練習一覧 <span>{drills.length}</span>
              </button>
            </nav>
            {isLibrary ? (
              <Catalog open={choose} />
            ) : (
              <Builder
                initialMinutes={initialMinutes}
                focus={state.profile?.weakness ?? ''}
                open={choose}
                run={run}
              />
            )}
            {details && (
              <DrillDetails drill={details} close={() => choose()} start={() => run([details])} />
            )}
          </>
        )
      )}
    </div>
  )
}
