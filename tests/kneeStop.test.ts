import { describe, expect, it } from 'vitest'
import { reviewRelease, type PoseDetail } from '../src/features/pose/math'

function frame(t: number, knee: number, elbow: number, lift: number) {
  const point = (x: number, y: number) => ({ x, y, visibility: 1 })
  const p = Array.from({ length: 33 }, () => point(0.5, 0.5))
  p[12] = point(0.4, 0.4)
  p[14] = point(0.6, 0.4)
  p[16] = point(0.6 - lift / Math.tan((elbow * Math.PI) / 180), 0.4 - lift)
  p[24] = point(0.4, 0.6)
  p[26] = point(0.4, 0.75)
  const rad = (knee * Math.PI) / 180
  p[28] = point(0.4 + 0.15 * Math.sin(rad), 0.75 - 0.15 * Math.cos(rad))
  return { t, p }
}

function fixture() {
  const frames = [
    frame(0, 155, 110, 0.06),
    frame(0.08, 157, 102, 0.08),
    frame(0.16, 158, 128, 0.085),
    frame(0.25, 135, 145, 0.11),
  ]
  const original = structuredClone(frames)
  original[3] = frame(0.25, 160, 147, 0.12)
  const detail: PoseDetail = {
    width: 500,
    height: 500,
    start: 0,
    end: 0.33,
    total: frames.length,
    focus: 0,
    frames,
    kind: 'video',
    phases: [
      { label: '沈み込み', t: 0 },
      { label: 'リリース推定', t: 0 },
      { label: 'フォロースルー', t: 0.08 },
    ],
    sideShot: { version: 3, armVerified: true, torsoVerified: true, timingChecked: true },
  }
  const input = { detail, metrics: { elbow: 84, extension: 26, timing: 0, hold: 0.2 } }
  const knees = new Map([
    [0, 154],
    [0.08, 154],
    [0.16, 155],
    [0.25, 157],
  ])
  const wrists = new Map([
    [0, 0.25],
    [0.08, 0.35],
    [0.16, 0.45],
    [0.25, 0.55],
  ])
  function run() {
    reviewRelease(input, { mode: 'shot', direction: 'side', hand: 'right' }, wrists, original, knees)
    return detail.sideShot?.version === 3 ? detail.sideShot.releaseReview : undefined
  }
  return { original, knees, wrists, detail, input, run }
}

describe('checking a knee bend after the selected release', () => {
  it('withholds only the endpoint when both arm tracks continue through a smoothing artifact', () => {
    const f = fixture()
    const before = structuredClone(f.detail.frames)
    expect(f.run()).toBe('ambiguous')
    expect(f.input.metrics).toEqual({ elbow: 84 })
    expect(f.detail.phases).toEqual([{ label: '沈み込み', t: 0 }])
    expect(f.detail.frames).toEqual(before)
  })
  it('stops at a bend supported by the original or reflected leg', () => {
    const a = fixture(),
      b = fixture()
    a.original[2] = frame(0.16, 130, 135, 0.09)
    b.knees.set(0.25, 130)
    expect(a.run()).toBe('checked')
    expect(b.run()).toBe('checked')
  })
  it('does not join observations across a landing, a gap or a missing joint', () => {
    const a = fixture(),
      b = fixture(),
      c = fixture()
    a.detail.phases.push({ label: '着地推定', t: 0.16 })
    b.original[1].t = 0.1
    c.original[2].p[16].visibility = 0
    for (const f of [a, b, c]) expect(f.run()).toBe('checked')
  })
  it('needs two later observations with greater extension in both tracks', () => {
    const a = fixture(),
      b = fixture()
    a.original[2] = frame(0.16, 155, 108, 0.09)
    b.original[3] = frame(0.25, 155, 141, 0.055)
    expect(a.run()).toBe('checked')
    expect(b.run()).toBe('checked')
  })
  it('needs a rising reflected hand when the original wrist drops', () => {
    const a = fixture(),
      b = fixture()
    for (const f of [a, b]) f.original[1] = frame(0.08, 155, 102, -0.04)
    b.wrists.delete(0.08)
    expect(a.run()).toBe('ambiguous')
    expect(b.run()).toBe('checked')
  })
})
