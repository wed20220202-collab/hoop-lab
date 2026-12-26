import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { coachFacts, coachKey } from '../src/coachFacts'
import { inputSchema } from '../src/coachSchema'
import { packageStats } from '../src/components/Coach'
import type { Analysis } from '../src/database'
import { difference, manualDelta } from '../src/features/pose/guidance'
import { anglePolicy } from '../src/features/pose/uncertainty'
import { prepareCoach } from '../worker/src/coaching'

const base = {
  mode: 'dribble',
  hand: 'right',
  confidence: 0.99,
  metrics: { leftKnee: 179.8, rightKnee: 179.3, trunk: 5.1, shoulder: 1.2 },
  differences: { leftKnee: -0.2, rightKnee: -0.3, trunk: 0.4, shoulder: 0.7 },
} as const

describe('伸展量の差に重なる二つの肘角のずれ', () => {
  it.each(['shot', 'free'] as const)('%s で符号を残して端末とコーチの判定を合わせる', (mode) => {
    const shot = (elbow: number, extension: number, at: number): Analysis => ({
      at,
      id: String(at),
      mode,
      hand: 'right',
      direction: 'side',
      confidence: 0.95,
      advice: '',
      metrics: { elbow, extension },
    })
    for (const sign of [-1, 1]) {
      const old = shot(80, 70, 1)
      const now = shot(80 - sign * 9, 70 + sign * 17, 2)
      const result = { delta: sign * 17, policy: 'hold' }
      expect(manualDelta(now, old, 'extension')).toEqual(result)
      const text = difference(now, old, 'extension')
      expect(text).toContain(sign > 0 ? '+17°' : '-17°')
      expect(text).toContain('リリース推定時')
      expect(text).not.toContain('差が15°以内')
      const input = inputSchema.parse(packageStats(now, old))
      const facts = coachFacts(input)
      expect(facts.rows.find((r) => r.key === 'extension')).toMatchObject(result)
      expect(facts.comparisonNote).toContain('沈み込み時')
      const coach = prepareCoach(input)
      expect(coach.context.changes.find((x) => x.includes('伸展量'))).toContain('判定保留')
      const weak = { ...old, confidence: 0.79 }
      expect(manualDelta(now, weak, 'extension')?.policy).toBe('review')
      const reviewed = coachFacts(inputSchema.parse(packageStats(now, weak)))
      expect(reviewed.rows.find((r) => r.key === 'extension')?.policy).toBe('review')
    }
  })
  it('両端の境界を含め、一方だけが目安を超える差と欠測を区別する', () => {
    for (const s of [-1, 1]) {
      const compare = (swing: number, dip: number) => anglePolicy('extension', s * swing, false, s * dip)
      expect(compare(30, -15)).toBe('hold')
      expect(compare(21.1, -6.1)).toBe('hold')
      expect(compare(21.11, -6.1)).toBe('measured')
      expect(compare(20, -15.01)).toBe('measured')
      expect(compare(17, 0)).toBe('measured')
      expect(compare(15, 19)).toBe('hold')
      expect(anglePolicy('extension', 17 * s)).toBe('measured')
      expect(anglePolicy('spread', 17 * s, false, -9 * s)).toBe('measured')
    }
    const input = {
      ...base,
      metrics: { elbow: 75, extension: 80 },
      differences: { elbow: -9, extension: 17 },
    }
    expect(coachFacts(input).rows.find((r) => r.key === 'extension')?.policy).toBe('measured')
    const legacy = coachFacts({ ...input, mode: 'free', differences: { extension: 17 } })
    expect(legacy.rows.find((r) => r.key === 'extension')?.policy).toBe('measured')
  })
})

