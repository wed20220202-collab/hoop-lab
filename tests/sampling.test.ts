import { describe, expect, it } from 'vitest'
import { invertedArtifact, sampleTimes, verifyTorso } from '../src/features/pose/sampling'
import { hidden, type Point } from '../src/features/pose/math'
import { sameReference } from '../src/features/pose/comparison'
import { guidance } from '../src/features/pose/guidance'
import type { Analysis } from '../src/database'

describe('sampling and side shot geometry', () => {
  it('preserves the exact first frame of a trimmed clip, including fractional boundaries', () => {
    for (const start of [1 / 30, 1 / 60, 1.234567]) {
      for (const sideShot of [false, true]) {
        for (const length of [2, 30]) {
          const grid = sampleTimes(start, start + length, sideShot)
          expect(grid[0]).toBe(start)
          expect(grid[1]).toBeGreaterThan(start)
          expect(grid.at(-1)).toBeLessThan(start + length)
        }
      }
    }
  })
  it('keeps side-shot samples on or after a frame boundary at 30 and 60 fps', () => {
    const times = sampleTimes(0, 3, true)
    expect(times).toHaveLength(36)
    expect(times[10]).toBe(0.8334)
    expect(times[22]).toBe(1.8334)
    expect(times[12]).toBe(1)
    expect(sampleTimes(0, 3)[10]).toBe(0.8333)
    for (const start of [0, 0.2, 1.1234]) {
      const grid = sampleTimes(start, start + 3, true)
      expect(grid[0]).toBe(start)
      grid.forEach((t, i) => {
        const exact = start + i / 12
        expect(t).toBeGreaterThanOrEqual(exact - 1e-10)
        expect(t).toBeLessThan(exact + 0.0001)
      })
    }
  })
  it('fixes the seek grid independent of inference time and uses the recorded timestamp', () => {
    const start = 1.1234
    const times = sampleTimes(start, start + 2.536)
    expect(times).toHaveLength(31)
    expect(times.slice(0, 4)).toEqual([1.1234, 1.2067, 1.2901, 1.3734])
    expect(times[12]).toBe(2.1234)
    expect(sampleTimes(0, 1.96863)[5]).toBe(0.4167)
    expect(sampleTimes(start, start + 2.536)).toEqual(times)
    const long = sampleTimes(0, 30)
    expect(long).toHaveLength(180)
    expect(long.at(-1)).toBeLessThan(30)
    expect(new Set(long).size).toBe(180)
  })
  const point = (x: number, y: number, visibility = 1) => ({ x, y, visibility })
  it('drops only a coincident inverted track and preserves multiple-person rejection', () => {
    const pose = (x: number, sign: number) => {
      const p = Array<Point>(33).fill(hidden)
      p[11] = p[12] = point(x, 0.55 - sign * 0.15)
      p[23] = p[24] = point(x, 0.55)
      p[27] = point(x, 0.55 + sign * 0.25)
      return p
    }
    const prior = pose(0.31, 1), a = pose(0.3, 1), b = pose(0.305, -1)
    for (const poses of [[a, b], [b, a], [b]]) {
      expect(invertedArtifact(poses, prior, 1920, 1080)).toBe(true)
      expect(invertedArtifact(poses, undefined, 1920, 1080)).toBe(false)
      expect(invertedArtifact(poses, pose(0.7, 1), 1920, 1080)).toBe(false)
    }
    for (const poses of [[a], [a, a], [a, pose(0.6, 1)], [a, pose(0.4, -1)], [a, b, a]]) {
      expect(invertedArtifact(poses, prior, 1920, 1080)).toBe(false)
    }
    b[27] = hidden
    expect(invertedArtifact([a, b], prior, 1920, 1080)).toBe(false)
  })
  function pair(s: number) {
    const orig: Point[] = Array(33).fill(hidden),
      flipped: Point[] = Array(33).fill(hidden)
    orig[11 + s] = point(0.52, 0.25)
    orig[23 + s] = point(0.4, 0.55)
    orig[13 + s] = point(0.55, 0.35)
    flipped[12 - s] = point(0.52, 0.25, 0.9)
    flipped[24 - s] = point(0.58, 0.55, 0.93)
    return { orig, flipped }
  }
  it.each(['left', 'right'] as const)(
    'maps %s joints back without mutating or replacing limbs',
    (hand) => {
      const s = hand === 'left' ? 0 : 1
      const { orig, flipped } = pair(s)
      const result = verifyTorso(orig, flipped, hand, 720, 1280)!
      expect(result[11 + s]).toEqual(point(0.5, 0.25, 0.9))
      expect(result[23 + s].x).toBe(0.41)
      expect(result[13 + s]).toEqual(orig[13 + s])
      expect(orig[11 + s].x).toBe(0.52)
    },
  )
  it('rejects occlusion, opposite shoulder mismatch and large spatial disagreement in pixels', () => {
    const { orig, flipped } = pair(1)
    expect(verifyTorso(orig, undefined, 'right', 720, 1280)).toBeUndefined()
    flipped[11] = point(0.52, 0.25, 0.4)
    expect(verifyTorso(orig, flipped, 'right', 720, 1280)).toBeUndefined()
    flipped[11] = point(0.7, 0.25)
    expect(verifyTorso(orig, flipped, 'right', 1280, 720)).toBeUndefined()
    orig[24] = hidden
    expect(verifyTorso(orig, flipped, 'right', 720, 1280)).toBeUndefined()
  })
  it('does not compare new side shots with legacy estimates', () => {
    const old = {
      mode: 'shot',
      hand: 'right',
      direction: 'side',
      detail: { kind: 'video', phases: [], focus: 0 },
    } as unknown as Analysis
    const next: Analysis = {
      ...old,
      detail: { ...old.detail!, sideShot: { version: 2, torsoVerified: true } },
    }
    expect(sameReference(old, next)).toBe(false)
    expect(sameReference(next, next)).toBe(true)
    expect(sameReference(old, old)).toBe(true)
  })
  it('prefers a fresh capture when landmarks are unreliable', () => {
    const cue = guidance(
      {
        mode: 'shot',
        direction: 'side',
        hand: 'right',
        confidence: 0.65,
        metrics: { timing: 0, knee: 120 },
      },
      true,
    )
    expect(cue.advice).toContain('参考')
    expect(cue.advice).not.toContain('同時')
  })
})
