import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { packageStats } from '../src/components/Coach'
import type { Analysis } from '../src/database'
import { previousAnalysis, reviewShot, sameReference } from '../src/features/pose/comparison'
import { manualDelta } from '../src/features/pose/guidance'
import { interruptedDip, type Hand, type Point } from '../src/features/pose/math'

const variants = [
  'stationary',
  'pan',
  'oneFrame',
  'hiddenFoot',
  'noBend',
  'noLift',
  'noClosure',
  'levelHip',
  'levelShoulder',
] as const

// Build an older record in which a swinging leg gave the smallest knee angle.
function record(hand: Hand, mode: 'shot' | 'free', variant?: (typeof variants)[number]): Analysis {
  const s = hand === 'right' ? 1 : 0
  const radians = (deg: number) => (deg * Math.PI) / 180
  const frames = [150, 118, 155, 138, 130, 153, 168, 168].map((bend, i) => {
    const p: Point[] = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }))
    const put = (j: number, x: number, y: number) => {
      p[j] = { x: s ? x : 1 - x, y, visibility: 1 }
    }
    const lower = i === 3 || i === 4
    const shift = i >= 3 && variant !== 'stationary' ? 0.12 : 0
    const knee = radians(lower && variant === 'noBend' ? 155 : bend)
    const ankle = 0.4 + shift
    const x = ankle + 0.1 * Math.sin(knee)
    const drop = lower && !(variant === 'oneFrame' && i === 4) ? 0.03 : 0
    const y = [0.3, 0.33, 0.33, 0.33, 0.33, 0.31, 0.28, 0.28][i]
    const hip = y + 0.2 + (variant === 'levelHip' ? 0 : drop)
    const shoulder = y + (variant === 'levelShoulder' ? 0 : drop)
    put(23 + s, x, hip)
    put(25 + s, x, hip + 0.1)
    put(27 + s, ankle, hip + 0.1 - 0.1 * Math.cos(knee))
    if (variant !== 'hiddenFoot') put(28 - s, 0.38 + (variant === 'pan' ? shift : 0), 0.72)

    const elbow = lower ? (variant === 'noClosure' ? 120 : 70) : i < 5 ? 120 : 160
    const upper = radians(lower ? (variant === 'noLift' ? 90 : 20) : i < 5 ? 45 : -55)
    const forearm = upper - radians(180 - elbow)
    const ex = x + 0.1 * Math.cos(upper)
    const ey = shoulder + 0.1 * Math.sin(upper)
    put(11 + s, x, shoulder)
    put(13 + s, ex, ey)
    put(15 + s, ex + 0.1 * Math.cos(forearm), ey + 0.1 * Math.sin(forearm))
    return { t: i / 10, p }
  })
  return {
    id: 'step',
    at: 2,
    hand,
    mode,
    direction: 'side',
    confidence: 0.97,
    advice: '',
    metrics: { elbow: 120, knee: 118, trunk: 0, timing: 100, extension: 40 },
    detail: {
      frames,
      kind: 'video',
      total: frames.length,
      width: 720,
      height: 720,
      start: 0,
      end: 0.8,
      focus: 0.1,
      phases: [
        { t: 0.1, label: '沈み込み' },
        { t: 0.6, label: 'リリース推定' },
      ],
      sideShot: { version: 3, torsoVerified: true, armVerified: true, releaseReview: 'checked' },
    },
  }
}

describe('a preparatory step before a side shot', () => {
  it.each(['left', 'right'] as const)('keeps the %s observation but withholds the dip', (hand) => {
    for (const mode of ['shot', 'free'] as const) {
      const a = record(hand, mode)
      const before = structuredClone(a)
      expect(interruptedDip(a.detail!, a)).toBe(true)
      const safe = reviewShot(a)
      expect(safe.detail?.frames).toBe(a.detail?.frames)
      expect(safe.detail?.phases).toEqual([])
      expect(safe.metrics).toEqual({ elbow: 120, knee: 118, trunk: 0 })
      expect(packageStats(a)).toMatchObject({ dipUnresolved: true, metrics: safe.metrics })
      expect(a).toEqual(before)
    }
  })

  it('uses the edges of the stance when the detector switches feet', () => {
    const a = record('right', 'free')
    const d = a.detail!
    // Move the opposite ankle outward while keeping the measured side in place.
    for (const f of d.frames.slice(3, 5)) {
      for (const j of [12, 14, 16, 24, 26, 28]) f.p[j].x -= 0.12
      f.p[27].x -= 0.12
    }
    expect(interruptedDip(d, a)).toBe(true)
    d.phases = d.phases.filter((p) => p.label !== 'リリース推定')
    expect(interruptedDip(d, a)).toBe(false)
  })

  it.each(variants)('requires corroboration across consecutive frames (%s)', (variant) => {
    const a = record('right', 'free', variant)
    expect(interruptedDip(a.detail!, a)).toBe(false)
    expect(reviewShot(a)).toBe(a)
  })

  it('protects the manual and coach comparisons in either order', () => {
    const step = record('left', 'shot')
    const first = { ...record('left', 'shot', 'stationary'), id: 'first', at: 1 }
    const latest = { ...first, id: 'latest', at: 3 }
    expect(previousAnalysis(latest, [first, step])).toBe(first)
    for (const [now, old] of [
      [step, first],
      [latest, step],
    ]) {
      expect(sameReference(now, old)).toBe(false)
      expect(manualDelta(now, old, 'elbow')).toBeUndefined()
      expect(packageStats(now, old).differences).toEqual({})
    }
  })
})
