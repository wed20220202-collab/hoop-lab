import { describe, expect, it } from 'vitest'
import {
  conflictingExtension,
  reviewRelease,
  type Point,
  type PoseDetail,
} from '../src/features/pose/math'
import { reflectedWristHeight } from '../src/features/pose/sampling'

type Reading = Parameters<typeof conflictingExtension>[0][number]
const point = (x: number, y: number) => ({ x, y, visibility: 1 })
function at(t: number, elbow: number, height: number, knee = 155): Reading {
  return {
    t,
    knee,
    elbow,
    scale: 100,
    shoulder: { x: 5, y: 150 },
    hip: { x: 5, y: 250 },
    wrist: { x: 2, y: 150 - height },
    m: {},
    left: undefined,
    right: undefined,
    ankle: undefined,
  }
}
const start = at(0, 110, 30)
const dip = at(0.08, 94, 36)
const first = at(0.16, 125, 47)
const second = at(0.25, 149, 58)
const series = [start, dip, first, second]
const reflected = new Map([
  [0, 0.25],
  [0.08, 0.37],
  [0.16, 0.48],
  [0.25, 0.59],
])
describe('side shot endpoint review', () => {
  it('withholds an early stop followed by sustained extension without a second knee bend', () => {
    expect(conflictingExtension(series, 100, new Map())).toBe(true)
  })
  it('keeps a stable hold and ignores a single fluctuation or separated outliers', () => {
    for (const rows of [
      [start, dip, first],
      [start, dip, first, at(0.25, 110, 38)],
      [start, at(0.08, 141, 45), at(0.16, 108, 33), second],
      [start, at(0.16, 110, 63), at(0.25, 108, 69)],
    ]) {
      expect(conflictingExtension(rows, 100, reflected)).toBe(false)
    }
  })
  it('does not follow a second lift after a hand reset unless the reflection continuously contradicts the reset', () => {
    const s = [start, at(0.08, 96, -4), first, second]
    expect(conflictingExtension(s, 100, new Map())).toBe(false)
    expect(conflictingExtension(s, 100, reflected)).toBe(true)
    for (const t of reflected.keys()) {
      const missing = new Map(reflected)
      missing.delete(t)
      expect(conflictingExtension(s, 100, missing)).toBe(false)
      missing.set(t, t === 0 ? 0 : 0.09)
      expect(conflictingExtension(s, 100, missing)).toBe(false)
    }
  })
  it('will not bridge missing joints, a new knee bend, a gap or a later attempt', () => {
    for (const x of [
      { wrist: undefined },
      { hip: undefined },
      { shoulder: undefined },
      { elbow: null },
      { knee: null },
      { knee: 120 },
    ]) {
      expect(conflictingExtension([start, { ...dip, ...x }, first, second], 100, reflected)).toBe(false)
    }
    expect(conflictingExtension([start, at(0.35, 124, 43), at(0.45, 155, 70)], 100, new Map())).toBe(
      false,
    )
    expect(
      conflictingExtension(
        [start, at(0.3, 101, 36), at(0.5, 124, 43), at(0.7, 155, 70)],
        100,
        new Map(),
      ),
    ).toBe(false)
  })
  it('uses the other side label in the reflection with pixel aspect and visibility checks', () => {
    const p: Point[] = Array.from({ length: 33 }, () => point(0.3, 0.6))
    p[11] = point(0.1, 0.5)
    p[23] = point(0.4, 0.7)
    p[15] = point(0.4, 0.25)
    p[12] = point(0.7, 0.5)
    p[24] = point(0.7, 0.7)
    p[16] = point(0.6, 0.6)
    expect(reflectedWristHeight(p, 'right', 400, 800)).toBeCloseTo(1)
    expect(reflectedWristHeight(p, 'left', 400, 800)).toBeCloseTo(-0.5)
    p[15].visibility = 0.1
    expect(reflectedWristHeight(p, 'right', 400, 800)).toBeUndefined()
    expect(reflectedWristHeight(undefined, 'left', 400, 800)).toBeUndefined()
  })
  it('removes only release-dependent data and preserves an actual zero delay if unambiguous', () => {
    const frames = series.map(({ t, elbow, wrist }) => {
      const p = Array.from({ length: 33 }, () => point(0.5, 0.5))
      p[12] = point(0.4, 0.4)
      p[14] = point(0.6, 0.4)
      const radians = (elbow! * Math.PI) / 180
      // Horizontal upper arm. Longer forearm projections put the wrist higher.
      const dy = (150 - wrist!.y) / 500
      p[16] = point(0.6 - dy / Math.tan(radians), 0.4 - dy)
      p[24] = point(0.4, 0.6)
      p[26] = point(0.4, 0.75)
      p[28] = point(0.4, 0.9)
      return { t, p }
    })
    const detail: PoseDetail = {
      height: 500,
      width: 500,
      kind: 'video',
      start: 0,
      end: 0.33,
      total: 4,
      focus: 0,
      frames,
      phases: [
        { label: '沈み込み', t: 0 },
        { label: 'リリース推定', t: 0 },
        { label: 'フォロースルー', t: 0.08 },
      ],
      sideShot: { version: 3, armVerified: true, torsoVerified: true, timingChecked: true },
    }
    const input = {
      detail,
      metrics: {
        elbow: 101,
        knee: 116,
        setupElbow: 88,
        extension: 29,
        timing: 0,
        hold: 0.1,
        spread: 3,
        attempts: 2,
      },
    }
    const original = structuredClone(input)
    const opt = { mode: 'free', direction: 'side', hand: 'right' } as const
    reviewRelease(input, opt, new Map())
    expect(detail.sideShot).toMatchObject({ releaseReview: 'ambiguous' })
    expect(detail.phases).toEqual([original.detail.phases[0]])
    expect(input.metrics).toEqual({ elbow: 101, knee: 116, setupElbow: 88 })
    expect(detail.frames).toEqual(original.detail.frames)
    original.detail.frames.pop()
    reviewRelease(original, opt, new Map())
    expect(original.detail.sideShot).toMatchObject({ releaseReview: 'checked' })
    expect(original.metrics.timing).toBe(0)
  })
})
