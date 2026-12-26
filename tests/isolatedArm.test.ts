import { describe, expect, it } from 'vitest'
import {
  corroboratedArm,
  measureFrames,
  reviewIsolatedGap,
  reviewRelease,
  releaseMetrics,
  side,
  type Hand,
  type Options,
  type Point,
} from '../src/features/pose/math'

const width = 1280,
  height = 960
const t = (i: number) => i * 0.08
const point = (x: number, y: number) => ({ x: x / width, y: y / height, visibility: 1 })

// Synthetic 200 px torso with two 125 px arm segments. The arm angle and
// wrist height (in torso lengths) can be varied independently.
function pose(hand: Hand, knee: number, hip: number, elbow: number, lift: number) {
  const p: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }))
  const j = side(hand),
    sign = j === 1 ? 1 : -1
  const beta = ((180 - elbow) * Math.PI) / 360
  const theta = -Math.asin((200 * lift) / (250 * Math.cos(beta)))
  const y = hip - 200,
    x = 640
  p[11 + j] = point(x, y)
  p[13 + j] = point(x + sign * 125 * Math.cos(theta + beta), y + 125 * Math.sin(theta + beta))
  p[15 + j] = point(x + sign * 250 * Math.cos(theta) * Math.cos(beta), y - 200 * lift)
  p[23 + j] = point(x, hip)
  p[25 + j] = point(x + sign * knee, (hip + 870) / 2)
  p[27 + j] = point(x, 870)
  return p
}

function reflect(p: Point[]) {
  const a = p.slice()
  for (let i = 11; i <= 28; i += 2)
    for (const j of [i, i + 1]) {
      const q = p[j === i ? i + 1 : i]
      a[j] = { ...q, x: 1 - q.x }
    }
  return a
}

type Case = 'rise' | 'after' | 'ambiguous' | 'endpoint' | 'different'
function scene(hand: Hand, mode: 'shot' | 'free', kind: Case = 'rise') {
  const opt: Options = { hand, mode, direction: 'side' }
  const held = kind === 'ambiguous'
  const filtered = [
    [50, 585, 105, 0.15],
    [95, 630, 80, 0.12],
    [73, 605, 91, 0.2],
    [45, 575, 100, 0.35],
    [20, 560, kind === 'endpoint' ? 165 : 140, 0.63],
    [15, 555, held ? 118 : 165, 0.84],
    [14, 555, held ? 152 : 164, 0.95],
    [10, 555, held ? 166 : 160, 1.04],
    [8, 555, 162, 0.9],
    [8, 555, 161, 0.85],
  ]
  const gap = kind === 'after' ? 6 : 5
  const observed = structuredClone(filtered)
  if (kind === 'after') observed[7] = [10, 555, 160, 0.55]
  else if (held) observed[4] = [20, 560, 171, 1.14]
  else if (kind === 'endpoint') observed[4] = [20, 560, 173, 1.12]
  else observed[4] = [20, 560, 142, kind === 'different' ? 1.05 : 0.31]
  const frames = (rows: number[][]) =>
    rows.map(([a, b, c, d], i) => ({ t: t(i), p: pose(hand, a, b, c, d) }))
  const raw = frames(observed)
  const mirror = new Map(observed.map((q, i) => [t(i), q[3]]))
  const knees = new Map<number, number>()
  const verified = new Set(raw.filter((_, i) => i !== gap).map((f) => f.t))
  const arms = new Set(
    raw
      .filter((f) => verified.has(f.t) && corroboratedArm(f.p, f.p, reflect(f.p), hand, width, height))
      .map((f) => f.t),
  )
  const input = {
    kind: 'video' as const,
    frames: frames(filtered),
    total: filtered.length,
    start: 0,
    end: t(filtered.length - 1),
    width,
    height,
  }
  const before = measureFrames(input, opt, knees, mirror)
  before.detail.sideShot = { version: 3, torsoVerified: true, armVerified: true, timingChecked: true }
  reviewRelease(before, opt, mirror, raw, knees)
  return { before, raw, opt, verified, arms, mirror, knees }
}
type Scene = ReturnType<typeof scene>
function apply(data: Scene) {
  const { before, raw, opt, verified, arms, mirror, knees } = data
  const saved = structuredClone(data)
  const result = reviewIsolatedGap(before, opt, raw, verified, arms, mirror, knees, raw)
  expect(data).toEqual(saved)
  return result
}

