import { describe, expect, it } from 'vitest'
import {
  hidden,
  jointAngle,
  reviewRelease,
  side,
  smooth,
  withoutShotPhases,
  type Hand,
  type Options,
  type Point,
  type PoseDetail,
} from '../src/features/pose/math'

const width = 512
const height = 1024
const peak = 4

// A 200 px torso. The six wrists rise continuously, crossing the shoulder
// between samples 4 and 5. Only smoothing puts sample 4 above the shoulder.
function fixture(hand: Hand = 'right', times = [0, 0.08, 0.16, 0.24, 0.32, 0.4]) {
  const s = side(hand)
  const opt: Options = { mode: 'free', hand, direction: 'side' }
  const point = (x: number, y: number): Point => ({ x: x / width, y: y / height, visibility: 1 })
  const original = [-120, -104, -90, -70, -4, 130].map((rise, i) => {
    const p: Point[] = Array.from({ length: 33 }, () => ({ ...hidden }))
    p[11 + s] = point(220, 320)
    p[13 + s] = point(i === peak ? 250 : 290, 320)
    p[15 + s] = point(320, 320 - rise)
    p[23 + s] = point(220, 520)
    p[25 + s] = point(280, 680)
    p[27 + s] = point(220, 840)
    return { p, t: times[i] }
  })
  const frames = smooth(structuredClone(original), true)
  const reflected = new Map(times.map((t, i) => [t, [-0.6, -0.5, -0.4, -0.3, -0.03, 0.6][i]]))
  const detail: PoseDetail = {
    kind: 'video',
    width,
    height,
    start: times[0],
    end: times[5],
    total: frames.length,
    frames,
    focus: times[1],
    phases: [
      { label: 'セット', t: times[0] },
      { label: '沈み込み', t: times[1] },
      { label: '伸び上がり', t: times[2] },
      { label: 'リリース推定', t: times[peak] },
      { label: 'フォロースルー', t: times[5] },
    ],
    sideShot: { version: 3, torsoVerified: true, armVerified: true, timingChecked: true },
  }
  const metrics = {
    elbow: 106,
    knee: 130,
    trunk: 0,
    setupKnee: 135,
    setupElbow: 98,
    extension: 60,
    timing: 0,
    attempts: 2,
    spread: 8,
    hold: 0.08,
  }
  return { result: { detail, metrics }, opt, reflected, original, frames, times }
}

type Case = ReturnType<typeof fixture>

function withheld({ result, opt, reflected, original }: Case) {
  const before = structuredClone(result)
  const raw = structuredClone(original)
  reviewRelease(result, opt, reflected, original)
  expect(result).toEqual(withoutShotPhases(before.detail, before.metrics))
  expect(result.detail.phases).toEqual([])
  expect(result.detail.focus).toBe(before.detail.focus)
  expect(result.detail.frames).toEqual(before.detail.frames)
  expect(original).toEqual(raw)
}

function unchanged({ result, opt, reflected, original }: Case) {
  const previous = structuredClone(result)
  reviewRelease(previous, opt, reflected)
  reviewRelease(result, opt, reflected, original)
  expect(result).toEqual(previous)
  expect(result.detail.phases.length).toBeGreaterThan(0)
  expect(result.metrics.timing).toBe(0)
}

