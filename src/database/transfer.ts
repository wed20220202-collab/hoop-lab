import { z } from 'zod'
import { db, dayKey, points } from './index'
import { boardSchema } from '../features/learn/board'
import { feedbackSchema } from '../coachSchema'
import { compactShotElbow, reviewShot } from '../features/pose/comparison'
import { guidance } from '../features/pose/guidance'
import { modes, metricInfo } from '../features/pose/math'
const id = z.string().min(1).max(100),
  text = z.string().max(200),
  num = z.number(),
  value = num.nonnegative(),
  bool = z.boolean()
const at = value.max(8640000000000000),
  base = { id, at },
  unit = num.min(0).max(1),
  hand = z.enum(['left', 'right'])
const profile = z.object({
  id: z.literal('me'),
  nickname: z.string().trim().min(1).max(16),
  grade: text,
  experience: text,
  position: text,
  hand,
  strength: text,
  weakness: text,
  goal: text,
  minutes: z.union([5, 10, 15, 30, 60].map((x) => z.literal(x))),
})
const frame = z.object({
  t: value,
  p: z.array(z.object({ x: num, y: num, visibility: unit })).length(33),
})
const detail = z.object({
  width: value.positive(),
  height: value.positive(),
  kind: z.enum(['image', 'video']),
  start: value,
  end: value,
  frames: z.array(frame).min(1).max(240),
  phases: z.array(z.object({ t: value, label: text })).max(240),
  focus: value,
  total: value.int().min(1),
  sideShot: z
    .discriminatedUnion('version', [
      z.object({ version: z.literal(2), torsoVerified: bool }),
      z.object({
        version: z.literal(3),
        torsoVerified: bool,
        armVerified: bool,
        timingChecked: z.literal(true).optional(),
        releaseReview: z.enum(['checked', 'ambiguous']).optional(),
      }),
    ])
    .optional(),
})
const analysis = z.object({
  ...base,
  mode: z.enum(['shot', 'free', 'defense', 'dribble', 'jump']),
  direction: z.enum(['side', 'front']),
  hand,
  confidence: unit,
  metrics: z.record(z.string().regex(/^[a-zA-Z]+$/), num),
  advice: z.string().max(3000),
  detail,
})
const game = z.object({
  ...base,
  game: text,
  level: text,
  score: value,
  best: bool,
  times: z.array(value).optional(),
})
const backupSchema = z.object({
  format: z.literal('hooplab-2'),
  data: z.strictObject({
    profiles: z.array(profile).length(1),
    settings: z
      .array(z.object({ id: z.literal('app'), theme: z.enum(['dark', 'light']), ai: bool }))
      .max(1),
    trainingSessions: z.array(
      z.object({
        ...base,
        name: text,
        category: text,
        seconds: value,
        completed: bool,
        drillIds: z.array(id),
        sessionId: id.optional(),
      }),
    ),
    formAnalyses: z.array(analysis),
    shotRecords: z.array(
      z.object({ ...base, x: unit, y: unit, made: bool, type: text, context: text, area: text }),
    ),
    quizResults: z.array(
      z.object({ ...base, questionId: id, category: text, correct: bool, review: bool }),
    ),
    reactionRecords: z.array(game),
    gameResults: z.array(game),
    achievements: z.array(z.object(base)),
    missions: z.array(
      z.object({
        ...base,
        day: text,
        week: text,
        event: z.enum(Object.keys(points)),
        xp: value.int().max(80),
      }),
    ),
    tactics: z.array(z.object({ ...base, name: text, data: boardSchema })),
    aiFeedback: z.array(z.object({ ...base, feedback: feedbackSchema, key: z.string().max(4096) })),
  }),
})
export async function makeBackup() {
  const data: Record<string, unknown[]> = {}
  await db.transaction('r', db.tables, async () => {
    for (const table of db.tables)
      if (table.name !== 'trainingTimer') {
        const rows = await table.toArray()
        if (table.name === 'formAnalyses') for (const item of rows) delete item.video
        if (table.name === 'settings') for (const item of rows) item.ai = false
        data[table.name] = rows
      }
  })
  return JSON.stringify({ format: 'hooplab-2', data })
}
export function parseBackup(s: string) {
  return backupSchema.parse(JSON.parse(s)).data
}
export async function restore(data: ReturnType<typeof parseBackup>) {
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) await table.clear()
    for (const [name, rows] of Object.entries(data)) {
      if (name === 'settings') for (const row of data.settings) row.ai = false
      await db.table(name).bulkAdd(rows)
    }
  })
}
export async function wipe() {
  await db.transaction('rw', db.tables, () => Promise.all(db.tables.map((t) => t.clear())))
}
function cell(v: unknown) {
  const s = String(v ?? '')
  return '"' + (typeof v === 'string' && /^\s*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
}
export async function csv() {
  const trainings = await db.trainingSessions.toArray(),
    forms = await db.formAnalyses.toArray(),
    shots = await db.shotRecords.toArray()
  const rows: unknown[][] = [
    ['種別', '日時（UTC）', '内容', '項目', '数値', '単位', 'メモ', '検出信頼度', '利き手', '撮影方向'],
  ]
  const iso = (t: number) => new Date(t).toISOString()
  for (const s of trainings)
    rows.push([
      '練習',
      iso(s.at),
      s.name,
      s.category,
      s.seconds,
      '秒',
      s.completed ? '完了' : '途中終了',
      '',
      '',
      '',
    ])
  for (const s of shots)
    rows.push(['シュート', iso(s.at), s.type, s.area, Number(s.made), '成功=1', s.context, '', '', ''])
  for (const saved of forms) {
    const a = reviewShot(saved)
    const advice =
      a !== saved || compactShotElbow(a) ? guidance(a, a.detail?.kind === 'video').advice : a.advice
    for (const [k, v] of Object.entries(a.metrics)) {
      const m = metricInfo(k, a.hand)
      rows.push([
        'フォーム',
        iso(a.at),
        modes[a.mode],
        m.label,
        v,
        m.unit,
        advice,
        a.confidence,
        a.hand,
        a.direction,
      ])
    }
  }
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n')
}
export function download(s: string, format: 'csv' | 'json') {
  const url = URL.createObjectURL(
    new Blob([s], { type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'hoop-lab-' + dayKey(Date.now()) + '.' + format
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