describe.each(['left', 'right'] as const)('isolated gap by a raised %s arm', (hand) => {
  const j = side(hand)
  it('needs a complete, sufficiently long arm in the matching reflection', () => {
    const arm = pose(hand, 25, 560, 130, 0.83)
    const check = (p: Point[] | undefined) => corroboratedArm(arm, arm, p, hand, width, height)
    expect(check(reflect(arm))).toBe(true)
    expect(check(undefined)).toBe(false)
    expect(check(arm)).toBe(false)
    expect(check(reflect(pose(hand, 25, 560, 110, 0.83)))).toBe(false)
    const short = structuredClone(arm)
    short[13 + j] = { ...short[11 + j], x: short[11 + j].x + 39 / width }
    expect(corroboratedArm(short, short, reflect(short), hand, width, height)).toBe(false)
    for (const k of [11, 13, 15, 23]) {
      const bad = reflect(arm)
      bad[k + 1 - j].visibility = 0.54
      expect(check(bad)).toBe(false)
    }
  })

  it.each(['free', 'shot'] as const)(
    'restores only measured joints and withholds affected timing in %s',
    (mode) => {
      const data = scene(hand, mode)
      const result = apply(data)
      const expected = structuredClone(data.before)
      expect(expected.metrics.timing).toBe(80)
      delete expected.metrics.timing
      for (const k of [13 + j, 15 + j]) expected.detail.frames[4].p[k] = data.raw[4].p[k]
      expect(result).toEqual(expected)
      expect(apply(data)).toEqual(result)
    },
  )

  it('does not reinstate the release or any derived value when correcting a held shot', () => {
    const data = scene(hand, 'free', 'ambiguous')
    const result = apply(data)
    expect(result.detail.frames).not.toEqual(data.before.detail.frames)
    expect(result.detail.phases).toEqual(data.before.detail.phases)
    expect(result.detail.sideShot).toMatchObject({ releaseReview: 'ambiguous' })
    for (const k of releaseMetrics) expect(result.metrics).not.toHaveProperty(k)
  })

  it('preserves a timing measured before the gap and never creates missing timing', () => {
    const data = scene(hand, 'shot', 'after')
    expect(apply(data).detail.frames).not.toEqual(data.before.detail.frames)
    expect(apply(data).metrics).toEqual(data.before.metrics)
    delete data.before.metrics.timing
    expect(apply(data).metrics).not.toHaveProperty('timing')
  })
  it.each(['different', 'endpoint'] as const)('rejects a changed release or angle (%s)', (k) => {
    const data = scene(hand, 'shot', k)
    expect(apply(data)).toBe(data.before)
  })
  const unchanged: Record<string, (s: Scene) => void> = {
    'no gap': (s) => s.verified.add(t(5)),
    'adjacent gaps': (s) => s.verified.delete(t(6)),
    'missing left neighbor': (s) => s.verified.delete(t(3)),
    'unconfirmed target': (s) => s.arms.delete(t(4)),
    'unconfirmed far arm': (s) => s.arms.delete(t(6)),
    'no reflected wrist': (s) => s.mirror.delete(t(5)),
    'low reflected wrist': (s) => s.mirror.set(t(5), 0.2),
    'conflicting reflection': (s) => s.mirror.set(t(4), 0.6),
    'missing wrist': (s) => {
      s.raw[4].p[15 + j].visibility = 0
    },
    'unaligned input time': (s) => {
      s.raw[4].t += 0.01
    },
    'asymmetric interval': (s) => {
      s.raw[5].t = s.before.detail.frames[5].t = t(5) + 0.04
      s.mirror.set(s.raw[5].t, 0.9)
    },
    'front view': (s) => {
      s.opt.direction = 'front'
    },
    'different movement': (s) => {
      s.opt.mode = 'jump'
    },
    image: (s) => {
      s.before.detail.kind = 'image'
    },
    unreviewed: (s) => {
      delete s.before.detail.sideShot
    },
  }
  it.each(Object.keys(unchanged))('skips %s', (name) => {
    const data = scene(hand, 'free')
    unchanged[name](data)
    expect(apply(data)).toBe(data.before)
  })
})
