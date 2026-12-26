import {
  ArrowUpRight,
  ChevronRight,
  ScanLine,
  Activity,
  Timer,
  CalendarDays,
  Crosshair,
  Flame,
  Check,
  ListChecks,
  HeartPulse,
  Moon,
  Lightbulb,
  MessagesSquare,
  Play,
  Target,
  Clock3,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  type Analysis,
  type CachedFeedback,
  type Profile,
  db,
  award,
  type EventName,
  points,
} from '../database'
import { coachKey } from '../coachFacts'
import { inputSchema } from '../coachSchema'
import { packageStats } from '../components/Coach'
import { Count, HistoryChart, Level, useStats } from '../components/Stats'
import { drills } from '../features/training/data'
import { goals } from '../components/Registration'
import { modes, metricInfo } from '../features/pose/math'
import { previousAnalysis, reviewShot } from '../features/pose/comparison'
import { guidance } from '../features/pose/guidance'
const tips = [
  'ゴールに近い側の足で踏み切るなど、レイアップには複数のステップがあります。左右の違いを観察してみよう。',
  'パスの前に味方の胸だけでなく、ディフェンスの手の位置も見てみよう。',
  'フリースローでは毎回の準備動作も記録できます。ボールをつく回数を比べてみよう。',
  'シュート成功率が同じでも試投数で意味は変わります。成功数と本数を一緒に見よう。',
  'ディフェンスの映像は正面から見ると、足幅と左右の肩の高さを比べやすくなります。',
  'シュートを横から撮るときは、利き手側にカメラを置くと肘が隠れにくくなります。',
  'パスを出した後に空いたスペースへ走り、もう一度パスを受ける動きはギブアンドゴーと呼ばれます。',
]
const missions: [EventName, string, string][] = [
  ['training', '練習を記録する', '/training'],
  ['scan', 'フォームを分析する', '/scan'],
  ['quiz', 'バスケIQに挑戦する', '/learn/quiz'],
]
export function matchesHomeFeedback(saved: Pick<CachedFeedback, 'id' | 'key'>, analyses: Analysis[]) {
  const latest = analyses[0]
  if (!latest || saved.id !== latest.id) return false
  // Deleting an earlier recording can change the comparison without changing the latest ID.
  const input = packageStats(latest, previousAnalysis(latest, analyses))
  return saved.key === coachKey(input) && inputSchema.safeParse(input).success
}

