import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useRef, useState } from 'react'
import { useReducedMotion, animate } from 'motion/react'
import {
  Area,
  AreaChart,
  ResponsiveContainer,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  RadarChart,
  PolarGrid,
  PolarAngleAxis,
  PolarRadiusAxis,
  Radar,
} from 'recharts'
import {
  dayKey,
  db,
  levelFor,
  offset,
  shotRate,
  streakOf,
  useUI,
  weekKey,
  type TrainingSession,
  type Profile,
} from '../database'
export function useStats() {
  const now = useUI((s) => s.now),
    today = dayKey(now),
    week = weekKey(now)
  const data = useLiveQuery(async () => {
    const [missions, train, analyses, shots, quiz, reactions, games, badges] = await Promise.all([
      db.missions.orderBy('at').reverse().toArray(),
      db.trainingSessions.orderBy('at').reverse().toArray(),
      db.formAnalyses.orderBy('at').reverse().toArray(),
      db.shotRecords.orderBy('at').reverse().toArray(),
      db.quizResults.orderBy('at').reverse().toArray(),
      db.reactionRecords.orderBy('at').reverse().toArray(),
      db.gameResults.orderBy('at').reverse().toArray(),
      db.achievements.toCollection().primaryKeys(),
    ])
    return { missions, train, analyses, shots, quiz, reactions, games, badges }
  }, [])
  if (!data) return
  const { missions, train, shots, quiz } = data
  const days = new Set(missions.map((x) => x.day))
  const daily = missions.filter((x) => x.day === today)
  const current = levelFor(missions.reduce((n, m) => n + m.xp, 0))
  return {
    ...data,
    ...current,
    now,
    daily,
    weekDays: new Set(missions.filter((m) => m.week === week).map((m) => m.day)).size,
    streak: streakOf(days, now),
    todaySeconds: total(train.filter((x) => dayKey(x.at) === today)),
    weekCount: new Set(train.filter((x) => weekKey(x.at) === week).map((x) => x.sessionId || x.id)).size,
    rate: shotRate(shots),
    seconds: total(train),
    accuracy: quiz.length
      ? Math.round((100 * quiz.filter((q) => q.correct).length) / quiz.length)
      : null,
  }
}
type Data = NonNullable<ReturnType<typeof useStats>>
const total = (a: TrainingSession[]) => a.reduce((t, x) => t + x.seconds, 0)
export function Count({ value }: { value: number }) {
  const ref = useRef<HTMLSpanElement>(null),
    reduce = useReducedMotion()
  useEffect(() => {
    if (reduce || !ref.current || !value) return
    const node = ref.current
    const ctrl = animate(0, value, {
      duration: 0.58,
      onUpdate: (n) => (node.textContent = String(Math.round(n))),
      onComplete: () => (node.textContent = String(value)),
    })
    return () => ctrl.stop()
  }, [value, reduce])
  return <span ref={ref}>{value}</span>
}
export function Level({ data: d }: { data: Data }) {
  return (
    <div className="level">
      <div className="lv-radial">
        <svg viewBox="0 0 100 100">
          <circle cx="50" cy="50" r="45" stroke="var(--line)" fill="none" strokeWidth="7" />
          <circle
            cx="50"
            cy="50"
            r="45"
            stroke="var(--lime)"
            fill="none"
            strokeLinecap={d.remaining === 100 ? 'butt' : 'round'}
            strokeWidth="7"
            strokeDasharray={2.8274 * (100 - d.remaining) + ' 284'}
            transform="rotate(-90 50 50)"
          />
        </svg>
        <div>
          <small>LV.</small>
          <Count value={d.level} />
        </div>
      </div>
      <div>
        <strong>{d.title}</strong>
        <p>
          次のレベルまで <b>{d.remaining} XP</b>
        </p>
      </div>
    </div>
  )
}
export function HistoryChart({ data: d, home = false }: { data: Data; home?: boolean }) {
  const [unit, setUnit] = useState(0)
  const month = (at: number) => dayKey(at).slice(0, 7)
  const key = [dayKey, weekKey, month][unit]
  const rows = Array.from({ length: unit === 2 ? 6 : 7 }, (_, i) => {
    const date = new Date(d.now)
    if (unit === 2) date.setDate(1)
    if (unit === 2) date.setMonth(date.getMonth() + i - 5)
    const k = key(offset(date.getTime(), (i - 6) * [1, 7, 0][unit]))
    return {
      date: unit === 2 ? Number(k.slice(-2)) + '月' : Number(k.slice(5, 7)) + '/' + Number(k.slice(-2)),
      分: Math.round(total(d.train.filter((x) => key(x.at) === k)) / 6) / 10,
    }
  })
  return (
    <section className="card stats-graph">
      <div className="row justify-between">
        <h2>
          練習時間 <small>分</small>
        </h2>
        {home ? (
          <span className="muted text-sm">直近7日間</span>
        ) : (
          <div className="seg">
            {['日別', '週別', '月別'].map((s, i) => (
              <button key={s} aria-pressed={unit === i} onClick={() => setUnit(i)}>
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="plot">
        <ResponsiveContainer width="100%" height={178} minWidth={1}>
          <AreaChart data={rows} margin={{ left: -22, right: 14, top: 10, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="4 6" />
            <XAxis
              dataKey="date"
              interval={0}
              tickLine={false}
              axisLine={false}
              tick={{ fill: 'var(--muted)', fontSize: 11 }}
            />
            <YAxis
              tickCount={4}
              allowDecimals={false}
              tickLine={false}
              axisLine={false}
              domain={[0, (max: number) => Math.max(3, Math.ceil(max))]}
              tick={{ fill: 'var(--muted)', fontSize: 11 }}
            />
            <Tooltip
              contentStyle={{ background: 'var(--card)', borderColor: 'var(--line)', borderRadius: 10 }}
            />
            <Area
              dataKey="分"
              isAnimationActive={false}
              type="monotone"
              stroke="var(--orange)"
              strokeWidth={3}
              fill="var(--orange)"
              fillOpacity={0.12}
              dot={{ r: 3, fill: 'var(--orange)' }}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      {!rows.some((x) => x.分 > 0) && (
        <p className="muted text-sm">この期間の練習記録はまだありません。</p>
      )}
    </section>
  )
}
export function RadarStats({ data: d, profile }: { data: Data; profile: Profile }) {
  const goals = ['シュート', 'ドリブル', 'ディフェンス', 'フットワーク', 'パス', '戦術理解']
  const rows = goals.map((topic) => {
    const minutes =
      total(d.train.filter((x) => x.category === topic && weekKey(x.at) === weekKey(d.now))) / 60
    return { topic, minutes, 達成率: Math.min(100, Math.round((minutes / profile.minutes) * 100)) }
  })
  return (
    <section className="card">
      <h2>今週の練習バランス</h2>
      <div className="plot">
        <ResponsiveContainer width="100%" height={220} minWidth={1}>
          <RadarChart data={rows} outerRadius="67%">
            <PolarGrid stroke="var(--line)" />
            <PolarAngleAxis dataKey="topic" tick={{ fill: 'var(--muted)', fontSize: 11 }} />
            <PolarRadiusAxis domain={[0, 100]} axisLine={false} tick={false} />
            <Radar
              dataKey="達成率"
              stroke="var(--blue)"
              fill="var(--blue)"
              fillOpacity={0.25}
              isAnimationActive={false}
            />
          </RadarChart>
        </ResponsiveContainer>
      </div>
      <details>
        <summary>グラフの見方</summary>
        <p className="muted text-sm">
          月曜からの各分野の練習時間を、登録した1日分の時間（{profile.minutes}
          分）に対する割合で表示します。外周は100%以上です。記録がない分野は中心に表示します。競技力の評価には使いません。
        </p>
        {rows.map((x) => (
          <p key={x.topic}>
            {x.topic}　{x.minutes ? x.minutes.toFixed(1) + '分' : '未記録'}
          </p>
        ))}
      </details>
    </section>
  )
}
