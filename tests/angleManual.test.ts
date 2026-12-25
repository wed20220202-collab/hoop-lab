import { describe, expect, it } from 'vitest'
import type { Analysis } from '../src/database'
import { difference, manualDelta } from '../src/features/pose/guidance'
import { angleLimit } from '../src/features/pose/uncertainty'

function record(elbow: number, confidence = 0.95): Analysis {
  return {
    id: String(elbow),
    at: 1,
    mode: 'free',
    direction: 'side',
    hand: 'right',
    confidence,
    metrics: { elbow },
    advice: '',
    detail: {
      kind: 'video',
      width: 640,
      height: 360,
      start: 0,
      end: 1,
      total: 12,
      frames: [],
      focus: 0.5,
      phases: [{ t: 0.5, label: '沈み込み' }],
      sideShot: { version: 2, torsoVerified: true },
    },
  }
}

describe('手動比較の角度差', () => {
  it('差がゼロでも同じ姿勢とは断定せず、保留範囲の両端で数値と符号を残す', () => {
    const limit = angleLimit('elbow')!
    const prior = record(90)
    for (const delta of [0, -limit, limit]) {
      const now = record(90 + delta)
      expect(manualDelta(now, prior, 'elbow')).toEqual({ delta, policy: 'hold' })
      const text = difference(now, prior, 'elbow')
      expect(text).toContain((delta > 0 ? '+' : '') + delta + '°')
      expect(text).toContain('検出誤差')
      expect(text).not.toMatch(/改善|悪化|同じです/)
    }
    for (const delta of [limit + 0.1, -limit - 0.1]) {
      const now = record(90 + delta)
      expect(manualDelta(now, prior, 'elbow')?.policy).toBe('measured')
      expect(difference(now, prior, 'elbow')).toContain('良し悪しは判断できません')
    }
  })

  it('前回または今回の骨格が不確かなときは小差より再確認を優先する', () => {
    const weak = record(90, 0.78)
    const ok = record(91)
    expect(manualDelta(weak, ok, 'elbow')?.policy).toBe('review')
    expect(manualDelta(ok, weak, 'elbow')?.policy).toBe('review')
    const unverified = record(130)
    unverified.detail!.sideShot!.torsoVerified = false
    expect(difference(ok, unverified, 'elbow')).toContain('関節の位置を確認')
  })

  it('撮影条件や基準時点が異なる記録と欠測は差を表示しない', () => {
    const now = record(90)
    const old = record(85)
    expect(difference(now, { ...old, mode: 'shot' }, 'elbow')).toBe('')
    expect(difference(now, { ...old, hand: 'left' }, 'elbow')).toBe('')
    expect(difference(now, { ...old, direction: 'front' }, 'elbow')).toBe('')
    expect(difference(now, old, 'knee')).toBe('')
    old.detail!.phases = []
    expect(difference(now, old, 'elbow')).toBe('')
  })

  it('時間と体幹長の比率の差に角度の保留条件を適用しない', () => {
    const now = record(90)
    const old = record(85)
    Object.assign(now.metrics, { timing: 83, hipRange: 12.1 })
    Object.assign(old.metrics, { timing: 84, hipRange: 12 })
    expect(difference(now, old, 'timing')).toContain('-1 ms')
    expect(difference(now, old, 'hipRange')).toContain('+0.1 pt')
    expect(manualDelta(now, old, 'timing')?.policy).toBeUndefined()
  })
})
