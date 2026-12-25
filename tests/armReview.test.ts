import 'fake-indexeddb/auto'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { coachFacts } from '../src/coachFacts'
import { inputSchema } from '../src/coachSchema'
import { Coach, packageStats } from '../src/components/Coach'
import { db, guest, type Analysis } from '../src/database'
import { makeBackup, parseBackup, restore, wipe } from '../src/database/transfer'
import { manualDelta } from '../src/features/pose/guidance'
import type { PoseDetail } from '../src/features/pose/math'

const legacy = { version: 2, torsoVerified: true } as const
const checked = { version: 3, torsoVerified: true, armVerified: true } as const
const fallback = { ...checked, armVerified: false }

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
  it('旧方式と再確認の成否を復元し、再確認の結果を欠いた新方式は受け付けない', async () => {
    await wipe()
    await db.profiles.put(guest)
    const shots = [shot(1, legacy), shot(2, checked), shot(3, fallback)]
    await db.formAnalyses.bulkAdd(shots)
    const backup = await makeBackup()
    await restore(parseBackup(backup))
    expect(await db.formAnalyses.orderBy('at').toArray()).toEqual(shots)
    const invalid = JSON.parse(backup)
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