export default function Home({ profile }: { profile: Profile }) {
  const d = useStats(),
    latest = d?.analyses[0] && reviewShot(d.analyses[0])
  const saved = useLiveQuery(() => (latest ? db.aiFeedback.get(latest.id) : undefined), [latest?.id])
  if (!d) return null
  const ai = saved && matchesHomeFeedback(saved, d.analyses) ? saved : null
  const done = (event: EventName) =>
    d.daily.some((x) => x.event === event || (event === 'quiz' && x.event === 'review'))
  const drill =
    drills.find(
      (x) =>
        x.id === ['spot', 'free', 'slide', 'pound', 'scan'][goals.indexOf(profile.goal)] &&
        x.minutes <= profile.minutes,
    ) ??
    drills.find((x) => x.category === profile.weakness && x.minutes <= profile.minutes) ??
    drills[0]
  const info = latest ? Object.entries(latest.metrics).slice(0, 3) : []
  const stats = [
    { text: '継続日数', value: d.streak, unit: '日', icon: Flame, color: 'orange' },
    {
      text: '今日の練習',
      value: Math.floor(d.todaySeconds / 60),
      unit: '分',
      icon: Timer,
      color: 'lime',
    },
    { text: '今週の練習', value: d.weekCount, unit: '回', icon: CalendarDays, color: 'blue' },
    {
      text: 'シュート成功率',
      value: d.rate,
      unit: d.rate === null ? '未計測' : '% / ' + d.shots.length + '本',
      icon: Crosshair,
      color: 'success',
    },
  ]
  return (
    <div className="dashboard">
      <div className="banner">
        <div className="banner-copy">
          <div className="sport">
            <i />
            SPORT × TECH
          </div>
          <h1>
            {profile.nickname}さん、
            <br />
            今日も始めよう<span>。</span>
          </h1>
          <div className="banner-actions">
            <Link className="btn primary" to="/scan">
              <ScanLine size={19} />
              フォームを分析する
            </Link>
            <Link className="btn secondary" to="/training">
              <Play size={17} fill="currentColor" />
              今日の練習を始める
            </Link>
          </div>
        </div>
      </div>
      <div className="stats-row card">
        {stats.map(({ text, value, unit, icon: Icon, color }) => (
          <Link to={color === 'success' ? '/shots' : '/profile'} key={text}>
            <span>
              <Icon size={19} color={'var(--' + color + ')'} />
              {text}
            </span>
            <strong>
              {value === null ? '—' : <Count value={value} />}
              <small>{unit}</small>
            </strong>
          </Link>
        ))}
      </div>
      <div className="dashboard-columns">
        <div className="stack">
          <section className="card stack">
            <div className="row justify-between">
              <h2 className="headline">
                <Activity />
                最近のフォーム分析
              </h2>
              <Link to="/profile#history" className="small-link">
                履歴
                <ChevronRight size={16} />
              </Link>
            </div>
            {latest ? (
              <Link className="analysis-link" to={'/scan?id=' + encodeURIComponent(latest.id)}>
                <div className="row justify-between">
                  {modes[latest.mode]}
                  <ArrowUpRight size={20} />
                </div>
                <div className="analysis-metrics">
                  {info.map(([key, value]) => {
                    const m = metricInfo(key, latest.hand)
                    return (
                      <div key={key}>
                        <p>{m.label}</p>
                        <strong>
                          {value}
                          {m.unit}
                        </strong>
                      </div>
                    )
                  })}
                </div>
              </Link>
            ) : (
              <Link className="start-scan" to="/scan">
                <ScanLine size={32} />
                <span>
                  最初のフォームを記録しよう<small>写真・動画から関節の角度をチェック</small>
                </span>
                <ChevronRight size={18} />
              </Link>
            )}
            <div className="coach-note">
              <div className="row">
                <MessagesSquare size={18} />
                <b>{ai ? 'AIコーチ · Groq' : 'ローカルアドバイス'}</b>
              </div>
              <p>
                {ai?.feedback.nextGoal ??
                  (latest ? guidance(latest, latest.detail?.kind === 'video').advice : undefined) ??
                  'シュートは利き手側の真横から撮ってみよう。肘と膝が見えるよう、頭から足先まで画面に入れてください。'}
              </p>
            </div>
          </section>
          <HistoryChart home data={d} />
          <section className="card">
            <h3 className="headline">
              <Lightbulb />
              今日のバスケ豆知識
            </h3>
            <p className="mt-3 muted">{tips[new Date(d.now).getDay()]}</p>
          </section>
        </div>
        <div className="stack">
          <section className="card">
            <Level data={d} />
            <div className="mission-title">
              <h2 className="headline">
                <ListChecks />
                今日のミッション
              </h2>
              <span>{missions.filter(([id]) => done(id)).length} / 3</span>
            </div>
            {missions.map(([id, title, path]) => (
              <Link key={id} to={path} className={'mission' + (done(id) ? ' complete' : '')}>
                <i>{done(id) && <Check size={14} />}</i>
                {title}
                <b>+{points[id]} XP</b>
              </Link>
            ))}
            <div className="weekly">
              今週は3日活動を記録しよう <b>{Math.min(3, d.weekDays)} / 3日</b>
            </div>
            <div className="recovery">
              <button disabled={done('check')} onClick={() => award('check')}>
                <HeartPulse size={17} />
                {done('check') ? '体調確認済み' : '体調を確認した'}
              </button>
              <button disabled={done('rest')} onClick={() => award('rest')}>
                <Moon size={16} />
                {done('rest') ? '休養を記録済み' : '休養日を記録'}
              </button>
            </div>
          </section>
          <Link className="card rec" to={'/training?drill=' + drill.id}>
            <h2 className="headline">
              <Target />
              おすすめの練習
              <ChevronRight />
            </h2>
            <h3>{drill.name}</h3>
            <p>{drill.purpose}</p>
            <div className="row mt-4">
              <Clock3 size={16} />
              {drill.minutes}分　{drill.level}
            </div>
          </Link>
        </div>
      </div>
    </div>
  )
}
