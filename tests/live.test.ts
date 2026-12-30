import { describe, expect, it } from 'vitest'
import { liveFields, liveTrend, measureLive, type LiveState } from '../src/features/pose/live'
import { errorText, hidden, type Options } from '../src/features/pose/math'

const opt: Options = { hand: 'right', mode: 'shot', direction: 'side' }
// Non-square portrait frame. Right elbow is a right angle, left is straight.
function pose() {
  const points = Array.from({ length: 33 }, () => hidden)
  const put = (i: number, x: number, y: number) => {
    points[i] = { x: x / 400, y: y / 800, visibility: 1 }
  }
  for (const s of [0, 1]) {
    const x = 150 + 100 * s
    put(11 + s, x, 200)
    put(23 + s, x, 400)
    put(25 + s, x, 550)
    put(27 + s, x + (s === 1 ? 50 : -50), 700)
  }
  put(13, 100, 250)
  put(15, 50, 300)
  put(14, 320, 270)
  put(16, 390, 200)
  return points
}
const measure = (o: Options = opt, t = 0, previous?: LiveState, p = pose()) => {
  const v = measureLive([p], t, 400, 800, o, previous)
  if (typeof v === 'string') throw new Error(v)
  return v
}
describe('ライブ計測', () => {
  it.each(['shot', 'free', 'dribble', 'defense', 'jump'] as const)(
    '%s の項目と利き手・向きを反映する',
    (mode) => {
      for (const hand of ['right', 'left'] as const)
        for (const direction of ['side', 'front'] as const) {
          const o = { hand, direction, mode }
          const values = measure(o).readings[0].metrics
          const keys = liveFields(o).map((f) => f.key)
          for (const k of keys) expect(Number.isFinite(values[k])).toBe(true)
          expect(keys.includes('leftKnee')).toBe(direction === 'front')
          expect(keys.includes('rightKnee')).toBe(direction === 'front')
          expect(keys.includes('knee')).toBe(direction === 'side')
          expect(values.trunk).toBe(0)
          expect(values[direction === 'front' ? 'rightKnee' : 'knee']).toBe(161.6)
          if (mode === 'shot' || mode === 'free') expect(values.elbow).toBe(hand === 'right' ? 90 : 180)
          if (mode === 'dribble') expect(values.wristHeight).toBe(hand === 'right' ? 100 : 50)
          if (mode === 'defense' && direction === 'front') expect(values.widthRatio).toBe(2)
          expect(values.attempts).toBeUndefined()
        }
    },
  )
  it('1人だけを対象にし、隠れた関節の値やグラフを引き継がない', () => {
    const p = pose()
    expect(measureLive([], 1, 400, 800, opt)).toBe(errorText.empty)
    expect(measureLive([p, p], 1, 400, 800, opt)).toBe(errorText.multiple)
    const old = measure(opt, 0.1, measure())
    p[16] = hidden
    const next = measure(opt, 0.2, old, p)
    expect(next.readings.at(-1)?.metrics.elbow).toBeUndefined()
    expect(liveTrend(next.readings, 'elbow', '°')).toBeUndefined()
    expect(liveTrend(next.readings, 'knee', '°')).toMatchObject({ low: 161.6, high: 161.6 })
    expect(liveTrend(measure(opt, 0.3, next).readings, 'elbow', '°')).toBeUndefined()
    expect(old.readings).toHaveLength(2)
  })
  it('真横から撮った腕が小さく重なるときに肘を表示しない', () => {
    const p = pose()
    p[14] = { ...p[12], x: p[12].x + 0.02 }
    p[16] = { ...p[14], y: p[14].y + 0.01 }
    expect(measure(opt, 0, undefined, p).readings[0].metrics.elbow).toBeUndefined()
  })
  it('直近5秒だけを保持し、休止・時刻の逆転や人物の切り替わりでリセットする', () => {
    let s = measure()
    for (let i = 1; i <= 70; i++) s = measure(opt, i / 10, s)
    expect(s.readings).toHaveLength(51)
    expect(s.readings[0].t).toBe(2)
    const trend = liveTrend(s.readings, 'elbow', '°')
    expect(trend?.points.startsWith('0.0,20.0')).toBe(true)
    expect(trend?.points.endsWith('300.0,20.0')).toBe(true)
    expect(measure(opt, 8, s).readings).toHaveLength(1)
    expect(measure(opt, 6, s).readings).toHaveLength(1)
    const moved = pose().map((p) => ({ ...p, x: p.x - 0.28 }))
    expect(measure(opt, 7.1, s, moved).readings).toHaveLength(1)
  })
})