describe('apparent shoulder crossing at an isolated elbow peak', () => {
  it.each(['left', 'right'] as const)(
    'withholds the phases for the %s arm without selecting a later dip',
    (hand) => {
      for (const mode of ['shot', 'free'] as const) {
        const data = fixture(hand)
        const { frames, original } = data
        data.opt.mode = mode
        const joint = 13 + side(hand)
        const elbow = (p: Point[]) => jointAngle(p, joint, width, height)!
        const neighbour = Math.max(elbow(frames[3].p), elbow(frames[5].p))
        for (const p of [original[peak].p, frames[peak].p])
          expect(elbow(p) - neighbour).toBeGreaterThan(20)
        expect(original[peak].p[joint + 2].y).toBeGreaterThan(original[peak].p[joint - 2].y)
        expect(frames[peak].p[joint + 2].y).toBeLessThan(frames[peak].p[joint - 2].y)
        withheld(data)
      }
    },
  )

  it('preserves the existing release review without an original observation', () => {
    const { result, opt, reflected } = fixture()
    reviewRelease(result, opt, reflected)
    expect(result.detail.sideShot).toMatchObject({ releaseReview: 'checked' })
    expect(result.detail.phases).toHaveLength(5)
    expect(result.metrics.attempts).toBe(2)
  })

  it('allows contact with shoulder height in both original views and an 8% filtered rise', () => {
    const d = fixture()
    d.original[peak].p[16].y = 320 / height
    d.reflected.set(d.times[peak], 0)
    // Undo the five-decimal smoothing roundoff for the exact 16/200 boundary.
    for (const { p } of d.frames) p[24].y = 520 / height
    d.frames[peak].p[16].y = 304 / height
    withheld(d)
  })

  it('requires both peak angles to clear the larger neighbouring angle by 20 degrees', () => {
    for (const channel of ['original', 'frames'] as const) {
      for (const margin of [19.9, 20.1]) {
        const d = fixture()
        const p = d[channel][peak].p
        const neighbour = Math.max(...[3, 5].map((i) => jointAngle(d.frames[i].p, 14, width, height)!))
        const rad = ((180 - neighbour - margin) * Math.PI) / 180
        const dy = Math.abs(p[16].y - p[14].y) * height
        p[16].x = p[14].x + dy / Math.tan(rad) / width
        expect(jointAngle(p, 14, width, height)! - neighbour).toBeCloseTo(margin, 6)
        if (margin < 20) unchanged(d)
        else withheld(d)
      }
    }
  })

  it('requires an isolated peak in both trajectories and a short original upper arm', () => {
    for (const change of [
      (d: Case) => {
        d.original[peak].p[14].x = 260 / width
      }, // exactly 20% of the torso
      (d: Case) => {
        d.original[peak].p[16].x = 252 / width
      },
      (d: Case) => {
        d.frames[peak].p[16].x = 292 / width
      },
      (d: Case) => {
        d.frames[3].p[16].y = 324 / height
      },
      (d: Case) => {
        d.frames[5].p[16].y = 316 / height
      },
    ]) {
      const d = fixture()
      change(d)
      unchanged(d)
    }
  })

  it('does not suppress an earlier hand lift, a real crossing, a reset or an out-of-band rise', () => {
    for (const change of [
      (d: Case) => {
        d.frames[2].p[16].y = d.original[2].p[16].y = 270 / height
      },
      (d: Case) => {
        d.original[peak].p[16].y = 319 / height
      },
      (d: Case) => {
        d.frames[peak].p[16].y = 320 / height
      },
      (d: Case) => {
        d.frames[peak].p[16].y = 303 / height
      },
      (d: Case) => {
        d.frames[5].p[16].y = d.original[5].p[16].y = 390 / height
      },
    ]) {
      const d = fixture()
      change(d)
      unchanged(d)
    }
  })

  it('requires three consecutive supporting reflected observations', () => {
    for (const i of [3, 4, 5]) {
      const missing = fixture()
      missing.reflected.delete(missing.times[i])
      unchanged(missing)
      const contrary = fixture()
      contrary.reflected.set(contrary.times[i], i === peak ? 0.01 : 0)
      unchanged(contrary)
    }
  })

  it('respects time alignment, a 0.2 s window and the interval ratio limit', () => {
    withheld(fixture('right', [0, 0.1, 0.2, 0.3, 0.4, 0.5]))
    withheld(fixture('right', [0, 0.08, 0.16, 0.24, 0.32, 0.44]))
    unchanged(fixture('right', [0, 0.1, 0.2, 0.3, 0.4, 0.501]))
    unchanged(fixture('right', [0, 0.08, 0.16, 0.24, 0.3, 0.4]))
    const shifted = fixture()
    shifted.original[peak].t += 0.001
    unchanged(shifted)
    const missing = fixture()
    missing.original.splice(peak, 1)
    unchanged(missing)
  })

  it('cannot validate a peak across a missing joint or an unavailable torso', () => {
    for (const i of [3, 4, 5]) {
      for (const j of [12, 14, 16, 24, 26, 28]) {
        const d = fixture()
        d.frames[i].p[j].visibility = 0.54
        unchanged(d)
      }
    }
    for (const j of [12, 14, 16, 24]) {
      const d = fixture()
      d.original[peak].p[j].visibility = 0.54
      unchanged(d)
    }
  })

  it('is restricted to a side video with a selected dip and version 3 review', () => {
    for (const change of [
      (d: Case) => {
        d.opt.direction = 'front'
      },
      (d: Case) => {
        d.opt.mode = 'dribble'
      },
      (d: Case) => {
        d.result.detail.kind = 'image'
      },
      (d: Case) => {
        d.result.detail.sideShot = { version: 2, torsoVerified: true }
      },
      (d: Case) => {
        d.result.detail.focus = d.times[0]
      },
      (d: Case) => {
        d.result.detail.phases.splice(1, 1)
      },
    ]) {
      const d = fixture()
      change(d)
      unchanged(d)
    }
  })
})
