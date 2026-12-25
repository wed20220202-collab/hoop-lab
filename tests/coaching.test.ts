import { describe, expect, it } from 'vitest'
import { prepareCoach } from '../worker/src/coaching'
import { inputSchema } from '../src/coachSchema'
import { coachFacts } from '../src/coachFacts'

const c = inputSchema.parse({
  mode: 'defense',
  hand: 'right',
  confidence: 0.95,
  metrics: { leftKnee: 160, rightKnee: 160, trunk: 0, shoulder: 14 },
  differences: { leftKnee: 10, rightKnee: -10, trunk: -8, shoulder: 10 },
})
const plan = prepareCoach(c)
const answer = {
  focus: plan.context.topics[0],
  practice: '守備の構え直し',
  watch: '前回の構えと今回の構え',
  purpose: '動き始めの違い',
  cue: '構えたときの足の向きに注目してみよう。',
}
describe('コーチの判定とAIの役割分担', () => {
  it.each(['shot', 'free'] as const)('%s の時間差が欠測なら他の話題にも先後を補わない', (mode) => {
    const p = prepareCoach({
      ...c,
      mode,
      metrics: { elbow: 91, knee: 122, extension: 75 },
      differences: { elbow: 16, knee: 11, extension: 17 },
    })
    for (const focus of p.context.topics) {
      const practice = p.context.menus[0]
      const result = p.assemble({
        focus,
        practice,
        watch: '腕と膝の時間差',
        purpose: '膝が先に伸びる動き',
        cue: '膝が先に伸びる場面に注目してみよう。',
      })
      expect(result.improvements[0].observation).toContain('肘の伸展量 +17°')
      expect(JSON.stringify(result)).not.toMatch(/時間差|先に伸びる|同時/)
      const cue = 'つま先に注目してみよう。'
      const neutral = p.assemble({
        focus,
        practice,
        watch: '腕と膝の動き',
        purpose: '腕と膝のﾀｲﾐﾝｸﾞ',
        cue,
      })
      expect(neutral.improvements[0].reason).toContain('腕と膝の動きを見比べると')
      expect(neutral.improvements[0].reason).not.toContain('腕と膝のタイミング')
      expect(neutral.improvements[0].action).toBe(cue)
      expect(neutral.recommendedDrills[0].name).toBe(practice)
    }
  })

  it.each([-83, 0])('今回だけの時間差 %i ms は残し、前回の時間差や先後を推測しない', (timing) => {
    const p = prepareCoach({
      ...c,
      mode: 'free',
      metrics: { elbow: 91, knee: 122, extension: 75, timing },
      differences: { elbow: 16, knee: 11, extension: 17 },
    })
    expect(p.context.changes.join()).not.toContain('時間差')
    for (const focus of p.context.topics) {
      const result = p.assemble({
        focus,
        practice: p.context.menus[0],
        watch: '前回の腕と膝の時間差',
        purpose: '膝が先に伸びる動き',
        cue: '前回の腕と膝の時間差に注目してみよう。',
      })
      expect(result.summary).toContain(timing ? '腕の伸展速度のピークが83 ms先' : '同時（0 ms）')
      expect(result.improvements[0].observation).toContain('肘の伸展量 +17°')
      expect(JSON.stringify(result)).not.toMatch(/前回の腕と膝の時間差|膝が先に伸びる|前回は腕が/)
    }
    const cue = '腕と膝の時間差に注目してみよう。'
    const current = p.assemble({
      focus: p.context.topics.find((t) => t.includes('伸ばす速さが最大'))!,
      practice: p.context.menus[0],
      watch: '腕と膝が一緒に伸びる瞬間',
      purpose: '時間差の変化',
      cue,
    }).improvements[0]
    expect(current.observation).toContain('（腕 − 膝） ' + timing + ' ms')
    expect(current.reason).not.toMatch(/一緒に伸びる|時間差の変化/)
    expect(current.action).toBe(cue)
  })

  it.each(['shot', 'free'] as const)('%s で時間差と伸展量を採用コマ内の推定として説明する', (mode) => {
    const data = inputSchema.parse({
      ...c,
      mode,
      confidence: 0.8,
      metrics: { timing: 0, extension: 71.4 },
      differences: { timing: -120, extension: 3.1 },
    })
    const p = prepareCoach(data)
    for (const focus of p.context.topics) {
      const d = p.assemble({ ...answer, focus, practice: p.context.menus[0] })
      expect(d.strengths.join('')).not.toContain('同じ条件')
      expect(d.summary).toContain('推定値')
      const point = d.improvements[0]
      expect(point.observation).toContain('抽出したコマ')
      expect(point.observation).toContain('前回は膝が120 ms先、今回は同時')
      expect(point.observation).toContain('腕と膝の時間差 -120 ms')
      expect(point.reason).toContain('腕と膝の時間差・肘の伸展量は抽出したコマからの推定値')
      expect(point.reason).toContain('ボールが手を離れた瞬間は判定できません')
    }
  })
  it('検出が不確かな場合、前回差を数値として残し、自由記述よりも再確認を優先する', () => {
    const low = { ...c, confidence: 0.79 }
    const p = prepareCoach(low)
    expect(p.context.changes).toHaveLength(4)
    expect(p.context.changes.every((s) => s.includes('再確認まで判定保留'))).toBe(true)
    expect(JSON.stringify(p.context)).not.toMatch(/[0-9°]|confidence|hand|metrics/)
    const d = p.assemble(answer)
    const point = d.improvements[0]
    expect(point.observation).toContain('参考値')
    expect(point.observation).toContain(coachFacts(low).comparison)
    expect(point.reason).toContain('検出のずれ')
    expect(point.action).toContain('骨格の点')
    expect(d.nextGoal).toContain('撮り直そう')
    expect(d.recommendedDrills[0].name).toBe(answer.practice)
    expect(JSON.stringify(d)).not.toContain(answer.cue)
    expect(JSON.stringify(d)).not.toContain(answer.watch)
  })
  it('検出が不確かな初回だけの記録に前回差や未計測の時間差を追加しない', () => {
    const p = prepareCoach({
      ...c,
      mode: 'shot',
      confidence: 0.5,
      metrics: { extension: 83.4 },
      differences: {},
    })
    const d = p.assemble({ ...answer, focus: p.context.topics[0], practice: p.context.menus[0] })
    expect(d.improvements[0].observation).toContain('参考値')
    expect(d.improvements[0].reason).toContain('肘の伸展量は抽出したコマからの推定値')
    expect(JSON.stringify(d)).not.toMatch(/前回差|時間差/)
  })
  it('Groqには小差の方向を渡さず、判定だけを送る。数値・画像・識別子を渡さない', () => {
    expect(plan.context.findings).toEqual([
      '体幹は鉛直と一致',
      '肩の線は水平と差あり',
      '両膝の投影角は同じ',
    ])
    expect(plan.context.changes).toEqual([
      '左膝（投影）は検出誤差を考慮して判定保留',
      '右膝（投影）は検出誤差を考慮して判定保留',
      '体幹と鉛直の差は減少',
      '肩と水平の差は増加',
    ])
    expect(JSON.stringify(plan.context)).not.toMatch(/[0-9°]|confidence|hand|metrics|id|name|image/)
  })
  it('判定はプログラムから、解説と練習はAIの選択から組み立てる', () => {
    const d = plan.assemble(answer)
    const { summary, comparison } = coachFacts(c)
    expect(d.summary).toContain(summary)
    expect(d.summary).toContain(comparison)
    expect(d.improvements[0]).toMatchObject({
      reason:
        answer.focus +
        '前回の構えと今回の構えを見比べると、動き始めの違いを確認しやすくなります。' +
        coachFacts(c).comparisonNote,
      action: answer.cue,
    })
    const partial = plan.assemble({
      ...answer,
      watch: '体幹が8°前傾しています。',
      purpose: '左右の膝の位置',
    })
    expect(partial.improvements[0].reason).toContain('左右の膝の位置')
    expect(partial.improvements[0].reason).not.toContain('前傾')
    expect(partial.improvements[0].action).toBe(answer.cue)
    expect(d.recommendedDrills[0].name).toBe(answer.practice)
    expect(
      plan.assemble({ ...answer, practice: '一歩スライドして静止' }).recommendedDrills[0].name,
    ).toBe('一歩スライドして静止')
  })
  it('解説は今回の計測に対応する候補から選び、自由記述を除外してもAIの選択が残る', () => {
    for (const focus of plan.context.topics) {
      const point = plan.assemble({
        ...answer,
        focus,
        watch: '右に14度',
        purpose: '体幹の前傾',
        cue: '膝を揃えてみよう。',
      }).improvements[0]
      expect(point.reason.startsWith(focus)).toBe(true)
      expect(point.reason).not.toMatch(/14度|前傾/)
      expect(point.action).not.toContain('揃えて')
    }
  })
  it('映像を見返す説明に重複する語句や、姿勢の矯正指示を混ぜない', () => {
    for (const purpose of ['膝の差を把握', '左右のバランス確認', '膝の角度の確認']) {
      const point = plan.assemble({ ...answer, purpose, cue: '左右の膝を揃えてみよう。' })
        .improvements[0]
      expect(point.reason).not.toMatch(/把握を|確認を|バランス/)
      expect(point.action).not.toContain('揃えて')
    }
  })
  it.each([
    '右膝が左より10°伸びています。',
    '肩を垂直に近づけよう。',
    '右足が前に出ている状態です。',
    '体幹がやや前傾しています。',
    '体幹が８°偏差している',
    '肩が右にわずかに傾いています。',
    '重心が不安定なことが確認できます。',
    '膝を九十度にしてみよう。',
  ])('過去の誤りを解説や練習の文章に混ぜても表示しない　%s', (bad) => {
    const d = plan.assemble({ ...answer, watch: bad, purpose: bad, cue: bad })
    expect(JSON.stringify(d)).not.toContain(bad)
    expect(d.summary).toContain('左右差0°')
    expect(d.summary).toContain('前回差')
    expect(d.summary).toContain('-8°')
  })
  it('計測結果を上書きする項目・未知の練習・無関係な着眼点は拒否する', () => {
    for (const patch of [
      { summary: '不正' },
      { observation: '不正' },
      { practice: '長時間の反復' },
      { focus: '動きのタイミング' },
    ]) {
      expect(() => plan.assemble({ ...answer, ...patch })).toThrow()
    }
  })
  it('プレー別のメニュー、比較対象なし、符号つき時間と秒の単位を維持', () => {
    for (const mode of ['shot', 'free', 'jump', 'dribble', 'defense']) {
      const p = prepareCoach(inputSchema.parse({ ...c, mode, metrics: { elbow: 90 }, differences: {} }))
      expect(p.context.topics.join('')).not.toContain('前回差')
      const d = p.assemble({ ...answer, focus: p.context.topics[0], practice: p.context.menus[0] })
      expect(d.summary).toBe('右肘 90°。')
      expect(d.recommendedDrills).toHaveLength(1)
    }
    const { summary, comparison } = coachFacts(
      inputSchema.parse({
        ...c,
        mode: 'shot',
        metrics: { timing: -35, hold: 0.85 },
        differences: { timing: 12, hold: -0.12 },
      }),
    )
    expect(summary).toContain('腕の伸展速度のピークが35 ms先')
    expect(comparison).toContain('+12 ms')
    expect(comparison).toContain('-0.12 秒')
  })
})
