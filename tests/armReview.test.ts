import 'fake-indexeddb/auto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { coachFacts } from '../src/coachFacts'
import { inputSchema } from '../src/coachSchema'
import { Coach, packageStats } from '../src/components/Coach'
import { db, guest, type Analysis } from '../src/database'
import { makeBackup, parseBackup, restore, wipe } from '../src/database/transfer'
import { manualDelta, difference, guidance } from '../src/features/pose/guidance'
import type { PoseDetail } from '../src/features/pose/math'
import Results from '../src/features/pose/Results'

const legacy = { version: 2, torsoVerified: true } as const
const checked = { version: 3, torsoVerified: true, armVerified: true } as const
const fallback = { ...checked, armVerified: false }
const timed = { ...checked, timingChecked: true } as const
const reviewed = { ...timed, releaseReview: 'checked' } as const
const ambiguous = { ...timed, releaseReview: 'ambiguous' } as const

function shot(at: number, sideShot: PoseDetail['sideShot']): Analysis {
  return {
    id: String(at),
    at,
    mode: 'shot',
    hand: 'right',
    direction: 'side',
    confidence: 0.98,
    metrics: { elbow: 60 + 30 * at, trunk: 4 },
    advice: '',
    detail: {
      kind: 'video',
      width: 640,
      height: 360,
      start: 0,
      end: 1,
      total: 1,
      frames: [{ t: 0.5, p: Array(33).fill({ x: 0.5, y: 0.2, visibility: 1 }) }],
      phases: [{ t: 0.5, label: '沈み込み' }],
      focus: 0.5,
      sideShot,
    },
  }
}

