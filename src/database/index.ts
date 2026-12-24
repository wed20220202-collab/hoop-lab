import Dexie, { type Table } from 'dexie'
import { create } from 'zustand'
import type { Options, PoseDetail } from '../features/pose/math'
import type { Feedback } from '../coachSchema'

export type Entry = { id: string; at: number }
export interface Profile {
  id: 'me'
  nickname: string
  grade: string
  experience: string
  position: string
  hand: 'left' | 'right'
  strength: string
  weakness: string
  goal: string
  minutes: number
}
export const guest: Profile = {
  id: 'me',
  nickname: 'ゲスト',
  grade: '',
  experience: '未設定',
  position: '未定',
  hand: 'right',
  strength: '未設定',
  weakness: '未設定',
  goal: '未設定',
  minutes: 10,
}
export interface Settings {
  id: 'app'
  theme: 'dark' | 'light'
  ai: boolean
}
export const defaults: Settings = { id: 'app', theme: 'dark', ai: false }
export interface TrainingSession extends Entry {
  name: string
  category: string
  seconds: number
  completed: boolean
  drillIds: string[]
  sessionId?: string
}
export interface ShotRecord extends Entry {
  x: number
  y: number
  made: boolean
  type: string
  context: string
  area: string
}
export interface Analysis extends Options, Entry {
  metrics: Record<string, number>
  confidence: number
  advice: string
  detail?: PoseDetail
  video?: Blob
}
export interface GameResult extends Entry {
  game: string
  level: string
  score: number
  best: boolean
  times?: number[]
}
export interface QuizResult extends Entry {
  questionId: string
  category: string
  correct: boolean
  review: boolean
}
export interface Tactic extends Entry {
  name: string
  data: unknown
}
export type Timer = {
  id: string
  ids: string[]
  index: number
  spent: number[]
  started: number | null
  restUntil: number | null
}
export const points = {
  training: 25,
  shots: 15,
  scan: 20,
  compare: 10,
  quiz: 10,
  review: 15,
  game: 10,
  tactics: 10,
  rest: 15,
  check: 5,
  weekly: 20,
}
export type EventName = keyof typeof points
export interface Mission extends Entry {
  day: string
  week: string
  event: EventName
  xp: number
}
export interface CachedFeedback extends Entry {
  feedback: Feedback
  key: string
}
class LocalDB extends Dexie {
  profiles!: Table<Profile, string>
  trainingSessions!: Table<TrainingSession, string>
  formAnalyses!: Table<Analysis, string>
  shotRecords!: Table<ShotRecord, string>
  quizResults!: Table<QuizResult, string>
  reactionRecords!: Table<GameResult, string>
  gameResults!: Table<GameResult, string>
  achievements!: Table<Entry, string>
  missions!: Table<Mission, string>
  tactics!: Table<Tactic, string>
  settings!: Table<Settings, string>
  aiFeedback!: Table<CachedFeedback, string>
  trainingTimer!: Table<Timer, string>
  constructor() {
    super('HoopLab')
    this.version(1).stores({
      profiles: 'id',
      trainingSessions: 'id,at,category',
      formAnalyses: 'id,at,mode',
      shotRecords: 'id,at,area',
      quizResults: 'id,at,questionId',
      reactionRecords: 'id,at',
      gameResults: 'id,at,game',
      achievements: 'id,at',
      missions: 'id,at,day,event',
      tactics: 'id,at',
      settings: 'id',
      aiFeedback: 'id,at',
    })
    this.version(2)
      .stores({ missions: 'id,at,day,week,event', trainingTimer: 'id', aiFeedback: 'id,at,key' })
      .upgrade(async (tx) => {
        await tx
          .table('missions')
          .toCollection()
          .modify((m) => {
            m.week = weekKey(m.at)
          })
        await tx.table('aiFeedback').clear()
      })
  }
}
export const db = new LocalDB()
export const useUI = create<{ message: string; level: number; now: number }>(() => ({
  message: '',
  level: 0,
  now: Date.now(),
}))
let timer: ReturnType<typeof setTimeout>
export function toast(message: string) {
  clearTimeout(timer)
  useUI.setState({ message })
  timer = setTimeout(() => useUI.setState({ message: '' }), 3900)
}
export function storageError(e: unknown) {
  const s = String(e)
  toast(
    /quota|disk full/i.test(s)
      ? '空き容量が不足しています。設定から保存動画を削除してください。'
      : '保存できませんでした。ブラウザの保存設定と空き容量を確認してください。',
  )
}
export function dayKey(at: number) {
  const d = new Date(at)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export function offset(at: number, days: number) {
  const d = new Date(at)
  d.setDate(d.getDate() + days)
  return d.getTime()
}
export function weekKey(at: number) {
  return dayKey(offset(at, -((new Date(at).getDay() + 6) % 7)))
}
export const dailyCap = 80
export function xpFor(event: EventName, used: number) {
  return Math.max(0, Math.min(points[event], dailyCap - used))
}
export const titles = [
  'ROOKIE',
  'CHALLENGER',
  'PLAYMAKER',
  'SHOOTER',
  'ALL-ROUNDER',
  'ACE',
  'MVP',
  'LEGEND',
]
export function levelFor(xp: number) {
  const level = 1 + Math.floor(xp / 100)
  return { level, remaining: 100 - (xp % 100), title: titles[Math.min(7, Math.floor((level - 1) / 2))] }
}
export function streakOf(days: Set<string>, at: number) {
  let n = 0
  let t = days.has(dayKey(at)) ? at : offset(at, -1)
  while (days.has(dayKey(t))) {
    n++
    t = offset(t, -1)
  }
  return n
}
export const badges = {
  scan: '初めてのフォーム分析',
  hundred: 'シュートを100本記録',
  iq: 'クイズに10問正解',
  week: '練習を7日間記録',
  best: '自己ベストを更新',
  review: '苦手な問題を復習',
  compare: 'フォームを比較',
  rest: '休養日を記録',
  weekly: '週間ミッションを達成',
}
export async function award(event: EventName, at = Date.now()) {
  const day = dayKey(at),
    week = weekKey(at)
  try {
    const summary = await db.transaction(
      'rw',
      [db.missions, db.achievements, db.shotRecords, db.quizResults, db.gameResults, db.reactionRecords],
      async () => {
        const all = await db.missions.toArray(),
          xp = all.reduce((n, x) => n + x.xp, 0)
        let gained = 0
        async function add(ev: EventName) {
          const id = (ev === 'weekly' ? week : day) + '/' + ev
          if (all.some((x) => x.id === id)) return
          const value = xpFor(
            ev,
            all.filter((x) => x.day === day).reduce((n, x) => n + x.xp, 0),
          )
          const m = { id, at, day, week, event: ev, xp: value }
          all.push(m)
          await db.missions.add(m)
          gained += value
        }
        await add(event)
        if (new Set(all.filter((m) => m.week === week).map((m) => m.day)).size >= 3) await add('weekly')
        const unlocked: string[] = []
        async function unlock(id: keyof typeof badges, eligible: boolean) {
          if (eligible && !(await db.achievements.get(id))) {
            await db.achievements.add({ id, at })
            unlocked.push(badges[id])
          }
        }
        for (const id of ['review', 'rest', 'scan', 'compare', 'weekly'] as const)
          await unlock(
            id,
            all.some((m) => m.event === id),
          )
        if (event === 'shots') await unlock('hundred', (await db.shotRecords.count()) >= 100)
        if (event === 'training')
          await unlock('week', all.filter((x) => x.event === 'training').length >= 7)
        if (event === 'quiz' || event === 'review')
          await unlock('iq', (await db.quizResults.filter((q) => q.correct).count()) >= 10)
        if (event === 'game')
          await unlock(
            'best',
            !!(
              (await db.gameResults.filter((g) => g.best).first()) ||
              (await db.reactionRecords.filter((g) => g.best).first())
            ),
          )
        return { unlocked, gained, xp }
      },
    )
    const { gained, xp, unlocked } = summary
    if (gained || unlocked.length)
      toast(
        [unlocked.length ? '実績解除　' + unlocked.join('・') : '', gained ? '+' + gained + ' XP' : '']
          .filter(Boolean)
          .join('　'),
      )
    if (levelFor(xp + gained).level > levelFor(xp).level)
      useUI.setState({ level: levelFor(xp + gained).level })
  } catch (e) {
    storageError(e)
  }
}
export const shotRate = (list: { made: boolean }[]) =>
  list.length ? Math.round((1000 * list.filter((x) => x.made).length) / list.length) / 10 : null
export const fmtDate = (t: number) =>
  new Date(t).toLocaleString('ja-JP', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
export const duration = (n: number) =>
  n < 60 ? Math.floor(n) + '秒' : Math.floor(n / 60) + '分' + (n % 60 ? Math.floor(n % 60) + '秒' : '')
