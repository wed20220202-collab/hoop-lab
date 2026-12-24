import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import type { Analysis } from '../src/database'
import { inputSchema } from '../src/coachSchema'
import { coachFacts } from '../src/coachFacts'
import { packageStats } from '../src/components/Coach'
import { guidance } from '../src/features/pose/guidance'
import { localChanges, previousAnalysis, referencePoint } from '../src/features/pose/comparison'
import { prepareCoach } from '../worker/src/coaching'

function video(
  mode: Analysis['mode'],
  at: number,
  metrics: Analysis['metrics'],
  dip: boolean,
): Analysis {
  return {
    id: mode + at,
    at,
    mode,
    hand: mode === 'free' || mode === 'dribble' ? 'left' : 'right',
    direction: mode === 'dribble' ? 'front' : 'side',
    metrics,
    confidence: 0.95,
    advice: '',
    detail: {
      kind: 'video',
      width: 640,
      height: 960,
      frames: [],
      total: 10,
      start: 0,
      end: 1,
      focus: 0.2,
      phases: dip ? [{ label: '沈み込み', t: 0.2 }] : [],
    },
  }
}
describe('種目別の前回差とAIの説明', () => {
  it.each([['defense', '足幅の中央値付近'], ['dribble', '手首が上がった時点']] as const)(
    '%s の新しい基準と従来の代表コマを混ぜない', (mode, label) => {
      const old = video(mode, 2, { trunk: 5 }, false)
      const a = video(mode, 1, { trunk: 4 }, false), b = video(mode, 3, { trunk: 3 }, false)
      a.detail!.phases = b.detail!.phases = [{ t: 0.2, label }]
      expect(referencePoint(b)).toBe(label)
      expect(previousAnalysis(b, [old])).toBeUndefined()
      expect(previousAnalysis(b, [old, a])).toBe(a)
      expect(packageStats(b, old).differences).toEqual({})
    },
  )
  it.each(['defense', 'dribble', 'jump'] as const)(
    '%s　左右差ゼロで膝に違いがあると示唆しない',
    (mode) => {
      const a = video(mode, 2, { leftKnee: 161, rightKnee: 161, trunk: 0, shoulder: 0 }, false)
      const b = video(mode, 1, { leftKnee: 157, rightKnee: 169, trunk: 0, shoulder: 7.2 }, false)
      const plan = prepareCoach(inputSchema.parse(packageStats(a, b)))
      for (const focus of plan.context.topics) {
        for (const [watch, purpose, cue] of [
          ['左右の膝角度の違い', '左右の膝の違い', '左右の膝角度の違いに注目してみよう。'],
          ['両膝の位置', '角度の違い', '両膝の開きの差を確認してみよう。'],
          ['左右の膝の角度', '左右のずれ', '左右の膝のずれに注目してみよう。'],
        ]) {
          const point = plan.assemble({ focus, practice: plan.context.menus[0], watch, purpose, cue })
            .improvements[0]
          expect(point.observation).toContain('膝の左右差は前回12°、今回0°です。')
          expect(point.reason).not.toContain(watch + 'を見比べると、' + purpose)
          expect(point.action).not.toBe(cue)
          expect(point.action).toContain('同じ角度')
        }
      }
    },
  )
  it.each(['defense', 'jump'] as const)('%s　シュート用の腕と膝の着眼点を混ぜない', (mode) => {
    const a = video(mode, 2, { leftKnee: 149.4, rightKnee: 163.2, trunk: 13.7, shoulder: 1 }, false)
    const b = video(mode, 1, { leftKnee: 161.7, rightKnee: 149, trunk: 7.4, shoulder: 6 }, false)
    const plan = prepareCoach(inputSchema.parse(packageStats(a, b)))
    for (const focus of plan.context.topics) {
      const point = plan.assemble({
        focus,
        practice: plan.context.menus[0],
        watch: '腕と膝の動き',
        purpose: '腕の開きの変化',
        cue: '腕と膝に注目してみよう。',
      }).improvements[0]
      expect(point.reason + point.action).not.toMatch(/腕|肘|手首/)
      expect(point.observation).toContain('膝の左右差は前回12.7°、今回13.8°です。')
    }
  })
  it.each([
    ['shot', 110, -80, '前回は腕が80 ms先、今回は膝が110 ms先です。'],
    ['shot', -40, -150, '前回は腕が150 ms先、今回は腕が40 ms先です。'],
    ['shot', 0, 70, '前回は膝が70 ms先、今回は同時です。'],
    ['free', -80, 100, '前回は膝が100 ms先、今回は腕が80 ms先です。'],
    ['free', 40, 160, '前回は膝が160 ms先、今回は膝が40 ms先です。'],
    ['free', 0, -50, '前回は腕が50 ms先、今回は同時です。'],
  ] as const)('%s　今回 %i ms、前回 %i ms の先後を全解説で表示', (mode, timing, before, line) => {
    const current = video(mode, 2, { knee: 120, timing, trunk: 8 }, true)
    const prior = video(mode, 1, { knee: 110, timing: before, trunk: 9 }, true)
    const plan = prepareCoach(inputSchema.parse(packageStats(current, prior)))
    if (timing === 0) expect(plan.context.topics.join('')).not.toContain('どちらが先か')
    for (const focus of plan.context.topics) {
      const p = plan.assemble({
        focus,
        practice: plan.context.menus[0],
        watch: '腕と膝の動き',
        purpose: '動きのつながり',
        cue: '腕と膝に注目してみよう。',
      }).improvements[0]
      expect(p.observation).toContain(line)
      expect(p.observation).toContain('前回差（今回 − 前回）')
      expect(p.observation).toContain('膝 +10°')
    }
  })
  it.each(['defense', 'dribble', 'jump'] as const)(
    '%s　他の話題でも前回差と左右差を区別する',
    (mode) => {
      const current = video(mode, 2, { leftKnee: 161, rightKnee: 161, trunk: 0, shoulder: 0 }, false)
      const prior = video(mode, 1, { leftKnee: 157, rightKnee: 169, trunk: 0, shoulder: 7.2 }, false)
      const plan = prepareCoach(inputSchema.parse(packageStats(current, prior)))
      for (const focus of plan.context.topics) {
        const p = plan.assemble({
          focus,
          practice: plan.context.menus[0],
          watch: '両膝の位置',
          purpose: '構えの違い',
          cue: '足の向きを見比べよう。',
        }).improvements[0]
        expect(p.observation).toContain('膝の左右差は前回12°、今回0°です。')
        expect(p.observation).toContain('左膝（投影） +4°、右膝（投影） -8°')
      }
    },
  )
  it.each(['shot', 'free', 'jump'] as const)(
    '%s　任意のコマや異なる撮影条件を除外し直近の沈み込みを選ぶ',
    (mode) => {
      const current = video(mode, 10, { knee: 110 }, true)
      const before = video(mode, 5, { knee: 107 }, true)
      const wrongPhase = video(mode, 9, { knee: 105 }, false)
      const history: Analysis[] = [
        video(mode, 2, { knee: 112 }, true),
        current,
        wrongPhase,
        video(mode, 11, { knee: 114 }, true),
        before,
        video(mode, 10, { knee: 95 }, true),
        {
          ...before,
          id: 'wrongHand',
          at: 8,
          hand: before.hand === 'left' ? 'right' : 'left',
        },
      ]
      expect(referencePoint(current)).toBe('沈み込み')
      expect(referencePoint(wrongPhase)).toBe('動画の代表コマ')
      expect(previousAnalysis(current, history)).toBe(before)
      expect(previousAnalysis(current, history.reverse())).toBe(before)
      expect(packageStats(current, wrongPhase).differences).toEqual({})
      expect(packageStats(current, previousAnalysis(current, history)).differences).toEqual({ knee: 3 })
      expect(previousAnalysis(before, [current, wrongPhase])).toBeUndefined()
    },
  )
  it.each([
    { mode: 'shot', now: 120, old: -30, delta: 150, earlier: '膝', hand: '右' },
    { mode: 'free', now: -60, old: 20, delta: -80, earlier: '腕', hand: '左' },
    { mode: 'free', now: -30, old: -80, delta: 50, earlier: '腕', hand: '左' },
  ] as const)(
    '$mode　腕と膝のピーク順と前回差の符号を区別　$old → $now ms',
    ({ mode, now, old, delta, earlier, hand }) => {
      const a = video(mode, 2, { elbow: 90, knee: 118, timing: now, hold: 0.4 }, true)
      const b = video(mode, 1, { elbow: 94, knee: 126, timing: old, hold: 0.28 }, true)
      const input = inputSchema.parse(packageStats(a, b))
      expect(input.differences).toEqual({ elbow: -4, knee: -8, timing: delta, hold: 0.12 })
      const facts = coachFacts(input)
      expect(facts.summary).toContain(earlier + 'の伸展速度のピークが' + Math.abs(now) + ' ms先')
      expect(facts.summary).toContain(hand + '肘 90°')
      expect(facts.comparison).toContain('腕と膝の時間差 ' + (delta > 0 ? '+' : '') + delta + ' ms')
      expect(facts.comparison).toContain('+0.12 秒')
      expect(prepareCoach(input).context.topics[0]).toContain('時間差')
    },
  )
  it.each(['shot', 'free'] as const)('%s　腕と膝の先後を左右の時間差と取り違えない', (mode) => {
    const a = video(mode, 2, { elbow: 90, knee: 118, timing: 120 }, true)
    const b = video(mode, 1, { elbow: 94, knee: 126, timing: -30 }, true)
    const plan = prepareCoach(inputSchema.parse(packageStats(a, b)))
    for (const focus of plan.context.topics.filter((line) => /時間差|伸ばす速さ/.test(line))) {
      const answer = {
        focus,
        practice: plan.context.menus[0],
        watch: '左右の動き',
        purpose: '左右のリズムの違い',
        cue: '左右の動きのタイミングに注目してみよう。',
      }
      const point = plan.assemble(answer).improvements[0]
      expect(point.reason + point.action).not.toMatch(/左右/)
      expect(point.action).toMatch(/腕と膝|膝と腕/)
      const end = plan.assemble({ ...answer, cue: '腕と膝の伸ばし終わりに注目してみよう。' })
      expect(end.improvements[0].action).toContain('最も速く伸びる場面')
      const cue = '腕と膝の時間差に注目してみよう。'
      expect(plan.assemble({ ...answer, cue }).improvements[0].action).toBe(cue)
    }
    expect(plan.context.menus).not.toContain('同じ場面の撮り比べ')
  })
  it('ドリブルで手首と腰が同じ高さのとき上下を断定しない', () => {
    const a = video('dribble', 2, { elbow: 103, wristHeight: 0 }, false)
    expect(guidance(a, false).advice).toContain('左手首は画面上で腰と同じ高さ')
    expect(guidance({ ...a, metrics: { wristHeight: -12 } }, false).advice).toContain('腰より下')
    expect(guidance({ ...a, metrics: { wristHeight: 12 } }, false).advice).toContain('腰より上')
  })
  it('ドリブルの手首の位置、上下幅、腰の上下幅は端末内でポイント差として扱う', () => {
    const a = video('dribble', 2, { elbow: 103, wristHeight: 0, wristRange: 48.5, hipRange: 15 }, false)
    const b = video('dribble', 1, { elbow: 98, wristHeight: -12, wristRange: 54.3, hipRange: 18 }, false)
    expect(localChanges(a, b).map((r) => [r.label, r.delta])).toEqual([
      ['左手首と腰の高低差', 12],
      ['左手首の上下幅', -5.8],
      ['腰の上下幅', -3],
    ])
    const input = inputSchema.parse(packageStats(a, b))
    expect(input.metrics).toEqual({ elbow: 103 })
    expect(input.differences).toEqual({ elbow: 5 })
    expect(prepareCoach(input).context.topics[0]).toContain('ドリブル')
  })
  it('ジャンプの時間と腰の上下幅を追加の外部送信なしで比較する', () => {
    const a = video('jump', 2, { knee: 99, riseTime: 0.28, hipRange: 68.2 }, true)
    const b = video('jump', 1, { knee: 107, riseTime: 0.33, hipRange: 62.7 }, true)
    expect(localChanges(a, b).map((r) => r.delta)).toEqual([5.5, -0.05])
    expect(localChanges(a, { ...b, at: 3 })).toEqual([])
    expect(localChanges(a, video('jump', 1, { riseTime: 0.5 }, false))).toEqual([])
    const input = inputSchema.parse(packageStats(a, b))
    expect(input.metrics).toEqual({ knee: 99 })
    expect(input.differences).toEqual({ knee: -8 })
    expect(prepareCoach(input).context.topics[0]).toContain('ジャンプ')
  })
  it.each(['shot', 'free', 'dribble', 'jump'] as const)(
    '%s　計測できないボール情報・滞空時間を解説に追加できない',
    (mode) => {
      const a = video(mode, 2, { knee: 115 }, true)
      const plan = prepareCoach(inputSchema.parse(packageStats(a)))
      const d = plan.assemble({
        focus: plan.context.topics[0],
        practice: plan.context.menus[0],
        watch: 'ボールの軌道',
        purpose: '滞空時間の違い',
        cue: 'リリースの時刻を確認してみよう。',
      })
      const point = d.improvements[0]
      expect(point.reason).not.toMatch(/ボールの軌道|滞空時間の違い/)
      expect(point.action).not.toContain('リリース')
    },
  )
})