describe('角度の判定を保留しても計測値を残す', () => {
  it.each([
    ['elbow', 15],
    ['setupElbow', 15],
    ['extension', 15],
    ['spread', 15],
    ['leftKnee', 15],
    ['rightKnee', 15],
    ['knee', 10],
    ['setupKnee', 10],
    ['trunk', 5],
    ['shoulder', 5],
    ['leanSD', 5],
  ] as const)('%s は両方の境界を含め、少し超えたら測定差だけを示す', (key, threshold) => {
    for (const sign of [-1, 1]) {
      expect(anglePolicy(key, 0)).toBe('hold')
      expect(anglePolicy(key, sign * threshold)).toBe('hold')
      expect(anglePolicy(key, sign * (threshold - 0.01))).toBe('hold')
      expect(anglePolicy(key, sign * (threshold + 0.01))).toBe('measured')
      expect(anglePolicy(key, sign * (threshold + 30), true)).toBe('review')
    }
    expect(anglePolicy(key, NaN)).toBeUndefined()
  })
  it('正面のわずかな左右差と各膝の前回差を区別し、生成文で評価を追加させない', () => {
    const facts = coachFacts(base)
    expect(facts.kneeGap).toBe(0.5)
    expect(facts.summary).toContain('左右差0.5°')
    expect(facts.summary).not.toMatch(/のほうが|同じ角度/)
    const p = prepareCoach(base)
    expect(p.context.changes.every((v) => v.includes('判定保留'))).toBe(true)
    expect(p.context.findings).toContain('膝の左右差は判定保留')
    for (const focus of p.context.topics) {
      for (const phrase of [
        '上達したフォーム',
        '悪化した姿勢',
        '良くなった動き',
        '膝の左右のずれ',
        '改善した角度',
      ]) {
        const data = p.assemble({
          focus,
          practice: p.context.menus[0],
          watch: phrase,
          purpose: phrase,
          cue: phrase + 'に注目してみよう。',
        })
        const point = data.improvements[0]
        expect(point.observation).toContain('左膝（投影） -0.2°')
        expect(point.observation).toContain('肩と水平の差 +0.7°')
        expect(point.reason).toContain('判定保留')
        expect(point.reason).toContain('検出誤差')
        expect(JSON.stringify(data)).not.toContain(phrase)
        expect(point.reason + point.action).not.toContain('同じ角度')
      }
    }
  })
  it('初回・欠測・計測上のゼロ・時間との混在を区別する', () => {
    const facts = coachFacts({
      ...base,
      metrics: { trunk: 4, knee: 142, timing: 38, hold: 1.23 },
      differences: { trunk: 0, timing: -1, hold: 0.1 },
    })
    expect(facts.rows.map((r) => r.policy)).toEqual([undefined, 'hold', undefined, undefined])
    expect(facts.comparison).toContain('鉛直の差 0°')
    expect(facts.comparison).toContain('-1 ms')
    expect(facts.comparison).toContain('+0.1 秒')
    expect(coachFacts({ ...base, differences: {} }).comparisonNote).toBe('')
    expect(
      coachFacts({ ...base, differences: { trunk: 5.01 }, confidence: 0.8 }).rows.find(
        (r) => r.key === 'trunk',
      )?.policy,
    ).toBe('measured')
  })
  it('前回0.78のフリースローは今回0.97でも大きい角度差を保留。端末の履歴や前回の信頼度は渡さない', () => {
    const now: Analysis = {
      mode: 'free',
      hand: 'right',
      direction: 'side',
      confidence: 0.97,
      at: 2,
      id: 'now',
      advice: '',
      metrics: { elbow: 84.5, knee: 116.4, timing: 83 },
    }
    const prev = {
      ...now,
      at: 1,
      id: 'prev',
      confidence: 0.78,
      metrics: { elbow: 93.7, knee: 98.5, timing: 83 },
    }
    const input = packageStats(now, prev)
    expect(input).toEqual({
      mode: 'free',
      hand: 'right',
      metrics: now.metrics,
      confidence: 0.97,
      differences: { elbow: -9.2, knee: 17.9, timing: 0 },
      comparisonUncertain: true,
    })
    expect(packageStats(now, { ...prev, hand: 'left' })).not.toHaveProperty('comparisonUncertain')
    expect(inputSchema.safeParse({ ...input, comparisonUncertain: 'yes' }).success).toBe(false)
    expect(inputSchema.safeParse({ ...input, differences: {} }).success).toBe(false)
    const plan = prepareCoach(inputSchema.parse(input))
    expect(plan.context.changes.join()).not.toMatch(/増加|減少/)
    const data = plan.assemble({
      focus: plan.context.topics[0],
      practice: plan.context.menus[0],
      watch: '',
      purpose: '',
      cue: '',
    })
    expect(data.improvements[0].observation).toContain('右膝 +17.9°')
    expect(data.improvements[0].reason).toContain('すべて判定保留')
    expect(coachKey(input)).not.toEqual(coachKey(packageStats(now, { ...prev, confidence: 0.95 })))
    expect(coachKey(input)).not.toContain('measured-v11:')
  })
  it('一部保留とすべて保留を混同せず、別の単位に角度の基準を適用しない', () => {
    const p = prepareCoach({
      ...base,
      mode: 'jump',
      metrics: { leftKnee: 139.8, rightKnee: 178.9, trunk: 0.7, shoulder: 1.4 },
      differences: { leftKnee: 15.4, rightKnee: 11.4, trunk: -0.4, shoulder: -2.6 },
    })
    expect(p.context.changes[0]).toBe('左膝（投影）は増加')
    for (const focus of p.context.topics) {
      const r = p.assemble({ focus, practice: p.context.menus[0], watch: '', purpose: '', cue: '' })
        .improvements[0]
      expect(r.reason).toContain('右膝（投影）・体幹・肩の前回差')
      expect(r.reason).not.toContain('左膝（投影）')
    }
  })
})
