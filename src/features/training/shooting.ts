import type { ShotRecord } from '../../database'

export const shotTypes = ['フリースロー', 'レイアップ', 'ミドルシュート', '3ポイント', 'その他'] as const
export const areas = [
  'ゴール下',
  '左ミドル',
  '正面ミドル',
  '右ミドル',
  '左コーナー3',
  '左ウイング3',
  '正面3',
  '右ウイング3',
  '右コーナー3',
  'フリースロー',
] as const
export type Area = (typeof areas)[number]
export type Spot = { x: number; y: number }
// 1 m = 20 units. JBA 2026 第2条 2-5-3、2-5-4（コート寸法のみ）
// https://www.japanbasketball.jp/files/referee/rule/2026rule.pdf#page=9
// 3点ライン上は2点エリア。ウイング等の細区分は表示・集計用の独自区分。
export const courtWidth = 300
export const courtHeight = 280
export const threeY = (x: number) => 31.5 + Math.sqrt(135 ** 2 - (x - 150) ** 2)
export const corner = threeY(18)
export const freeThrow = { x: 0.5, y: 116 / courtHeight }

// Coordinates are normalised; the key and the three-point arc are court-space paths.
export function areaFor(spot: Spot, type?: string): Area {
  if (type === 'フリースロー') return 'フリースロー'
  const x = spot.x * courtWidth,
    y = spot.y * courtHeight
  if (y < corner) {
    if (x < 18) return '左コーナー3'
    if (x > 282) return '右コーナー3'
  } else if (Math.hypot(x - 150, y - 31.5) > 135) {
    return x < 95 ? '左ウイング3' : x > 205 ? '右ウイング3' : '正面3'
  }
  if (x >= 101 && x <= 199 && y <= 116) return 'ゴール下'
  return x < 101 ? '左ミドル' : x > 199 ? '右ミドル' : '正面ミドル'
}

export function guessType(spot: Spot) {
  if (Math.hypot(spot.x * courtWidth - 150, spot.y * courtHeight - 116) < 7) return 'フリースロー'
  const area = areaFor(spot)
  if (area.endsWith('3')) return '3ポイント'
  if (area === 'ゴール下' && spot.y < 0.25) return 'レイアップ'
  return 'ミドルシュート'
}

export type Stat = ReturnType<typeof shotStats>
export function shotStats(records: readonly Pick<ShotRecord, 'made'>[]) {
  const attempts = records.length
  const made = records.filter((s) => s.made).length
  return { attempts, made, rate: attempts ? (made * 100) / attempts : null }
}

export const referenceLimit = 5
export function zoneStats(records: readonly Pick<ShotRecord, 'made' | 'area'>[]) {
  const zones = areas.map((area) => ({ area, ...shotStats(records.filter((s) => s.area === area)) }))
  const sorted = zones
    .filter((z) => z.attempts >= referenceLimit)
    .sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || b.attempts - a.attempts)
  const best = sorted[0]
  const worst = sorted.at(-1)
  const distinct = best?.rate !== worst?.rate
  return { zones, best: distinct ? best : null, worst: distinct ? worst : null }
}

export function pct(rate: number | null) {
  return rate === null ? '未計測' : Number(rate.toFixed(1)) + '%'
}

export const periods = ['今日', '今週', '今月', 'すべて'] as const
export function periodStart(range: (typeof periods)[number], now: Date): number {
  const start = new Date(now)
  start.setHours(0, 0, 0, 0)
  if (range === 'すべて') return -Infinity
  if (range === '今週') start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  if (range === '今月') start.setDate(1)
  return start.getTime()
}

/** Compare the last two local calendar days on which shots were recorded. */
export function compareDays(records: readonly Pick<ShotRecord, 'made' | 'at'>[]) {
  const days = new Map<number, { made: boolean }[]>()
  for (const shot of records) {
    const day = periodStart('今日', new Date(shot.at))
    const list = days.get(day) ?? []
    list.push(shot)
    days.set(day, list)
  }
  const [latest, previous] = [...days.keys()].sort((a, b) => b - a)
  const entry = (at: number | undefined) =>
    at == null ? null : { at, ...shotStats(days.get(at) ?? []) }
  const current = entry(latest),
    prior = entry(previous)
  return {
    current,
    prior,
    change: current?.rate != null && prior?.rate != null ? current.rate - prior.rate : null,
  }
}
