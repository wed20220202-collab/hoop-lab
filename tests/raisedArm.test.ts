import { describe, expect, it } from 'vitest'
import { reliableTiming } from '../src/features/pose/arm'
import {
  analyze,
  hidden,
  side,
  smooth,
  type Options,
  type Point,
  type PoseDetail,
} from '../src/features/pose/math'

// A stable 200 px torso. Raw wrist heights in torso lengths are
// 0.8, 0.8, -0.7, 0.8, 0.8. Smoothing moves both neighbours to 0.545.
function sequence(step = 0.08) {
  const frames = Array.from({ length: 5 }, (_, i) => {
    const p: Point[] = Array.from({ length: 33 }, () => ({ ...hidden }))
    for (const s of [0, 1]) {
      const x = 0.35 + 0.3 * s
      const set = (joint: number, dx: number, y: number) => {
        p[joint + s] = { x: x + dx, y, visibility: 0.98 }
      }
      set(11, 0, 0.4)
      set(13, 0.08, i === 2 ? 0.42 : 0.32)
      set(15, 0.1, i === 2 ? 0.54 : 0.24)
      set(23, 0, 0.6)
      set(25, i === 2 ? 0.08 : 0.05, 0.75)
      set(27, 0, 0.9)
    }
    return { t: i * step, p }
  })
  const input: Omit<PoseDetail, 'focus' | 'phases'> = {
    frames,
    width: 800,
    height: 1000,
    kind: 'video',
    total: 5,
    start: 0,
    end: 4 * step,
  }
  const opt: Options = { hand: 'right', mode: 'shot', direction: 'side' }
  const reach = new Map(frames.map(({ t }) => [t, 0.8]))
  const review = {
    verified: new Set([frames[1].t, frames[3].t]),
    interrupted: new Set<number>(),
  }
  return { input, opt, reach, review }
}

function unchanged({ input, opt, reach, review }: ReturnType<typeof sequence>) {
  const baseline = analyze(structuredClone(input), opt, undefined, reach)
  expect(analyze(input, opt, undefined, reach, review).detail.frames).toEqual(baseline.detail.frames)
  expect(review.interrupted.size).toBe(0)
}

describe('a single interrupted wrist detection above the shoulder', () => {
  it.each(['left', 'right'] as const)('restores only the two measured %s arms', (hand) => {
    for (const mode of ['shot', 'free'] as const) {
      const { input, opt, reach, review } = sequence()
      const raw = structuredClone(input)
      const expected = smooth(raw.frames, true)
      for (const i of [1, 3]) {
        for (const j of [13 + side(hand), 15 + side(hand)]) {
          expect(expected[i].p[j]).not.toEqual(raw.frames[i].p[j])
          expected[i].p[j] = raw.frames[i].p[j]
        }
      }
      const result = analyze(input, { ...opt, hand, mode }, undefined, reach, review)
      expect(result.detail.frames).toEqual(expected)
      expect(review.interrupted).toEqual(new Set([raw.frames[2].t]))
      expect(input).toEqual(raw)
    }
  })

  it('needs smoothing damage on only one side and accepts a 0.2 s span', () => {
    const { input, opt, reach, review } = sequence(0.1)
    reach.set(input.frames[1].t, 0.65)
    const result = analyze(input, opt, undefined, reach, review)
    for (const i of [1, 3]) expect(result.detail.frames[i].p[16]).toEqual(input.frames[i].p[16])
    expect(review.interrupted).toEqual(new Set([input.frames[2].t]))
  })

  it('withholds arm timing only for interruptions from focus through release, inclusive', () => {
    const { input, opt, reach, review } = sequence()
    const { detail } = analyze(input, opt, undefined, reach, review)
    const times = input.frames.map(({ t }) => t)
    const d = { ...detail, focus: times[1], phases: [{ label: 'リリース推定', t: times[3] }] }
    const timing = (gaps?: ReadonlySet<number>) => reliableTiming(d, input.frames, opt.hand, gaps)
    expect(timing()).toBe(true)
    expect(timing(new Set([times[0], times[4]]))).toBe(true)
    expect(timing(review.interrupted)).toBe(false)
    expect(timing(new Set([d.focus]))).toBe(false)
    expect(timing(new Set([times[3]]))).toBe(false)
  })

  it('keeps ordinary smoothing for images, front views and other modes', () => {
    const data = sequence()
    unchanged({ ...data, input: { ...data.input, kind: 'image' } })
    unchanged({ ...data, opt: { ...data.opt, direction: 'front' } })
    for (const mode of ['dribble', 'jump', 'defense'] as const)
      unchanged({ ...data, opt: { ...data.opt, mode } })
  })

  it('requires complete observations and reflected heights throughout the interval', () => {
    for (const i of [1, 2, 3]) {
      for (const j of [14, 16, 26]) {
        const data = sequence()
        data.input.frames[i].p[j].visibility = 0.54
        unchanged(data)
      }
      const missing = sequence()
      missing.reach.delete(missing.input.frames[i].t)
      unchanged(missing)
      const disagreement = sequence()
      disagreement.reach.set(disagreement.input.frames[i].t, 0.55)
      unchanged(disagreement)
    }
  })

  it('requires both neighbours verified and a short, regular interval', () => {
    for (const i of [1, 3]) {
      const data = sequence()
      data.review.verified.delete(data.input.frames[i].t)
      unchanged(data)
    }
    unchanged(sequence(0.11))
    const uneven = sequence()
    uneven.input.frames[2].t = 0.14
    uneven.reach.set(0.14, 0.8)
    unchanged(uneven)
  })

  it('requires the middle wrist below the shoulder and both neighbours well above it', () => {
    const above = sequence()
    above.input.frames[2].p[16].y = 0.39
    above.reach.set(0.08, 0.95)
    unchanged(above)
    for (const i of [1, 3]) {
      const data = sequence()
      data.input.frames[i].p[16].y = 0.37
      data.reach.set(data.input.frames[i].t, 0.15)
      data.reach.set(0.16, 0.475)
      unchanged(data)
    }
  })

  it('ignores a small middle disagreement or harmless smoothing of both neighbours', () => {
    const small = sequence()
    small.input.frames.forEach(({ p, t }, i) => {
      p[16].y = i % 2 ? 0.35 : 0.41
      small.reach.set(t, i === 2 ? 0.12 : 0.25)
    })
    unchanged(small)
    const harmless = sequence()
    harmless.input.frames[2].p[16].y = 0.42
    unchanged(harmless)
  })
})
