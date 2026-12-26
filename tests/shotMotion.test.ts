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

// Knee, elbow, hip y, height of the hand above the shoulder. The arm
// starts to open while the player is already bending into a deeper dip.
function lift(): Frame[] {
  return [
    [155, 83, 104, -45],
    [145, 82, 108, -43],
    [126, 76, 114, -39],
    [143, 82, 105, -37],
    [154, 91, 96, -12],
    [142, 109, 103, 12],
    [121, 105, 111, 32],
    [103, 98, 119, 40],
    [96, 91, 124, 38],
    [111, 93, 117, 35],
    [139, 115, 103, 43],
    [159, 147, 86, 61],
    [171, 168, 76, 82],
    [165, 167, 79, 84],
  ].map(([knee, elbow, y, height], i) => ({
    knee,
    elbow,
    scale: 100,
    t: i / 10,
    hip: { x: 0, y },
    shoulder: { x: 0, y: y - 100 },
    wrist: { x: 30, y: y - 100 - height },
    ankle: { x: 0, y: 240 },
    left: undefined,
    right: undefined,
    m: {},
  }))
}

describe('shot preparation', () => {
  it('measures the full drive after a continuous hand lift and keeps the original setup', () => {
    const { phases, extra } = shotMotion(lift(), 100)
    expect(phases).toEqual([
      { label: 'セット', t: 0 },
      { label: '沈み込み', t: 0.8 },
      { label: '伸び上がり', t: 0.9 },
      { label: 'リリース推定', t: 1.2 },
      { label: 'フォロースルー', t: 1.3 },
    ])
    expect(extra).toEqual({ setupKnee: 155, setupElbow: 83, extension: 77, timing: 100, hold: 0.1 })
  })

  it('keeps the only completed candidate if a deeper bend ends without another release', () => {
    expect(release(lift().slice(0, 12))).toBe(0.5)
  })

  it('keeps a later independent throw, including its contribution to spread', () => {
    const second = shot([79, 70, 74, 102, 120, 144, 163, 163, 163]).map((q) => ({ ...q, t: q.t + 1.4 }))
    const seq = [...lift(), ...second]
    expect(release(seq)).toBe(1.2)
    expect(shotMotion(seq, 100).extra).toMatchObject({ extension: 77, attempts: 2, spread: 8 })
  })

  it('keeps separate candidates when a reset, jump or interruption is possible', () => {
    const changes: ((seq: Frame[]) => void)[] = [
      (seq) => {
        seq[9].wrist!.y = seq[9].shoulder!.y - 8
      },
      (seq) => {
        seq[6].ankle!.y -= 15
      },
      (seq) => {
        seq[6].ankle = undefined
      },
      (seq) => {
        seq[7].wrist = undefined
      },
      (seq) => {
        seq.splice(6, 1)
      },
    ]
    for (const alter of changes) {
      const seq = lift()
      alter(seq)
      expect(release(seq)).toBe(0.5)
      expect(shotMotion(seq, 100).extra.attempts).toBe(2)
    }
  })
})
