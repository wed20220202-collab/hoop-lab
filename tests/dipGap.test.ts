import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import type { Analysis } from '../src/database'
import { packageStats } from '../src/components/Coach'
import { inputSchema } from '../src/coachSchema'
import { prepareCoach } from '../worker/src/coaching'
import { measureFrames, smooth, type Hand, type Point } from '../src/features/pose/math'
import {
  previousAnalysis,
  referencePoint,
  reviewShot,
  sameReference,
} from '../src/features/pose/comparison'
import { manualDelta } from '../src/features/pose/guidance'

function sequence(hand: Hand, gap: number) {
  const s = hand === 'right' ? 1 : 0
  const frames = [130, 90, 110, 135, 165, 165].map((knee, i) => {
    const p: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }))
    const y = [0.35, 0.42, 0.39, 0.35, 0.3, 0.3][i]
    const elbow = [75, 70, 98, 130, 166, 166][i]
    const joint = (index: number, x: number, y: number) => {
      p[index + s] = { x, y, visibility: 1 }
    }
    joint(11, 0.5, y)
    joint(13, 0.5, y - 0.08)
    joint(
      15,
      0.5 + 0.08 * Math.sin((elbow * Math.PI) / 180),
      y - 0.08 + 0.08 * Math.cos((elbow * Math.PI) / 180),
    )
    joint(23, 0.5, y + 0.2)
    joint(25, 0.5, y + 0.3)
    joint(
      27,
      0.5 + 0.1 * Math.sin((knee * Math.PI) / 180),
      y + 0.3 - 0.1 * Math.cos((knee * Math.PI) / 180),
    )
    return { t: i === 0 ? 0.48 : 0.48 + gap + (i - 1) * 0.083333, p }
  })
  return { frames, kind: 'video' as const, total: 8, width: 720, height: 720, start: 0.48, end: 1.6 }
}
function record(gap: number): Analysis {
  const opt = { hand: 'right', mode: 'shot', direction: 'side' } as const
  const value = measureFrames(sequence(opt.hand, gap), opt)
  return { ...opt, ...value, id: 'latest', at: 10, advice: '' }
}
describe('tracking gaps in a side shot', () => {
  it.each(['left', 'right'] as const)(
    'preserves the visible %s arm and withholds unobserved phases',
    (hand) => {
      for (const mode of ['free', 'shot'] as const) {
        const opt = { hand, mode, direction: 'side' } as const
        const valid = measureFrames(sequence(hand, 0.32), opt)
        expect(valid.detail.phases.find((p) => p.label === '沈み込み')?.t).toBe(0.8)
        expect(valid.metrics.extension).toBe(96)
        const interrupted = measureFrames(sequence(hand, 0.3201), opt)
        expect(interrupted.detail.phases).toEqual([])
        expect(interrupted.detail.focus).toBeCloseTo(0.8001)
        expect(interrupted.metrics).toMatchObject({ knee: 90, elbow: 70 })
        for (const key of [
          'setupElbow',
          'setupKnee',
          'extension',
          'timing',
          'hold',
          'attempts',
          'spread',
        ])
          expect(interrupted.metrics[key]).toBeUndefined()
      }
    },
  )
  it('does not reject a selected start or a descent observed after the gap', () => {
    const start = sequence('right', 0.4)
    start.frames.shift()
    start.total = 5
    const opt = { mode: 'shot', direction: 'side', hand: 'right' } as const
    expect(measureFrames(start, opt).detail.phases.some((p) => p.label === '沈み込み')).toBe(true)
    const observed = sequence('right', 0.1)
    observed.frames.unshift({ ...observed.frames[0], t: 0 })
    observed.start = 0
    expect(measureFrames(observed, opt).detail.phases.some((p) => p.label === '沈み込み')).toBe(true)
  })
  it('protects existing history and coaching in either comparison order', () => {
    const regular = record(0.1)
    const old = record(0.4)
    const d = old.detail!
    d.phases = [
      { label: '沈み込み', t: d.focus },
      { label: 'リリース推定', t: d.focus + 0.25 },
    ]
    d.sideShot = { version: 3, armVerified: true, torsoVerified: true, releaseReview: 'checked' }
    Object.assign(old.metrics, {
      timing: 167,
      hold: 0.33,
      spread: 3,
      attempts: 2,
      setupElbow: 82,
      setupKnee: 110,
      extension: 94,
    })
    old.id = 'prior'
    old.at = 5
    const before = structuredClone(old)
    const safe = reviewShot(old)
    expect(safe.detail?.phases).toEqual([])
    expect(safe.detail?.frames).toBe(d.frames)
    expect(safe.detail?.sideShot).not.toHaveProperty('releaseReview')
    expect(safe.metrics).toEqual(record(0.4).metrics)
    expect(reviewShot(safe)).toBe(safe)
    expect(referencePoint(old)).toBe('動画の代表コマ')
    const earlier = { ...regular, id: 'first', at: 1 }
    expect(previousAnalysis(regular, [old, earlier])).toBe(earlier)
    for (const [a, b] of [
      [old, earlier],
      [regular, old],
    ]) {
      expect(sameReference(a, b)).toBe(false)
      expect(manualDelta(a, b, 'elbow')).toBeUndefined()
      const input = inputSchema.parse(packageStats(a, b))
      expect(input.differences).toEqual({})
      if (a === old) {
        expect(input.dipUnresolved).toBe(true)
        expect(input.metrics).toEqual({ elbow: 70, knee: 90, trunk: 0 })
        const coach = prepareCoach(input)
        const feedback = coach.assemble({
          focus: coach.context.topics[0],
          practice: coach.context.menus[0],
          watch: '沈み込み時の肘',
          purpose: '前回よりも改善',
          cue: '膝が先に伸びました',
        })
        expect(feedback.summary).toContain('沈み込みを特定できませんでした')
      }
    }
    for (const a of [
      { ...old, mode: 'jump' as const },
      { ...old, direction: 'front' as const },
      regular,
    ])
      expect(reviewShot(a)).toBe(a)
    expect(old).toEqual(before)
  })
  it('does not replace a measured turn with the midpoint of uneven neighbours', () => {
    function samples(left: number, right: number) {
      return [0, left, left + right].map((t, i) => ({
        t,
        p: [{ x: i === 1 ? 0.7 : 0.5, y: 0.5, visibility: 1 }],
      }))
    }
    const a = samples(0.25, 0.0833)
    expect(smooth(a, true)[1].p[0].x).toBe(0.632)
    expect(
      smooth(
        a
          .slice()
          .reverse()
          .map((f) => ({ ...f, t: 1 - f.t })),
        true,
      )[1].p[0].x,
    ).toBe(0.632)
    expect(smooth(a, false)[1].p[0].x).toBe(0.5)
    expect(smooth(samples(0.0833, 0.0834), true)[1].p[0].x).toBe(0.5)
    a[1].p[0].visibility = 0
    expect(smooth(a, true)[1].p[0]).toEqual(a[1].p[0])
  })
})
