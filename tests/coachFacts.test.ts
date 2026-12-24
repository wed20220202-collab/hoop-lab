import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { coachFacts, coachKey, coachVersion, metricDelta } from '../src/coachFacts'
import { inputSchema } from '../src/coachSchema'
import { packageStats } from '../src/components/Coach'
import type { Analysis } from '../src/database'

const defense = { mode: 'defense', hand: 'right', confidence: 0.95, differences: {} } as const
const image = {
  ...defense,
  confidence: 1,
  metrics: { leftKnee: 155.5, rightKnee: 158.8, trunk: 1.2, shoulder: 1.2 },
}
const asymmetric = {
  ...defense,
  metrics: { leftKnee: 148, rightKnee: 168, trunk: 18, shoulder: 0 },
}
const equal = {
  ...defense,
  metrics: { leftKnee: 160, rightKnee: 160, trunk: 0, shoulder: 14 },
  differences: { leftKnee: 10, rightKnee: -10, trunk: -8, shoulder: 10 },
}
const current: Analysis = {
  id: 'now',
  at: 2,
  mode: 'defense',
  hand: 'right',
  direction: 'front',
  confidence: 0.95,
  metrics: equal.metrics,
  advice: '',
}
const previous: Analysis = {
  ...current,
  id: 'prior',
  at: 1,
  metrics: { leftKnee: 150, rightKnee: 170, trunk: 8, shoulder: 4 },
}

describe('AIに渡す前の計測結果', () => {
  it('A　同じ1.2°でも体幹は鉛直、肩は水平を基準にする', () => {
    const facts = coachFacts(inputSchema.parse(image))
    expect(facts.summary).toMatch(/体幹[^。]*鉛直[^。]*1\.2°/)
    expect(facts.summary).toMatch(/肩[^。]*水平[^。]*1\.2°/)
    expect(facts.summary).toMatch(/左右差[^。]*3\.3°/)
    expect(facts.kneeGap).toBe(3.3)
    expect(facts.comparison).toBe('')
    for (const row of facts.rows) {
      expect(row.previous).toBeUndefined()
      expect(row.delta).toBeUndefined()
    }
  })

  it('B　膝の左右差は絶対値。体幹18°から前傾や足の前後は推定しない', () => {
    const facts = coachFacts(inputSchema.parse(asymmetric))
    expect(facts.kneeGap).toBe(20)
    expect(facts.summary).toMatch(/鉛直[^。]*18°/)
    expect(facts.summary).toMatch(/水平[^。]*0°/)
    expect(facts.summary).toMatch(/右膝[^。]*伸び/)
    expect(facts.summary).not.toMatch(/前傾してい|足が前に出/)
    expect(facts.rows.find((r) => r.key === 'shoulder')?.value).toBe(0)
    const swapped = { ...asymmetric.metrics, leftKnee: 168, rightKnee: 148 }
    const reversed = coachFacts(inputSchema.parse({ ...defense, metrics: swapped }))
    expect(reversed.kneeGap).toBe(20)
    expect(reversed.summary).toMatch(/左膝[^。]*伸び/)
  })

  it('C　両膝160°の左右差は0°。符号付きの前回差と今回の値を区別する', () => {
    const body = packageStats(current, previous)
    expect(body).toEqual(equal)
    const facts = coachFacts(inputSchema.parse(body))
    expect(facts.kneeGap).toBe(0)
    expect(facts.summary).toMatch(/鉛直[^。]*0°/)
    expect(facts.summary).toMatch(/水平[^。]*14°/)
    expect(facts.summary).toMatch(/左右差[^。]*0°/)
    expect(facts.summary).not.toContain('8°')
    expect(facts.comparison).toContain('+10°')
    expect(facts.comparison).toMatch(/[-−]10°/)
    expect(facts.comparison).toMatch(/[-−]8°/)
    for (const [key, delta] of Object.entries(equal.differences)) {
      expect(facts.rows.find((r) => r.key === key)).toMatchObject({
        value: current.metrics[key],
        previous: previous.metrics[key],
        delta,
      })
    }
  })

  it('片膝の欠測は左右差なし。前回値がない項目と前回差0を区別する', () => {
    const now = { ...current, metrics: { leftKnee: 160, trunk: 0 } }
    const prior = { ...previous, metrics: { rightKnee: 170, trunk: 0 } }
    const body = packageStats(now, prior)
    expect(body.differences).toEqual({ trunk: 0 })
    const facts = coachFacts(inputSchema.parse(body))
    expect(facts.kneeGap).toBeUndefined()
    expect(facts.rows.find((r) => r.key === 'leftKnee')?.delta).toBeUndefined()
    expect(facts.rows.find((r) => r.key === 'trunk')).toMatchObject({ previous: 0, delta: 0 })
  })

  it('条件の異なる記録、同時刻、未来の記録とは比較しない', () => {
    const detail = {
      width: 640,
      height: 480,
      start: 0,
      end: 1,
      frames: [],
      phases: [],
      focus: 0,
      total: 1,
    }
    const now: Analysis = { ...current, detail: { ...detail, kind: 'image' } }
    const prior: Analysis = { ...previous, detail: now.detail }
    expect(packageStats(now, prior).differences).toEqual(equal.differences)
    const mismatches: Partial<Analysis>[] = [
      { direction: 'side' },
      { hand: 'left' },
      { mode: 'jump' },
      { detail: { ...detail, kind: 'video' } },
      { at: now.at },
      { at: now.at + 1 },
    ]
    for (const change of mismatches) {
      expect(packageStats(now, { ...prior, ...change }).differences).toEqual({})
    }
  })

  it('計測差は小数第2位までに丸める', () => {
    expect(metricDelta(158.8, 155.5)).toBe(3.3)
    expect(metricDelta(1.236, 1)).toBe(0.24)
    expect(metricDelta(1, 1.236)).toBe(-0.24)
    expect(metricDelta(1, 1.001)).toBe(0)
  })

  it('今回値のない差分や範囲外の前回角度を拒否する', () => {
    for (const differences of [{ elbow: 1 }, { leftKnee: -21 }, { trunk: 1 }]) {
      expect(inputSchema.safeParse({ ...equal, differences }).success).toBe(false)
    }
  })

  it('旧版の回答と前回差の異なる回答を再利用しない', () => {
    const key = coachKey(equal)
    expect(coachVersion.length).toBeGreaterThan(0)
    expect(key.startsWith(coachVersion)).toBe(true)
    expect(key).not.toBe(JSON.stringify(equal))
    expect(key).toBe(coachKey({ ...equal }))
    expect(key).not.toBe(coachKey({ ...equal, differences: {} }))
  })
})
