import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  BadgeCheck,
  ChartNoAxesCombined,
  ChevronRight,
  History,
  LockKeyhole,
  Medal,
  Settings,
  UserRound,
  Video,
} from 'lucide-react'
import { db, duration, fmtDate, badges, dailyCap } from '../database'
import { HistoryChart, Level, RadarStats, useStats } from '../components/Stats'
import { modes } from '../features/pose/math'
import './profile.css'
export default function ProfilePage() {
  const d = useStats(),
    profile = useLiveQuery(() => db.profiles.get('me'))
  const [limit, show] = useState(8)
  const { hash } = useLocation()
  useEffect(() => {
    if (hash === '#history' && d) document.getElementById('history')?.scrollIntoView()
  }, [hash, !!d, !!profile])
  if (!d || !profile) return null
  const info = [
    ['累計練習時間', duration(d.seconds)],
    ['総シュート本数', d.shots.length + ' 本'],
    ['シュート成功率', d.rate == null ? '未計測' : d.rate + '% / ' + d.shots.length + '本'],
    ['フォーム分析', d.analyses.length + ' 回'],
    ['クイズ正答率', d.accuracy == null ? '未計測' : d.accuracy + '% / ' + d.quiz.length + '問'],
    ['継続日数', d.streak + ' 日'],
  ]
  return (
    <div className="stack">
      <div className="row justify-between">
        <div>
          <p className="eyebrow">Player profile</p>
          <h1>プロフィール</h1>
        </div>
        <Link className="btn secondary" to="/settings">
          <Settings size={17} />
          編集・設定
        </Link>
      </div>
      <div className="card">
        <div className="identity">
          <div className="row">
            <i>
              <UserRound size={30} />
            </i>
            <div>
              <h2>{profile.nickname}</h2>
              <p className="muted">
                {profile.position === '未定' ? 'ポジション未定' : profile.position} ・{' '}
                {profile.hand === 'left' ? '左' : '右'}利き {profile.grade}
              </p>
            </div>
          </div>
          <Level data={d} />
        </div>
        <div className="profile-stats">
          {info.map(([label, value]) => (
            <div key={label}>
              <p>{label}</p>
              <b>{value}</b>
            </div>
          ))}
        </div>
        <details className="mt-4">
          <summary>レベル・継続日数の仕組み</summary>
          <p className="muted">
            レベルはアプリへの取り組みを示します。各活動のXPは1日1回、合計{dailyCap} XPまで。100
            XPごとにレベルアップします。復習と休養を含む連続利用日数を表示します。履歴を個別に消してもXPと実績は残ります。
          </p>
        </details>
      </div>
      <div className="profile-columns">
        <div className="stack">
          <HistoryChart data={d} />
          <section className="card stack" id="history">
            <h2 className="headline">
              <History />
              フォーム分析の履歴
            </h2>
            {d.analyses.length === 0 ? (
              <Link className="btn secondary" to="/scan">
                新しく分析する
                <ChevronRight size={16} />
              </Link>
            ) : (
              <p className="muted text-sm">
                記録を開くと、同じモード・利き手・方向の結果を選んで比較できます。
              </p>
            )}
            {d.analyses.slice(0, limit).map((a) => (
              <Link className="profile-history" to={'/scan?id=' + encodeURIComponent(a.id)} key={a.id}>
                <ChartNoAxesCombined />
                <span>
                  {modes[a.mode]}
                  <small>
                    {fmtDate(a.at)} ・ {a.direction === 'side' ? '真横' : '正面'} ・{' '}
                    {a.hand === 'right' ? '右' : '左'}利き
                  </small>
                </span>
                {a.video && <Video size={18} />}
                <ChevronRight size={16} />
              </Link>
            ))}
            {limit < d.analyses.length && (
              <button className="btn" onClick={() => show(limit + 10)}>
                さらに表示
              </button>
            )}
          </section>
        </div>
        <div className="stack">
          <RadarStats data={d} profile={profile} />
          <section className="card">
            <h2 className="headline">
              <Medal />
              実績　{d.badges.length} / {Object.keys(badges).length}
            </h2>
            <div className="badges">
              {Object.entries(badges).map(([id, name]) => {
                const earned = d.badges.includes(id)
                return (
                  <span key={id} className={earned ? 'earned' : ''}>
                    {earned ? <BadgeCheck size={19} /> : <LockKeyhole size={15} />}
                    {name}
                  </span>
                )
              })}
            </div>
          </section>
        </div>
      </div>
      <Link className="btn secondary" to="/settings#data">
        練習履歴・データの書き出し
        <ChevronRight size={16} />
      </Link>
    </div>
  )
}
