import { describe, expect, it } from 'vitest'
import { shotMotion } from '../src/features/pose/math'

type Frame = Parameters<typeof shotMotion>[0][number]

function sequence() {
  // Knee, elbow, hip y, wrist height relative to shoulder. A low opening
  // straddles shoulder height while the player starts a deeper drive.
  const frames: Frame[] = [
    [151, 89, 107, -52], [138, 81, 112, -48], [123, 71, 118, -45],
    [136, 86, 111, -43], [146, 100, 109, -21], [144, 114, 105, 4],
    [128, 104, 115, 30], [118, 92, 121, 42], [105, 85, 129, 41],
    [122, 89, 117, 33], [143, 118, 102, 39], [158, 147, 89, 64],
    [169, 169, 83, 81], [166, 166, 89, 82], [152, 158, 97, 70],
  ].map(([knee, elbow, y, h], i) => ({
    t: i / 12, scale: 100, knee, elbow, m: {},
    shoulder: { x: 0, y: y - 100 },
    hip: { x: 0, y },
    wrist: { x: 45, y: y - 100 - h },
    ankle: { x: 10, y: 240 },
    left: { x: -10, y: 239 },
    right: { x: 10, y: 240 },
  }))
  const mirror = new Map(frames.map((q) => [q.t, (q.shoulder!.y - q.wrist!.y) / 100]))
  return { frames, mirror }
}

function measure({ frames, mirror }: ReturnType<typeof sequence>) {
  return shotMotion(frames, 100, undefined, mirror)
}

describe('shoulder crossing before the main shot', () => {
  it('uses the deeper dip and the complete extension only after two-view confirmation', () => {
    const test = sequence()
    expect(shotMotion(test.frames, 100).extra.attempts).toBe(2)
    const result = measure(test)
    expect(result.extra.attempts).toBeUndefined()
    expect(result.extra.extension).toBe(84)
    expect(result.phases.find((p) => p.label === '沈み込み')?.t).toBe(8 / 12)
    expect(result.phases.find((p) => p.label === 'リリース推定')?.t).toBe(1)
  })

  it('leaves the first event intact if the next shot is unfinished', () => {
    const test = sequence()
    test.frames.length = 11
    expect(measure(test)).toEqual(shotMotion(test.frames, 100))
  })

  it('requires an unbroken movement, matching reflection and a stronger second lift', () => {
    for (const change of [
      ({ mirror }) => mirror.delete(6 / 12),
      ({ mirror }) => mirror.set(5 / 12, 0.54),
      ({ frames }) => frames.splice(7, 1),
      ({ frames }) => { frames[6].wrist = undefined },
      ({ frames }) => { frames[7].elbow = null },
      ({ frames }) => { frames[8].ankle = undefined },
      ({ frames }) => { frames[5].ankle!.y -= 20 },
      ({ frames }) => { frames[5].elbow = 157 },
      ({ frames }) => { frames[9].wrist!.y = frames[9].shoulder!.y + 10 },
      ({ frames }) => { frames[9].wrist!.y = frames[9].shoulder!.y - 24 },
    ] as ((s: ReturnType<typeof sequence>) => void)[]) {
      const test = sequence()
      change(test)
      expect(measure(test)).toEqual(shotMotion(test.frames, 100))
    }
  })

  it('does not merge a prolonged raised catch and reset', () => {
    const test = sequence()
    for (const [i, h] of [[7, 95], [8, 80], [9, 65]]) {
      const q = test.frames[i]
      q.wrist!.y = q.shoulder!.y - h
      test.mirror.set(q.t, h / 100)
    }
    expect(measure(test).extra.attempts).toBe(2)
  })

  it('allows one early foot movement only with visible ground contact', () => {
    const test = sequence()
    test.frames[3].ankle!.y -= 20
    test.frames[3].right!.y -= 20
    expect(measure(test).extra.attempts).toBeUndefined()
    test.frames[3].left!.y -= 20
    expect(measure(test).extra.attempts).toBe(2)
    test.frames[3].left = undefined
    expect(measure(test).extra.attempts).toBe(2)
  })
})
