import { describe, expect, it } from 'vitest'
import { shotMotion } from '../src/features/pose/math'

type Frame = Parameters<typeof shotMotion>[0][number]

// Synthetic positions in pixels. The wrist moves down in the image as the
// jumper descends, but remains high relative to the shoulder.
function shot(elbows: number[]): Frame[] {
  return elbows.map((elbow, i) => {
    const shoulder = [100, 120, 108, 94, 77, 62, 60, 81, 88][i] ?? 88
    const reach = [-10, -20, 6, 30, 36, 45, 75, 73, 73][i] ?? 73
    return {
      t: i / 10,
      scale: 100,
      knee: [140, 90, 132, 152, 160][i] ?? 165,
      elbow,
      hip: { x: 0, y: shoulder + 100 },
      shoulder: { x: 0, y: shoulder },
      wrist: { x: 20, y: shoulder - reach },
      ankle: undefined,
      left: undefined,
      right: undefined,
      m: {},
    }
  })
}

function release(seq: Frame[]) {
  return shotMotion(seq, 100).phases.find((p) => p.label === 'リリース推定')?.t
}

describe('shot extension endpoint', () => {
  it('follows renewed extension beyond a pause, including the descent of a jumper', () => {
    const seq = shot([79, 70, 74, 102, 99, 121, 154, 166, 165])
    expect(release(seq)).toBe(0.7)
    expect(shotMotion(seq, 100).extra).toEqual({
      setupKnee: 140,
      setupElbow: 79,
      extension: 96,
      timing: 400,
      hold: 0.1,
    })
  })

  it('waits through a three-frame pause at 12 fps before the main opening', () => {
    const seq = shot([79, 70, 74, 102, 100, 100, 100, 125, 155, 168, 166])
    seq.forEach((q, i) => (q.t = i / 12))
    expect(release(seq)).toBe(0.75)
    expect(shotMotion(seq, 100).extra.extension).toBe(98)
  })

  it('withholds a small early peak when the rising wrist disappears during a pause', () => {
    const seq = shot([79, 70, 74, 102, 99, 121, 154, 166, 165])
    seq[5].wrist = undefined
    expect(shotMotion(seq, 100)).toEqual({ phases: [], extra: {} })
  })

  it('keeps the first plateau despite a one-frame fluctuation in the hold', () => {
    const seq = shot([79, 70, 74, 102, 120, 144, 163, 163, 171, 162, 163])
    expect(release(seq)).toBe(0.6)
    expect(shotMotion(seq, 100).extra.hold).toBe(0.4)
  })

  it('does not join an earlier peak to a later rise across a gap or a hidden joint', () => {
    const seq = shot([79, 70, 74, 114, 114, 130, 151, 166, 165])
    const gap = seq.map((q, i) => (i < 5 ? q : { ...q, t: q.t + 0.25 }))
    expect(release(gap)).toBe(0.3)
    seq[5].wrist = undefined
    expect(release(seq)).toBe(0.3)
  })

  it('does not cross a new knee bend while the wrist remains raised', () => {
    const seq = shot([79, 70, 74, 114, 114, 130, 151, 166, 165])
    seq[5].knee = 118
    expect(release(seq)).toBe(0.3)
  })

  it('does not assert a release on a small arm adjustment or an unfinished rise', () => {
    for (const seq of [shot([79, 70, 74, 85, 85]), shot([79, 70, 74, 102, 120, 144])]) {
      expect(shotMotion(seq, 100)).toEqual({ phases: [], extra: {} })
    }
  })
})
