import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { coachKey, coachFacts } from '../src/coachFacts'
import { inputSchema } from '../src/coachSchema'
import { packageStats } from '../src/components/Coach'
import { matchesHomeFeedback } from '../src/pages/Home'
import type { Analysis } from '../src/database'
import { prepareCoach } from '../worker/src/coaching'

const free: Analysis = {
  id: 'free',
  at: 2,
  direction: 'side',
  hand: 'left',
  mode: 'free',
  metrics: { elbow: 85.4, knee: 159.5, trunk: 3, hipRange: 30 },
  confidence: 0.54,
  advice: '',
  detail: {
    kind: 'video',
    width: 1920,
    height: 1080,
    start: 0,
    end: 3,
    total: 36,
    focus: 0.0834,
    phases: [],
    frames: [],
    sideShot: { version: 3, torsoVerified: true, armVerified: true, timingChecked: true },
  },
}
it.each(['free', 'shot'] as const)('未特定の代表コマに局面や前回差を当てはめない %s', (mode) => {
  for (const confidence of [0.54, 0.97]) {
    const current = { ...free, mode, confidence }
    const old = { ...current, at: 1, id: 'old', metrics: { elbow: 120, knee: 90, trunk: 26 } }
    const input = packageStats(current, old)
    expect(input).toEqual({
      mode,
      confidence,
      hand: 'left',
      differences: {},
      dipUnresolved: true,
      metrics: { elbow: 85.4, knee: 159.5, trunk: 3 },
    })
    const parsed = inputSchema.parse(input)
    const facts = coachFacts(parsed)
    expect(facts.review).toBe(true)
    expect(facts.summary).toContain('沈み込みを特定できませんでした')
    expect(facts.summary).toContain('左肘 85.4°')
    const plan = prepareCoach(parsed)
    for (const practice of plan.context.menus) {
      const answer = plan.assemble({
        focus: plan.context.topics[0],
        practice,
        watch: '沈み込み時の左肘',
        purpose: '前回よりも改善',
        cue: '膝が先に伸びました',
      })
      expect(answer.summary).toBe(facts.summary)
      expect(answer.recommendedDrills[0].name).toBe(practice)
      expect(JSON.stringify(answer)).not.toMatch(/沈み込み時|前回より|膝が先/)
    }
    const { dipUnresolved, ...stale } = input
    expect(dipUnresolved).toBe(true)
    const saved = { id: current.id, key: coachKey(stale) }
    expect(matchesHomeFeedback(saved, [current])).toBe(false)
    expect(matchesHomeFeedback({ ...saved, key: coachKey(input) }, [current, old])).toBe(true)
  }
})

it('未特定の動画では前回差や時系列の計測値を受け付けない', () => {
  const body = packageStats(free)
  for (const patch of [
    { metrics: { timing: 0 } },
    { metrics: { setupKnee: 110 } },
    { differences: { knee: 1 } },
    { comparisonUncertain: true },
    { mode: 'jump' },
    { dipUnresolved: 'true' },
  ])
    expect(inputSchema.safeParse({ ...body, ...patch }).success).toBe(false)
  const legacy = { ...free, metrics: { ...free.metrics, extension: 50, timing: 42 } }
  expect(packageStats(legacy)).toEqual(body)
})
