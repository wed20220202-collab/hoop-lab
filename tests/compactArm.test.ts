import 'fake-indexeddb/auto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Coach, packageStats } from '../src/components/Coach'
import { inputSchema } from '../src/coachSchema'
import type { Analysis } from '../src/database'
import { compactShotElbow, reviewShot } from '../src/features/pose/comparison'
import { manualDelta } from '../src/features/pose/guidance'
import {
  compactArm,
  hidden,
  measureFrames,
  side,
  type Hand,
  type Point,
} from '../src/features/pose/math'
import { draw } from '../src/features/pose/overlay'

function pose(hand: Hand, overlap: boolean) {
  const s = side(hand)
  const p: Point[] = Array(33).fill(hidden)
  function set(i: number, x: number, y: number) {
    p[i + s] = { x: x / 800, y: y / 400, visibility: 0.99 }
  }
  set(11, 300, 100)
  set(13, overlap ? 315 : 360, 100)
  set(15, overlap ? 305 : 360, overlap ? 107 : 40)
  set(23, 300, 200)
  set(25, 320, 260)
  set(27, 300, 320)
  return p
}

function record(when = -1, hand: Hand = 'right'): Analysis {
  const frames = [0, 1, 2, 3].map((i) => ({ t: i / 12, p: pose(hand, i === when) }))
  return {
    id: String(when),
    at: 100,
    hand,
    mode: 'free',
    direction: 'side',
    confidence: 0.94,
    advice: '',
    metrics: {
      elbow: 30,
      knee: 107,
      setupElbow: 70,
      setupKnee: 136,
      extension: 109,
      timing: 83,
      spread: 4,
      attempts: 2,
      hold: 0.4,
    },
    detail: {
      width: 800,
      height: 400,
      kind: 'video',
      total: 4,
      start: 0,
      end: 0.3,
      frames,
      focus: 1 / 12,
      phases: [
        { label: 'セット', t: 0 },
        { label: '沈み込み', t: 1 / 12 },
        { label: 'リリース推定', t: 3 / 12 },
      ],
      sideShot: {
        version: 3,
        torsoVerified: true,
        armVerified: false,
        timingChecked: true,
        releaseReview: 'checked',
      },
    },
  }
}

describe('横向きシュートの腕が小さく重なる場合', () => {
  it.each(['right', 'left'] as const)(
    '%s 局面を維持し、過去と今回のどちらからも不確かな角度差を除外する',
    (hand) => {
      const saved = record(1, hand)
      const before = structuredClone(saved)
      const result = reviewShot(saved)
      expect(compactShotElbow(saved)).toBe(true)
      expect(result.detail).toBe(saved.detail)
      expect(result.metrics).toEqual({
        knee: 107,
        setupElbow: 70,
        setupKnee: 136,
        attempts: 2,
        hold: 0.4,
      })
      expect(reviewShot(result)).toBe(result)
      for (const pair of [
        [saved, record(-1, hand)],
        [record(-1, hand), saved],
      ]) {
        const [a, b] = pair
        const now = { ...a, at: 200 }
        const data = inputSchema.parse(packageStats(now, b))
        for (const k of ['elbow', 'extension', 'spread', 'timing'] as const) {
          expect(manualDelta(now, b, k)).toBeUndefined()
          expect(data.differences[k]).toBeUndefined()
        }
        expect(manualDelta(now, b, 'knee')?.delta).toBe(0)
        expect(data.differences.knee).toBe(0)
        const html = renderToStaticMarkup(createElement(Coach, { analysis: now, previous: b }))
        expect(html).toContain('肩・肘・手首を見分けにくい')
      }
      expect(saved).toEqual(before)
    },
  )
  it('新規の代表コマでも短縮した肘を数値化しない', () => {
    const x = record(1)
    const d = x.detail!
    const out = measureFrames({ ...d, frames: [d.frames[1]], total: 1 }, x)
    expect(out.metrics.elbow).toBeUndefined()
    expect(out.metrics.knee).toBeDefined()
    expect(out.detail.focus).toBe(1 / 12)
  })
  it('セット・途中・終点でそれぞれ関係する値だけを保留する', () => {
    const base = record().metrics
    const { setupElbow, ...exceptSetup } = base
    expect(reviewShot(record(0)).metrics).toEqual(exceptSetup)
    const { timing, ...exceptTiming } = base
    expect(reviewShot(record(2)).metrics).toEqual(exceptTiming)
    const { extension, hold, spread, ...after } = exceptTiming
    expect(reviewShot(record(3)).metrics).toEqual(after)
  })
  it('短縮が一辺だけ、手首が肩と重なるだけ、肘が伸びている場合は残す', () => {
    const p = pose('right', true)
    const ok = () => compactArm(p, 'right', 800, 400)
    expect(ok()).toBe(true)
    p[16] = { x: 330 / 800, y: 100 / 400, visibility: 1 }
    expect(ok()).toBe(false)
    p[16] = { x: 300 / 800, y: 60 / 400, visibility: 1 }
    expect(ok()).toBe(false)
    p[16] = p[12]
    p[14] = { x: 360 / 800, y: 100 / 400, visibility: 1 }
    expect(ok()).toBe(false)
    p[24] = p[12]
    expect(ok()).toBe(false)
  })
  it('画像・正面・他種目・座標がない履歴は変更しない', () => {
    const a = record(1)
    for (const x of [
      { ...a, direction: 'front' as const },
      { ...a, mode: 'dribble' as const },
      { ...a, detail: { ...a.detail!, kind: 'image' as const } },
      { ...a, detail: { ...a.detail!, frames: [] } },
    ])
      expect(reviewShot(x)).toBe(x)
  })
  it('再生中の角度ラベルは計測と同じ条件で肘だけを保留する', () => {
    const frame = record(1).detail!.frames[1]
    const labels: string[] = []
    const c = new Proxy(
      { fillText: (s: string) => labels.push(s), measureText: () => ({ width: 30 }) },
      { get: (t, k) => Reflect.get(t, k) ?? (() => {}) },
    )
    const canvas = { getContext: () => c } as unknown as HTMLCanvasElement
    for (const sideShotVideo of [true, false]) {
      labels.length = 0
      draw(canvas, { width: 800, height: 400, frame, hand: 'right', mirror: true, sideShotVideo })
      expect(labels.some((v) => v.startsWith('右肘'))).toBe(!sideShotVideo)
      expect(labels.some((v) => v.startsWith('右膝'))).toBe(true)
    }
  })
})