describe('横からのシュートでの腕の照合', () => {
  it.each(['shot', 'free'] as const)('%s　リリースの確認方法が違っても沈み込みとセットの角度差を残す', (mode) => {
    for (const [a, b] of [[reviewed, timed], [timed, reviewed], [timed, timed], [reviewed, reviewed]]) {
      const now = shot(2, a)
      const prior = shot(1, b)
      now.mode = prior.mode = mode
      Object.assign(now.metrics, {
        setupKnee: 110, extension: 65, timing: 0, hold: 0.2, spread: 4, attempts: 2,
      })
      Object.assign(prior.metrics, {
        setupKnee: 104, extension: 45, timing: 83, hold: 0.1, spread: 2, attempts: 3,
      })
      const sent = inputSchema.parse(packageStats(now, prior))
      const same = a === b
      expect(sent.metrics).toMatchObject({ extension: 65, timing: 0, hold: 0.2, spread: 4 })
      expect(sent.differences).toEqual({
        elbow: 30, trunk: 0, setupKnee: 6,
        ...(same && { extension: 20, timing: -83, hold: 0.1, spread: 2 }),
      })
      expect(manualDelta(now, prior, 'elbow')?.delta).toBe(30)
      for (const key of ['extension', 'timing', 'hold', 'spread', 'attempts']) {
        expect(!!manualDelta(now, prior, key)).toBe(same)
        expect(difference(now, prior, key).includes('リリースの確認方法が異なる')).toBe(!same)
      }
      const html = renderToStaticMarkup(createElement(Coach, { analysis: now, previous: prior }))
      expect(html.includes('リリースの確認方法が異なる')).toBe(!same)
      expect(html).not.toContain('時間差の確認方法が異なる')
    }
  })

  it('リリース未特定の記録では沈み込みとリリースを区別し、前回との差は測れた項目だけにする', () => {
    const a = shot(2, ambiguous)
    const b = shot(1, reviewed)
    Object.assign(b.metrics, { extension: 60, timing: 83, hold: 0.2, spread: 3 })
    expect(guidance(a, true).advice).toContain('沈み込みは確認')
    expect(guidance(a, true).advice).toContain('リリースの時点を特定できません')
    const html = renderToStaticMarkup(createElement(Coach, { analysis: a, previous: b }))
    expect(html).toContain('リリースとフォロースルー')
    expect(html).not.toContain('ピーク時間差は表示しません')
    expect(html).not.toContain('リリースの確認方法が異なる')
    expect(html).toContain('右肘 120°')
    expect(packageStats(a, b).differences).toEqual({ elbow: 30, trunk: 0 })
    expect(packageStats(a, b)).not.toHaveProperty('dipUnresolved')
    const next = shot(3, reviewed)
    Object.assign(next.metrics, { extension: 70, timing: 0, hold: 0.4, spread: 5 })
    expect(difference(next, a, 'timing')).toContain('比較対象のリリース時点')
    const after = renderToStaticMarkup(createElement(Coach, { analysis: next, previous: a }))
    expect(after).toContain('前回のリリース時点を特定できなかった')
    expect(packageStats(next, a).differences).toEqual({ elbow: 30, trunk: 0 })
    expect(packageStats(next, a).metrics.timing).toBe(0)
    // Never reintroduce a stale value from an inconsistent imported record.
    Object.assign(a.metrics, { extension: 45, timing: 100, hold: 0.6, spread: 4, attempts: 2 })
    expect(packageStats(a, b).metrics).toEqual({ elbow: 120, trunk: 4 })
    expect(packageStats(next, a).differences).toEqual({ elbow: 30, trunk: 0 })
    expect(manualDelta(next, a, 'extension')).toBeUndefined()
  })

  it('履歴の伸展量のばらつきには同じ確認方法で計測できた記録だけを使う', () => {
    const now = shot(4, reviewed)
    const old = shot(3, timed)
    const missing = shot(2, ambiguous)
    const prior = shot(1, reviewed)
    now.metrics.extension = 60
    old.metrics.extension = 20
    prior.metrics.extension = 50
    const render = (analysis: Analysis, history: Analysis[]) =>
      renderToStaticMarkup(
        createElement(Results, {
          analysis, history, compare: history[0].id, flipped: false, onReset: () => {},
        }),
      )
    expect(render(now, [old, missing, prior])).toContain('直近 2 本で、肘の伸展量のばらつきは 5°')
    expect(render(now, [old, missing])).not.toContain('本で、肘の伸展量のばらつき')
    expect(render(missing, [prior, old])).not.toContain('本で、肘の伸展量のばらつき')
    expect(render(now, [missing])).toContain('リリース未特定')
    expect(render(now, [old])).toContain('確認方法が異なります')
  })

  it('時間差の確認方法が異なる履歴でも、同じ基準の角度は比較できる', () => {
    const now = shot(2, { ...checked, timingChecked: true })
    const prior = shot(1, checked)
    now.metrics.timing = 0
    prior.metrics.timing = 83
    expect(manualDelta(now, prior, 'timing')).toBeUndefined()
    expect(manualDelta(prior, now, 'timing')).toBeUndefined()
    expect(difference(now, prior, 'timing')).toContain('確認方法')
    const sent = inputSchema.parse(packageStats(now, prior))
    expect(sent.differences).toEqual({ elbow: 30, trunk: 0 })
    expect(sent.metrics.timing).toBe(0)
    const markup = renderToStaticMarkup(createElement(Coach, { analysis: now, previous: prior }))
    expect(markup).toContain('時間差の確認方法が異なる')
    const rechecked = shot(1, { ...checked, timingChecked: true })
    rechecked.metrics.timing = 83
    expect(packageStats(now, rechecked).differences.timing).toBe(-83)
    expect(manualDelta(now, rechecked, 'timing')?.delta).toBe(-83)
  })
  it('計測できない時間差を同時や局面の欠測と混同しない', () => {
    const prior = shot(1, checked)
    const now = shot(2, checked)
    prior.metrics.extension = 50
    now.metrics.extension = 55
    now.metrics.timing = 0
    const sent = inputSchema.parse(packageStats(now, prior))
    expect(sent.metrics.timing).toBe(0)
    expect(sent.differences).not.toHaveProperty('timing')
    expect(difference(now, prior, 'timing')).toContain('比較対象')
    expect(guidance(prior, true).advice).toContain('判定を保留')
    expect(guidance(prior, true).next).not.toContain('区切り')
    expect(guidance(now, true).advice).toContain('ほぼ同時')
    prior.confidence = 0.76
    expect(renderToStaticMarkup(createElement(Coach, { analysis: prior }))).toContain(
      'ピーク時間差は表示しません',
    )
    expect(renderToStaticMarkup(createElement(Coach, { analysis: now }))).not.toContain(
      'ピーク時間差は表示しません',
    )
  })
  it('旧方式と再確認の成否を復元し、再確認の結果を欠いた新方式は受け付けない', async () => {
    await wipe()
    await db.profiles.put(guest)
    const shots = [
      shot(1, legacy),
      shot(2, checked),
      shot(3, fallback),
      shot(4, { ...checked, timingChecked: true }),
      { ...shot(5, reviewed), metrics: { elbow: 100, extension: 50 } },
      { ...shot(6, ambiguous), metrics: { elbow: 90 } },
    ]
    await db.formAnalyses.bulkAdd(shots)
    const backup = await makeBackup()
    await restore(parseBackup(backup))
    expect(await db.formAnalyses.orderBy('at').toArray()).toEqual(shots)
    const invalid = JSON.parse(backup)
    invalid.data.formAnalyses[4].detail.sideShot.releaseReview = 'unknown'
    expect(() => parseBackup(JSON.stringify(invalid))).toThrow()
    invalid.data.formAnalyses[4].detail.sideShot.releaseReview = 'checked'
    delete invalid.data.formAnalyses[1].detail.sideShot.armVerified
    expect(() => parseBackup(JSON.stringify(invalid))).toThrow()
  })

  it('前回か今回で腕を再確認できなければ、数値は残して全角度の判定を保留する', () => {
    for (const currentFailed of [true, false]) {
      const now = shot(2, currentFailed ? fallback : checked)
      const prior = shot(1, currentFailed ? checked : fallback)
      expect(manualDelta(now, prior, 'elbow')).toEqual({ delta: 30, policy: 'review' })
      const input = inputSchema.parse(packageStats(now, prior))
      expect(input.comparisonUncertain).toBe(true)
      expect(input.differences).toEqual({ elbow: 30, trunk: 0 })
      expect(coachFacts(input).rows.map((row) => row.policy)).toEqual(['review', 'review'])
      const html = renderToStaticMarkup(createElement(Coach, { analysis: now, previous: prior }))
      expect(html).toContain('画面上の推定値')
      expect(html).toContain('「沈み込み」で')
      expect(html).toContain('肩・肘・手首')
      expect(html).toContain(currentFailed ? '元の推定値' : '前回の骨格')
    }
  })

  it('同方式の照合済み記録だけを判定し、旧方式には腕の照合を表示しない', () => {
    for (const version of [legacy, checked]) {
      expect(manualDelta(shot(2, version), shot(1, version), 'elbow')?.policy).toBe('measured')
    }
    expect(packageStats(shot(2, checked), shot(1, legacy)).differences).toEqual({})
    expect(packageStats(shot(2, fallback))).not.toHaveProperty('comparisonUncertain')
    const old = renderToStaticMarkup(createElement(Coach, { analysis: shot(1, legacy) }))
    expect(old).toContain('肩と腰は元の映像と左右反転した映像で照合しました。')
    expect(old).not.toContain('肩・肘・手首')
  })
})
