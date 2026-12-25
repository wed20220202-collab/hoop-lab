import 'fake-indexeddb/auto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Analysis } from '../src/database'
import {
  isUnresolvedSideShot,
  localChanges,
  previousAnalysis,
  sameReference,
} from '../src/features/pose/comparison'
import { difference, manualDelta } from '../src/features/pose/guidance'
import Results from '../src/features/pose/Results'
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

  it.each(['shot', 'free'] as const)(
    '%s　両方の骨格を照合できても、代表コマ同士の差は出さない',
    (mode) => {
      const now = record(110)
      const prior = record(80)
      now.at = 2
      for (const row of [now, prior]) {
        row.mode = mode
        row.metrics.hipRange = 10
        row.detail!.phases = []
        row.detail!.sideShot = { version: 3, torsoVerified: true, armVerified: true, timingChecked: true }
        expect(isUnresolvedSideShot(row)).toBe(true)
      }
      expect(previousAnalysis(now, [prior])).toBeUndefined()
      expect(sameReference(now, prior)).toBe(false)
      expect(manualDelta(now, prior, 'elbow')).toBeUndefined()
      expect(difference(now, prior, 'elbow')).toBe('')
      expect(localChanges(now, prior)).toEqual([])
      expect(manualDelta(now, prior, 'hipRange')).toBeUndefined()

      // The presence of a dip elsewhere in the clip does not identify this frame.
      prior.detail!.phases = [
        { t: 0.4, label: '沈み込み' },
        { t: 0.5, label: 'リリース推定' },
      ]
      now.detail!.phases = [{ t: 0.5, label: '沈み込み' }]
      expect(isUnresolvedSideShot(prior)).toBe(true)
      expect(isUnresolvedSideShot(now)).toBe(false)
      expect(manualDelta(now, prior, 'elbow')).toBeUndefined()
      expect(manualDelta(prior, now, 'elbow')).toBeUndefined()
      const older = { ...now, at: 0, id: 'older', metrics: { elbow: 90 } }
      expect(previousAnalysis(now, [prior, older])).toBe(older)
      expect(previousAnalysis(prior, [older])).toBeUndefined()
      expect(manualDelta(now, older, 'elbow')?.delta).toBe(20)
    },
  )

  it('静止画・正面の動画・他種目は沈み込みがなくても従来の基準で比較する', () => {
    const shot = record(90)
    const detail = { ...shot.detail!, phases: [], sideShot: undefined }
    const cases: Analysis[] = [
      { ...shot, detail: { ...detail, kind: 'image' } },
      { ...shot, direction: 'front', detail },
      { ...shot, mode: 'defense', detail },
      { ...shot, mode: 'dribble', detail },
      { ...shot, mode: 'jump', detail },
    ]
    for (const a of cases) {
      const prior = { ...a, id: 'prior', at: 0, metrics: { elbow: 80 } }
      expect(isUnresolvedSideShot(a)).toBe(false)
      expect(previousAnalysis(a, [prior])).toBe(prior)
      expect(manualDelta(a, prior, 'elbow')?.delta).toBe(10)
    }
  })

  it('手動比較では代表コマの計測値を残し、差を表示できない理由を示す', () => {
    const now = record(110)
    const prior = record(80)
    now.at = 2
    for (const row of [now, prior]) {
      row.detail!.phases = []
      row.detail!.frames = [{ t: 0.5, p: Array(33).fill({ x: 0.5, y: 0.5, visibility: 1 }) }]
    }
    const html = renderToStaticMarkup(
      createElement(Results, {
        analysis: now,
        history: [prior],
        compare: prior.id,
        flipped: false,
        onReset: () => {},
      }),
    )
    const text = html.replace(/<[^>]+>/g, '')
    expect(text).toContain('沈み込みの時点をそろえられないため、差は表示しません')
    expect(text).toContain('110°')
    expect(text).toContain('80°')
    expect(text).not.toContain('+30°')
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
