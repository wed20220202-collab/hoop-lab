import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { coachKey } from '../src/coachFacts'
import { packageStats } from '../src/components/Coach'
import type { Analysis } from '../src/database'
import { matchesHomeFeedback } from '../src/pages/Home'

it('最新の記録が同じでも比較対象の削除で前回差が変わればホームの回答を使わない', () => {
  const latest: Analysis = {
    id: 'latest',
    at: 3,
    mode: 'free',
    direction: 'side',
    hand: 'right',
    metrics: { elbow: 95, timing: 0 },
    confidence: 0.96,
    advice: '',
  }
  const prior = { ...latest, id: 'prior', at: 2, metrics: { elbow: 82, timing: 83 } }
  const older = { ...latest, id: 'older', at: 1, metrics: { elbow: 82 } }
  const saved = { id: latest.id, key: coachKey(packageStats(latest, prior)) }
  expect(matchesHomeFeedback(saved, [latest, prior, older])).toBe(true)
  expect(matchesHomeFeedback(saved, [latest, older])).toBe(false)
  expect(matchesHomeFeedback(saved, [latest])).toBe(false)
})
