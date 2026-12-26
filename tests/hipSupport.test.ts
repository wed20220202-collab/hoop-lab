import { describe, expect, it } from 'vitest'
import {
  hidden,
  jointAngle,
  reviewRelease,
  side,
  withoutShotPhases,
  type Hand,
  type Options,
  type Point,
  type PoseDetail,
} from '../src/features/pose/math'

const width = 512
const height = 1024
const at = 4

// Final and pre-smoothing observations at the review boundary. Translate the
// upper body together so changing hip height keeps the torso exactly 200 px.
// The upper arm is long and the elbow angle near the crossing is not a spike.
function fixture(hand: Hand = 'right', rise = [0, 0, 1, 4, 9, -1]) {
  const s = side(hand)
  const point = (x: number, y: number): Point => ({ x: x / width, y: y / height, visibility: 1 })
  const frames = [-100, -90, -40, -20, 4, 60].map((wrist, i) => {
    const p: Point[] = Array.from({ length: 33 }, () => ({ ...hidden }))
    const shoulder = 300 - rise[i]
    p[11 + s] = point(220, shoulder)
    p[13 + s] = point(i <= 1 ? 280 : 300, shoulder + [130, 145, 90, 67, 50, 30][i])
    p[15 + s] = point(i <= 1 ? 340 : 380, shoulder - wrist)
    p[23 + s] = point(220, shoulder + 200)
    p[25 + s] = point(i === 1 ? 300 : 250, 650)
    p[27 + s] = point(220, 810)
    return { t: i / 12, p }
  })
  const original = structuredClone(frames)
  original[at].p[15 + s].y = original[at].p[11 + s].y + 4 / height
  const mirror = new Map(frames.map(({ t }, i) => [t, [-0.5, -0.45, -0.2, -0.1, -0.02, 0.3][i]]))
  const opt: Options = { mode: 'free', direction: 'side', hand }
  const detail: PoseDetail = {
    kind: 'video',
    width,
    height,
    frames,
    start: 0,
    end: 0.5,
    total: frames.length,
    focus: frames[1].t,
    phases: [
      { label: 'セット', t: frames[0].t },
      { label: '沈み込み', t: frames[1].t },
      { label: '伸び上がり', t: frames[2].t },
      { label: 'リリース推定', t: frames[at].t },
    ],
    sideShot: { version: 3, armVerified: true, torsoVerified: true, timingChecked: true },
  }
  const elbow = (i: number) => jointAngle(frames[i].p, 13 + s, width, height)!
  const metrics = {
    elbow: elbow(1),
    knee: jointAngle(frames[1].p, 25 + s, width, height)!,
    trunk: 0,
    setupElbow: elbow(0),
    setupKnee: 150,
    extension: elbow(at) - elbow(1),
    timing: 83,
    attempts: 2,
    spread: 3,
  }
  return { result: { detail, metrics }, opt, frames, original, mirror }
}
type Sample = ReturnType<typeof fixture>
function check({ result, opt, original, mirror }: Sample, hold: boolean) {
  const before = structuredClone(result)
  const raw = structuredClone(original)
  const prior = structuredClone(result)
  reviewRelease(prior, opt, mirror)
  expect(prior.detail.phases.length).toBeGreaterThan(0)
  reviewRelease(result, opt, mirror, original)
  expect(result).toEqual(hold ? withoutShotPhases(before.detail, before.metrics) : prior)
  expect(result.detail.frames).toEqual(before.detail.frames)
  expect(result.detail.focus).toBe(before.detail.focus)
  expect(original).toEqual(raw)
}
function shiftTime(data: Sample, i: number, t: number) {
  const old = data.frames[i].t
  data.mirror.set(t, data.mirror.get(old)!)
  data.mirror.delete(old)
  data.frames[i].t = t
  data.original[i].t = t
}
describe('hip rise supported only at the first shoulder crossing', () => {
  it.each(['right', 'left'] as const)(
    'withholds an isolated %s lift even with a long upper arm and no elbow spike',
    (hand) => {
      for (const mode of ['shot', 'free'] as const) {
        const d = fixture(hand),
          s = side(hand)
        d.opt.mode = mode
        const prev = jointAngle(d.frames[at - 1].p, 13 + s, width, height)!
        for (const { p } of [d.original[at], d.frames[at]]) {
          expect(Math.abs(p[13 + s].x - p[11 + s].x) * width).toBeGreaterThan(40)
          expect(jointAngle(p, 13 + s, width, height)! - prev).toBeLessThan(20)
        }
        expect(d.result.metrics.extension).toBeGreaterThan(20)
        check(d, true)
      }
    },
  )
  it('includes the exact rise and a return to the dip, but excludes support on either side', () => {
    for (const [prev, peak, next, hold] of [
      [7.75, 8, 0, true],
      [7.75, 7.75, 0, false],
      [8, 9, 0, false],
      [9, 10, -1, false],
      [7, 9, 0.25, false],
      [7, 9, 8, false],
      [7, 9, 10, false],
    ] as const)
      check(fixture('right', [0, 0, 1, prev, peak, next]), hold)
  })
  it('uses the mean torso length across the clip, not just the peak', () => {
    // Moving only the setup shoulder produces a mean torso of 220 or 180 px.
    for (const [shoulder, peak, hold] of [
      [180, 8.5, false],
      [420, 7.5, true],
    ] as const) {
      const d = fixture('right', [0, 0, 1, 4, peak, 0])
      d.frames[0].p[12].y = d.original[0].p[12].y = shoulder / height
      check(d, hold)
    }
  })
  it('still requires a genuine first crossing in the filtered track and contrary raw evidence', () => {
    for (const edit of [
      (d: Sample) => {
        d.original[at].p[16].y = d.original[at].p[12].y - 1 / height
      },
      (d: Sample) => {
        d.frames[at].p[16].y = d.frames[at].p[12].y
      },
      (d: Sample) => {
        d.frames[at].p[16].y = d.frames[at].p[12].y - 17 / height
      },
      (d: Sample) => {
        d.frames[2].p[16].y = d.frames[2].p[12].y - 1 / height
      },
      (d: Sample) => {
        d.frames[at + 1].p[16].y = d.frames[at + 1].p[12].y
      },
      (d: Sample) => {
        d.original[at].t += 0.001
      },
      (d: Sample) => {
        d.original[at].p[14].visibility = 0
      },
    ]) {
      const d = fixture()
      edit(d)
      check(d, false)
    }
    const d = fixture()
    d.mirror.set(d.frames[at].t, 0)
    d.original[at].p[16].y = d.original[at].p[12].y
    d.frames[at].p[16].y = d.frames[at].p[12].y - 16 / height
    check(d, true)
  })
  it('requires all three reflected heights and visible supporting points', () => {
    for (const i of [at - 1, at, at + 1]) {
      const missing = fixture()
      missing.mirror.delete(missing.frames[i].t)
      check(missing, false)
      const other = fixture()
      other.mirror.set(other.frames[i].t, i === at ? 0.01 : 0)
      check(other, false)
      for (const j of [12, 14, 16, 24, 26, 28]) {
        const d = fixture()
        d.frames[i].p[j].visibility = 0
        check(d, false)
      }
    }
  })
  it('does not treat sparse or uneven sampling as a one-frame bounce', () => {
    for (const [left, right, hold] of [
      [0.1, 0.1, true],
      [0.1, 0.101, false],
      [0.06, 0.1, false],
      [0.125, 0.125, false],
    ] as const) {
      const d = fixture()
      shiftTime(d, at - 1, d.frames[at].t - left)
      shiftTime(d, at + 1, d.frames[at].t + right)
      check(d, hold)
    }
  })
  it('requires a selected dip and a side shot video with a current review', () => {
    for (const edit of [
      (d: Sample) => {
        d.opt.mode = 'jump'
      },
      (d: Sample) => {
        d.opt.direction = 'front'
      },
      (d: Sample) => {
        d.result.detail.kind = 'image'
      },
      (d: Sample) => {
        d.result.detail.sideShot = { version: 2, torsoVerified: true }
      },
      (d: Sample) => {
        d.result.detail.phases.splice(1, 1)
      },
      (d: Sample) => {
        d.result.detail.focus = d.frames[0].t
      },
    ]) {
      const d = fixture()
      edit(d)
      check(d, false)
    }
  })
})
