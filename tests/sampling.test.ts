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
        const exact = i === 0 ? start : (Math.round(start * 12) + i) / 12
        expect(t).toBeGreaterThanOrEqual(exact - 1e-10)
        expect(t).toBeLessThan(exact + 0.0001)
      })
    }
  })
  it('keeps interior side-shot timestamps unchanged when the trim handle moves', () => {
    const end = 2.75
    const full = sampleTimes(0, end, true)
    for (const start of [0.01, 1 / 30, 0.04, 1 / 24, 0.06, 0.1, 0.32, 1.75]) {
      const times = sampleTimes(start, end, true)
      expect(times[0]).toBe(start)
      expect(times[1] - start).toBeGreaterThanOrEqual(1 / 24 - 1e-10)
      expect(times[1] - start).toBeLessThan(1 / 8 + 0.0001)
      expect(times.slice(1)).toEqual(full.filter((t) => t >= times[1]))
    }
    expect(sampleTimes(0.04, end, true)).toContain(0.4167)
    expect(sampleTimes(0.04, end, false)).not.toContain(0.4167)
  })
  it('preserves short selections, adaptive sampling and the exclusive end', () => {
    expect(sampleTimes(0.04, 0.09, true)).toEqual([0.04])
    expect(sampleTimes(0.04, 0.24, true)).toEqual([0.04, 0.1234, 0.2067])
    expect(sampleTimes(0.04, 30.04, true)[1]).toBe(0.2067)
    for (const length of [0.05, 0.999, 1, 15, 15.001, 30]) {
      for (const start of [0, 0.001, 1 / 24, 0.07, 12.34, 90.123]) {
        const grid = sampleTimes(start, start + length, true)
        expect(grid.length).toBeLessThanOrEqual(180)
        expect(grid[0]).toBe(start)
        expect(grid.at(-1)!).toBeLessThan(start + length - 0.001)
        expect(grid.every((t, i) => !i || t > grid[i - 1])).toBe(true)
      }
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
      expect(invertedArtifact(poses, prior, 1920, 1080, 0.5)).toBe(true)
      expect(invertedArtifact(poses, undefined, 1920, 1080)).toBe(false)
      expect(invertedArtifact(poses, pose(0.7, 1), 1920, 1080)).toBe(false)
    }
    for (const poses of [[a], [a, a], [a, pose(0.6, 1)], [a, pose(0.4, -1)], [a, b, a]]) {
      expect(invertedArtifact(poses, prior, 1920, 1080)).toBe(false)
    }
    b[27] = hidden
    expect(invertedArtifact([a, b], prior, 1920, 1080)).toBe(false)
  })
  function overlappingPair() {
    const up = Array<Point>(33).fill(hidden), ghost = Array<Point>(33).fill(hidden)
    up[11] = up[12] = point(0.5, 0.35)
    up[13] = point(0.58, 0.45)
    up[15] = point(0.6, 0.55)
    up[23] = up[24] = point(0.5, 0.55)
    up[27] = point(0.5, 0.93)
    ghost[11] = ghost[12] = point(0.5, 0.82)
    ghost[13] = point(0.48, 0.89)
    ghost[15] = up[27]
    ghost[23] = ghost[24] = point(0.5, 0.62)
    ghost[25] = point(0.53, 0.59)
    ghost[27] = up[15]
    return { up, ghost }
  }
  it('requires a recent stable upright track for displaced inverted duplicates', () => {
    const { up, ghost } = overlappingPair()
    const pair = [up, ghost]
    expect(invertedArtifact(pair, up, 960, 540)).toBe(false)
    for (const dt of [0, -0.1, 0.301, NaN]) {
      expect(invertedArtifact(pair, up, 960, 540, dt)).toBe(false)
    }
    expect(invertedArtifact(pair, up, 960, 540, 0.3)).toBe(true)
    expect(invertedArtifact([ghost, up], up, 960, 540, 0.08)).toBe(true)
    expect(invertedArtifact(pair, undefined, 960, 540, 0.08)).toBe(false)
    const moved = up.map((p) => ({ ...p, x: p.x + 0.03 }))
    expect(invertedArtifact(pair, moved, 960, 540, 0.08)).toBe(false)
    for (const poses of [[up, up], [up, moved], [ghost], [ghost, ghost], [up, ghost, up]]) {
      expect(invertedArtifact(poses, up, 960, 540, 0.08)).toBe(false)
    }
  })
  it('requires both reversed limb overlaps on one visible side and unambiguous torsos', () => {
    const { up, ghost } = overlappingPair()
    const drop = () => invertedArtifact([up, ghost], up, 960, 540, 0.08)
    ghost[27] = point(0.54, 0.4) // midway along the upper arm
    expect(drop()).toBe(true)
    for (const i of [11, 12, 13, 15, 23, 24, 25, 27]) {
      const saved = ghost[i]
      ghost[i] = hidden
      expect(drop()).toBe(false)
      ghost[i] = saved
    }
    ghost[27] = point(0.65, 0.45)
    expect(drop()).toBe(false)
    ghost[27] = point(0.6, 0.58) // near the arm, but too close to hip height
    expect(drop()).toBe(false)
    ghost[27] = up[15]
    ghost[15] = point(0.6, 0.93)
    ghost[16] = up[27] // the other wrist alone cannot complete this chain
    expect(drop()).toBe(false)
    ghost[15] = up[27]
    ghost[12] = point(0.5, 0.82, 0.89)
    expect(drop()).toBe(false)
    ghost[12] = point(0.8, 0.82)
    expect(drop()).toBe(false)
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
      detail: { kind: 'video', phases: [{ label: '沈み込み', t: 0 }], focus: 0 },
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
