import { describe, expect, it } from 'vitest'
import { hidden, type Point, shotMotion } from '../src/features/pose/math'
import { reflectedKnee } from '../src/features/pose/sampling'

type Frame = Parameters<typeof shotMotion>[0][number]

function bend() {
  const seq: Frame[] = [
    [140, 100, 78, -25],
    [126, 116, 80, -20],
    [103, 123, 74, -19],
    [106, 126, 84, -16],
    [120, 111, 89, 14],
    [147, 96, 115, 36],
    [161, 85, 145, 45],
    [172, 81, 168, 81],
    [169, 83, 168, 80],
  ].map(([knee, y, elbow, h], i) => ({
    t: i / 12,
    scale: 100,
    knee,
    elbow,
    hip: { x: 0, y },
    shoulder: { x: 0, y: y - 100 },
    wrist: { x: 30, y: y - 100 - h },
    ankle: { x: 0, y: 230 },
    left: undefined,
    right: undefined,
    m: {},
  }))
  const checks = new Map([
    [seq[2].t, 106],
    [seq[3].t, 102],
  ])
  return { seq, checks }
}

describe('side shot dip timing', () => {
  it('chooses the lower hip only with a matching knee bend and measures the new interval', () => {
    const { seq, checks } = bend()
    const original = shotMotion(seq, 100)
    const reviewed = shotMotion(seq, 100, checks)
    const time = (r: typeof reviewed, label: string) => r.phases.find((p) => p.label === label)?.t
    expect(time(original, '沈み込み')).toBe(seq[2].t)
    expect(time(reviewed, '沈み込み')).toBe(seq[3].t)
    expect(time(reviewed, '伸び上がり')).toBe(seq[4].t)
    expect(time(reviewed, 'リリース推定')).toBe(time(original, 'リリース推定'))
    expect(reviewed.extra.extension).toBe(84)
    expect(original.extra.extension).toBe(94)
  })
  it('can select the earlier of two close samples', () => {
    const { seq } = bend()
    seq[2].knee = 108
    seq[2].hip!.y = 129
    const checks = new Map([
      [seq[2].t, 102],
      [seq[3].t, 107],
    ])
    expect(shotMotion(seq, 100, checks).phases.find((p) => p.label === '沈み込み')?.t).toBe(seq[2].t)
  })
  it('retains a clear minimum, and never crosses missing evidence or a gap', () => {
    for (const change of [
      ({ seq }: ReturnType<typeof bend>) => {
        seq[3].knee = 111
      },
      ({ seq }: ReturnType<typeof bend>) => {
        seq[3].hip!.y = 121
      },
      ({ seq, checks }: ReturnType<typeof bend>) => {
        checks.delete(seq[2].t)
      },
      ({ seq, checks }: ReturnType<typeof bend>) => {
        checks.set(seq[3].t, 76)
      },
      ({ seq, checks }: ReturnType<typeof bend>) => {
        checks.set(seq[3].t, 108)
      },
      ({ seq }: ReturnType<typeof bend>) => {
        seq[1].t -= 0.05
      },
      ({ seq }: ReturnType<typeof bend>) => {
        seq[4].hip!.y = 129
      },
    ]) {
      const test = bend()
      change(test)
      expect(shotMotion(test.seq, 100, test.checks)).toEqual(shotMotion(test.seq, 100))
    }
  })
  it.each(['left', 'right'] as const)('checks the opposite leg index in a mirrored %s shot', (hand) => {
    const s = hand === 'left' ? 0 : 1
    const direct: Point[] = Array(33).fill(hidden),
      mirror: Point[] = Array(33).fill(hidden)
    const point = (x: number, y: number) => ({ x, y, visibility: 1 })
    direct[11 + s] = point(0.3, 0.1)
    for (const [i, x, y] of [
      [23, 0.3, 0.4],
      [25, 0.4, 0.6],
      [27, 0.3, 0.8],
    ]) {
      direct[i + s] = point(x, y)
      mirror[i + 1 - s] = point(1 - x, y)
    }
    const get = () => reflectedKnee(direct, mirror, hand, 1000, 500)
    expect(get()).toBeCloseTo(90)
    mirror[26 - s] = point(0.9, 0.6)
    expect(get()).toBeUndefined()
    mirror[26 - s] = hidden
    expect(get()).toBeUndefined()
  })
})
