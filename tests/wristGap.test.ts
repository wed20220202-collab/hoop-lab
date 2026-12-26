import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { packageStats } from '../src/components/Coach'
import { inputSchema } from '../src/coachSchema'
import type { Analysis } from '../src/database'
import { prepareCoach } from '../worker/src/coaching'
import { interruptedDip, measureFrames, side, type Hand, type Point } from '../src/features/pose/math'
import {
  previousAnalysis,
  referencePoint,
  reviewShot,
  sameReference,
} from '../src/features/pose/comparison'
import { manualDelta } from '../src/features/pose/guidance'

// The two sides start with the same angles. Only one arm loses tracking.
// The torso is 160 px tall, so the existing rise threshold is 6.4 px.
function sequence(hand: Hand, missing = 15, beforeKnee = 90, rise = 16) {
  const width = 1600,
    height = 800
  const frames = [beforeKnee, 110, 135, 155, 165, 165].map((k, i) => {
    const p: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }))
    const y = [320 + rise, 320, 300, 280, 260, 260][i]
    const elbow = ([65, 70, 98, 130, 166, 166][i] * Math.PI) / 180
    const knee = (k * Math.PI) / 180
    for (const s of [0, 1]) {
      const set = (joint: number, dx: number, dy: number) => {
        p[joint + s] = { x: (700 + 200 * s + dx) / width, y: (y + dy) / height, visibility: 1 }
      }
      set(11, 0, 0)
      set(13, 0, -64)
      set(15, 64 * Math.sin(elbow), -64 + 64 * Math.cos(elbow))
      set(23, 0, 160)
      set(25, 0, 240)
      set(27, 80 * Math.sin(knee), 240 - 80 * Math.cos(knee))
    }
    if (!i) p[missing + side(hand)].visibility = 0.54
    return { t: i / 12, p }
  })
  return { frames, kind: 'video' as const, total: frames.length, width, height, start: 0, end: 0.5 }
}

describe('an arm gap when the shooting leg is already extending', () => {
  it.each(['left', 'right'] as const)('keeps the %s frame without claiming a dip', (hand) => {
    for (const mode of ['free', 'shot'] as const) {
      const opt = { hand, mode, direction: 'side' } as const
      for (const hidden of [13, 15]) {
        const input = sequence(hand, hidden)
        const result = measureFrames(input, opt)
        expect(result.detail.focus).toBe(1 / 12)
        expect(result.detail.frames).toBe(input.frames)
        expect(result.detail.phases).toEqual([])
        expect(result.metrics).toMatchObject({ knee: 110, elbow: 70 })
        expect(result.metrics).toHaveProperty('hipRange')
        expect(result.metrics).not.toHaveProperty('extension')
        expect(result.metrics).not.toHaveProperty('timing')
        const opposite = hand === 'left' ? 'right' : 'left'
        const other = measureFrames(input, { ...opt, hand: opposite })
        expect(other.detail.phases.find((p) => p.label === '沈み込み')?.t).toBe(0)
      }
    }
  })

  it('requires both measured leg changes and keeps a descent into the visible dip', () => {
    const opt = { hand: 'right', mode: 'free', direction: 'side' } as const
    const dip = (input: ReturnType<typeof sequence>) =>
      measureFrames(input, opt).detail.phases.find((p) => p.label === '沈み込み')?.t
    expect(dip(sequence('right', 15, 102, 16))).toBe(1 / 12)
    expect(dip(sequence('right', 15, 90, 6.39))).toBe(1 / 12)
    expect(dip(sequence('right', 15, 90, 6.41))).toBeUndefined()
    expect(dip(sequence('right', 15, 145, -16))).toBe(1 / 12)
    const incomplete = sequence('right')
    incomplete.frames[0].p[28].visibility = 0
    expect(dip(incomplete)).toBe(1 / 12)
    const start = sequence('right')
    start.frames.shift()
    expect(dip(start)).toBe(1 / 12)
  })

  it.each(['left', 'right'] as const)(
    'protects %s history, comparisons and the coach on read',
    (hand) => {
      const opt = { hand, mode: 'shot', direction: 'side' } as const
      const safe = measureFrames(sequence(hand), opt)
      const valid = measureFrames(sequence(hand, 15, 145, -16), opt)
      const sideShot = {
        version: 3,
        torsoVerified: true,
        armVerified: true,
        releaseReview: 'checked',
      } as const
      const current: Analysis = {
        ...opt,
        ...valid,
        id: 'new',
        at: 3,
        advice: '',
        detail: { ...valid.detail, sideShot },
      }
      const old: Analysis = {
        ...current,
        at: 2,
        id: 'old',
        detail: { ...safe.detail, phases: valid.detail.phases, sideShot },
        metrics: { ...safe.metrics, extension: 96, setupKnee: 123, timing: 80, attempts: 2, spread: 5 },
      }
      const original = structuredClone(old)
      const before = { ...current, id: 'before', at: 1 }
      const reviewed = reviewShot(old)
      expect(referencePoint(old)).toBe('動画の代表コマ')
      expect(reviewed.detail?.phases).toEqual([])
      expect(reviewed.detail?.sideShot).not.toHaveProperty('releaseReview')
      expect(reviewed.metrics).toEqual(safe.metrics)
      expect(previousAnalysis(current, [old, before])).toBe(before)
      for (const [a, b] of [
        [old, before],
        [current, old],
      ]) {
        expect(sameReference(a, b)).toBe(false)
        expect(manualDelta(a, b, 'elbow')).toBeUndefined()
        const stats = inputSchema.parse(packageStats(a, b))
        expect(stats.differences).toEqual({})
        if (a === old) {
          expect(stats.dipUnresolved).toBe(true)
          expect(stats.metrics).toEqual({ elbow: 70, knee: 110, trunk: 0 })
          const coach = prepareCoach(stats)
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
      expect(interruptedDip(old.detail!, { ...opt, hand: hand === 'left' ? 'right' : 'left' })).toBe(
        false,
      )
      expect(interruptedDip(old.detail!, { ...opt, mode: 'jump' })).toBe(false)
      expect(interruptedDip(old.detail!, { ...opt, direction: 'front' })).toBe(false)
      expect(old).toEqual(original)
    },
  )
})
