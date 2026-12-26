import { describe, expect, it } from 'vitest'
import { reliableTiming } from '../src/features/pose/arm'
import { hidden, side, type Hand, type Point } from '../src/features/pose/math'
import { reobservedWrist, wristGaps } from '../src/features/pose/wrist'

const image = { width: 960, height: 720 }
function pose(hand: Hand, y: number, strength = 0.97) {
  const s = side(hand)
  const p: Point[] = Array.from({ length: 33 }, () => ({ ...hidden }))
  for (const [i, x, v] of [
    [11, 0.4, 0.4],
    [13, 0.5, 0.45],
    [15, 0.54, y],
    [23, 0.4, 0.65],
    [25, 0.43, 0.75],
    [27, 0.4, 0.9],
  ]) {
    p[i + s] = { x: s ? x : 1 - x, y: v, visibility: i === 15 ? strength : 0.98 }
  }
  return p
}

function sequence(hand: Hand, n = 2) {
  const other = hand === 'right' ? 'left' : 'right'
  const frames = Array.from({ length: n + 2 }, (_, i) => ({
    t: i / 12,
    p: pose(hand, 0.43 - i * 0.05, i > 0 && i <= n ? 0.4 : 0.97),
  }))
  const reflected = new Map(frames.map(({ t }, i) => [t, pose(other, 0.43 - i * 0.05)]))
  const weak = frames[1].p
  const full = pose(hand, 0.375)
  const reverse = pose(other, 0.375)
  const fromLite = reflected.get(frames[1].t)!
  const find = () => wristGaps(frames, reflected, hand, image)
  const update = (a = [full], b = [reverse]) => reobservedWrist(weak, fromLite, a, b, hand, image)
  return { frames, reflected, weak, full, reverse, fromLite, find, update }
}

describe('a brief loss of wrist visibility during the lift', () => {
  it('requires original detections across the interval for peak timing', () => {
    const { frames, update } = sequence('right', 1)
    const measured = frames.map((f, i) => (i === 1 ? { t: f.t, p: update()! } : f))
    const detail = {
      ...image,
      frames: measured,
      focus: 0,
      kind: 'video' as const,
      start: 0,
      end: 0.25,
      total: 3,
      phases: [{ label: 'リリース推定', t: frames[2].t }],
    }
    expect(reliableTiming(detail, frames, 'right')).toBe(false)
    expect(reliableTiming(detail, measured, 'right')).toBe(true)
  })
  it.each(['left', 'right'] as const)('confirms the %s wrist with the native Full detection', (hand) => {
    const { weak, frames, full, find, update } = sequence(hand)
    expect(find()).toEqual([frames.slice(1, 3)])
    const p = update()
    expect(p).toBeDefined()
    expect(weak[15 + side(hand)].visibility).toBe(0.4)
    for (let j = 0; j < 33; j++) expect(p![j]).toBe(j === 15 + side(hand) ? full[j] : weak[j])
    expect(sequence(hand, 1).find()).toHaveLength(1)
  })
  it('requires visible bookends and continuous samples on both sides', () => {
    expect(sequence('right', 3).find()).toEqual([])
    for (const i of [0, 3]) {
      const a = sequence('right')
      a.frames[i].p[16] = hidden
      expect(a.find()).toEqual([])
    }
    const b = sequence('right')
    b.frames[3].t += 0.04
    expect(b.find()).toEqual([])
    const c = sequence('right')
    c.frames[1].p[14] = hidden
    expect(c.find()).toEqual([])
  })
  it('leaves an unconfirmed hand, an offscreen wrist and a descending pair untouched', () => {
    const a = sequence('right')
    a.reflected.delete(a.frames[2].t)
    expect(a.find()).toEqual([])
    const b = sequence('right')
    b.frames[1].p[16].x = 1.1
    expect(b.find()).toEqual([])
    const c = sequence('right')
    c.frames[3].p[16].y = 0.52
    expect(c.find()).toEqual([])
    const d = sequence('right')
    d.frames[1].p[15] = { ...d.frames[1].p[16], visibility: 0.9 }
    expect(d.find()).toEqual([])
  })
  it('rejects missing or duplicate poses and conflicting joint estimates', () => {
    const a = sequence('right')
    expect(a.update([])).toBeUndefined()
    expect(a.update([a.full, a.full])).toBeUndefined()
    expect(a.update([a.full], [])).toBeUndefined()
    a.reverse[15].visibility = 0.3
    expect(a.update()).toBeUndefined()
    const b = sequence('right')
    b.full[16].x += 0.025
    expect(b.update()).toBeUndefined()
    const c = sequence('right')
    c.fromLite[13].y += 0.06
    expect(c.update()).toBeUndefined()
    const d = sequence('right')
    d.full[15] = { ...d.full[16] }
    expect(d.update()).toBeUndefined()
  })
  it('checks angle agreement even when every joint is nearby', () => {
    const a = sequence('right')
    a.full[14].x -= 0.016
    a.reverse[13].x -= 0.016
    expect(a.update()).toBeUndefined()
  })
})
