import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { packageStats } from '../src/components/Coach'
import { inputSchema } from '../src/coachSchema'
import type { Analysis } from '../src/database'
import { previousAnalysis, reviewShot, sameReference } from '../src/features/pose/comparison'
import { manualDelta } from '../src/features/pose/guidance'
import { measureFrames, type Hand, type Point } from '../src/features/pose/math'

// Two straight links per limb. The near foot moves while the shooting
// elbow folds. Later the hips reach their lowest point over planted feet.
function sequence(hand: Hand, firstElbow: number, twice = true) {
  const s = hand === 'right' ? 1 : 0
  const rad = (degrees: number) => (degrees * Math.PI) / 180
  const knees = new Map<number, number>()
  const mirror = new Map<number, number>()
  const make = (second: boolean) => {
    const bends = [second ? 146 : 110, 140, 158, 146, 126, 138, 159, 171, 170, 168]
    return bends.map((knee, i) => {
      const t = (i + (second ? 18 : 0)) / 10
      const shoulder = [315, 316, 330, 334, 345, 333, 305, 285, 287, 300][i]
      const elbow = [firstElbow, 106, 84, 68, 60, 75, 112, 150, 149, 146][i]
      const h = [-70, -50, -30, 0, 30, 56, 102, 147, 140, 121][i]
      const p: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }))
      const put = (j: number, x: number, y: number) => {
        p[j] = { x: s ? x / 1000 : 1 - x / 1000, y: y / 1000, visibility: 1 }
      }
      const angle = (Math.PI - rad(elbow)) / 2
      const center = Math.asin(-h / (260 * Math.cos(angle)))
      const x = 400 + 130 * Math.cos(center + angle)
      const y = shoulder + 130 * Math.sin(center + angle)
      put(11 + s, 400, shoulder)
      put(13 + s, x, y)
      put(15 + s, x + 130 * Math.cos(center - angle), shoulder - h)
      put(23 + s, 400, shoulder + 200)
      put(25 + s, 400, shoulder + 320)
      put(27 + s, 400 + 120 * Math.sin(rad(knee)), shoulder + 320 - 120 * Math.cos(rad(knee)))
      put(28 - s, !i && !second ? 495 : 290, 740)
      knees.set(t, knee)
      mirror.set(t, h / 200)
      return { t, p }
    })
  }
  const frames = [...make(false), ...(twice ? make(true) : [])]
  const input = {
    frames,
    width: 1000,
    height: 1000,
    kind: 'video' as const,
    start: 0,
    end: 3,
    total: frames.length,
  }
  const opt = { hand, mode: 'free', direction: 'side' } as const
  return { input, opt, knees, mirror }
}
describe('step at the start of a shooting clip', () => {
  it.each(['right', 'left'] as const)('retains both shots when the %s foot is moving', (hand) => {
    const { input, opt, knees, mirror } = sequence(hand, 115)
    for (const mode of ['free', 'shot'] as const) {
      const a = measureFrames(input, { ...opt, mode }, knees, mirror)
      expect(a.detail.focus).toBe(0.4)
      expect(a.detail.phases.find((v) => v.label === 'リリース推定')?.t).toBe(0.7)
      expect(a.metrics).toMatchObject({ elbow: 60, knee: 126, extension: 90, attempts: 2, spread: 0 })
      expect(a.metrics.setupElbow).toBeUndefined()
      const cut = input.frames.slice(1)
      const b = measureFrames(
        { ...input, frames: cut, total: cut.length, start: cut[0].t },
        { ...opt, mode },
        knees,
        mirror,
      )
      expect(b.detail.focus).toBe(a.detail.focus)
      expect(b.metrics.extension).toBe(a.metrics.extension)
      expect(b.metrics.attempts).toBe(2)
    }
  })
  it('keeps a corroborated count without turning an uncertain bend into a comparison', () => {
    const { input, opt, knees, mirror } = sequence('right', 115)
    knees.delete(0.4)
    const a = measureFrames(input, opt, knees, mirror)
    expect(a.detail.phases).toEqual([])
    expect(a.metrics.attempts).toBe(2)
    expect(a.metrics.extension).toBeUndefined()
    expect(a.metrics.spread).toBeUndefined()
    const single = sequence('right', 115, false)
    expect(measureFrames(single.input, opt, knees, mirror).metrics.attempts).toBe(1)
  })
  it('recovers an earlier lift only with a second bend, follow-through and hand reset', () => {
    const { input, opt, knees, mirror } = sequence('left', 140)
    const a = measureFrames(input, opt, knees, mirror)
    expect(a.detail.focus).toBe(0.4)
    expect(a.metrics).toMatchObject({ attempts: 2, extension: 90, spread: 0 })
    for (const missing of [[0.7], [0.8], [0.9], [1.8, 1.9, 2]]) {
      const truncated = new Map(mirror)
      for (const t of missing) truncated.delete(t)
      const b = measureFrames(input, opt, knees, truncated)
      expect(b.metrics.attempts).toBeUndefined()
      expect(b.detail.focus).toBe(2.2)
    }
    const stalled = new Map(mirror)
    stalled.set(0.9, stalled.get(0.7)!)
    expect(measureFrames(input, opt, knees, stalled).detail.focus).toBe(2.2)
  })
  it('projects stored observations without rewriting the recording or sending a count to the coach', () => {
    const { input, opt, knees, mirror } = sequence('right', 115)
    const fresh = measureFrames(input, opt, knees, mirror)
    const current: Analysis = { ...opt, ...fresh, at: 3, id: 'fresh', advice: '' }
    const old: Analysis = {
      ...current,
      id: 'step',
      at: 2,
      metrics: { elbow: 115, knee: 110, extension: 35, spread: 27.5, attempts: 2 },
      detail: {
        ...fresh.detail,
        focus: 0,
        phases: [
          { label: '沈み込み', t: 0 },
          { label: 'リリース推定', t: 0.7 },
        ],
        sideShot: { version: 3, torsoVerified: true, armVerified: true, releaseReview: 'checked' },
      },
    }
    const original = structuredClone(old)
    const safe = reviewShot(old)
    expect(safe.metrics).toEqual({ elbow: 115, knee: 110, attempts: 2 })
    expect(safe.detail?.phases).toEqual([])
    expect(reviewShot(safe)).toEqual(safe)
    expect(
      reviewShot({ ...old, metrics: { ...old.metrics, attempts: 3 } }).metrics.attempts,
    ).toBeUndefined()
    const older = { ...current, id: 'older', at: 1 }
    expect(previousAnalysis(current, [old, older])).toBe(older)
    for (const [a, b] of [
      [current, old],
      [old, older],
    ]) {
      expect(sameReference(a, b)).toBe(false)
      expect(manualDelta(a, b, 'elbow')).toBeUndefined()
      const packet = packageStats(a, b)
      expect(inputSchema.safeParse(packet).success).toBe(true)
      expect(packet.metrics).not.toHaveProperty('attempts')
      expect(packet.differences).toEqual({})
    }
    expect(old).toEqual(original)
  })
})
