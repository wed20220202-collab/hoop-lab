import { describe, expect, it } from 'vitest'
import {
  boardSchema,
  edit,
  freshBoard,
  lessons,
  openBoard,
  scaleBoard,
  tween,
} from '../src/features/learn/board'
import { categories, latestResults, questions } from '../src/features/learn/questions'
import {
  distanceToPass,
  dribbleSequence,
  games,
  isRecord,
  meanTime,
  passer,
  passRound,
  visionRound,
} from '../src/features/learn/gameLogic'

describe('バスケIQの教材', () => {
  it('8分野すべてを扱い設問・IDの重複がない', () => {
    expect(questions.length).toBeGreaterThanOrEqual(50)
    expect(new Set(questions.map((q) => q.category))).toEqual(new Set(categories))
    expect(new Set(questions.map((q) => q.id)).size).toBe(questions.length)
    expect(new Set(questions.map((q) => q.ask)).size).toBe(questions.length)
  })
  it('正答の範囲、すべての選択肢の説明、出典、図の選択先を確認', () => {
    for (const q of questions) {
      expect(q.correct).toBeGreaterThanOrEqual(0)
      expect(q.correct).toBeLessThan(q.choices.length)
      expect(q.reasons.length).toBe(q.choices.length)
      expect(q.reasons.every((reason) => reason.length > 4)).toBe(true)
      expect(new URL(q.url).protocol).toBe('https:')
      if (q.situation) expect(q.situation.targets.length).toBe(q.choices.length)
    }
    expect(questions.some((q) => q.situation?.type === 'pass')).toBe(true)
    expect(questions.some((q) => q.situation?.type === 'defend')).toBe(true)
  })
  it('最新結果に基づき、復習後の正解を誤答から外す', () => {
    const rows = [
      { questionId: 'r1', at: 12, correct: true },
      { questionId: 'r1', at: 1, correct: false },
      { questionId: 'v4', at: 10, correct: false },
    ]
    expect([...latestResults(rows).values()].filter((r) => !r.correct).map((r) => r.questionId)).toEqual(
      ['v4'],
    )
  })
})
describe('ゲーム', () => {
  it('平均反応時間、初回、同点、自己ベスト更新を区別する', () => {
    expect(meanTime([224, 292, 281, 224, 198])).toBe(244)
    expect(isRecord(games[0], 233, [])).toBe(false)
    expect(isRecord(games[0], 240, [239, 250])).toBe(false)
    expect(isRecord(games[0], 232, [239, 250])).toBe(true)
    expect(isRecord(games[1], 4, [4, 2])).toBe(false)
    expect(isRecord(games[2], 5, [2, 3])).toBe(true)
    expect(isRecord(games[3], 8, [9])).toBe(false)
  })
  it('全難易度のパス経路・記憶位置・ドリブルの合図を反復検証', () => {
    let seed = 881
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (const level of [0, 1, 2] as const)
      for (let i = 0; i < 100; i++) {
        const pass = passRound(level, random)
        const open = pass.targets.filter((p) =>
          pass.blockers.every((d) => distanceToPass(d, passer, p) > 18),
        )
        expect(open).toEqual([pass.targets[pass.answer]])
        const vision = visionRound(level, random)
        expect(new Set(vision.shown).size).toBe(3 + level)
        expect(vision.shown[vision.number - 1]).toBe(vision.answer)
        const seq = dribbleSequence(level, random)
        expect(seq.length).toBe(10)
        expect(seq.every((n, i) => n !== seq[i - 1] && n >= 0 && n <= (level ? 2 : 1))).toBe(true)
      }
  })
})
describe('戦術ボード', () => {
  it('全戦術例の各コマに5人×2とボールが収まり補間できる', () => {
    expect(lessons.length).toBe(6)
    for (const { board } of lessons) {
      expect(boardSchema.safeParse(board).success).toBe(true)
      const [s, e] = board.steps
      expect(tween(s, e, 0)).toEqual(s)
      expect(tween(s, e, 1)).toEqual(e)
      const half = tween(s, e, 0.5)
      expect(half.dots[0][0]).toBe((s.dots[0][0] + e.dots[0][0]) / 2)
      const scaled = scaleBoard(board, !board.full)
      expect(boardSchema.safeParse(scaled).success).toBe(true)
    }
  })
  it('初期化後・復元・再編集に応じた履歴', () => {
    const first = openBoard(lessons[0].board)
    const changed = edit(first, { type: 'change', next: { board: freshBoard(), at: 0 } })
    const undo = edit(changed, { type: 'undo' })
    expect(undo.now).toEqual(first.now)
    expect(edit(undo, { type: 'redo' })).toEqual(changed)
    expect(edit(undo, { type: 'change', next: changed.now }).future).toEqual([])
  })
  it('破損した座標や空のボードを開かない', () => {
    const bad = freshBoard()
    bad.steps[0].dots[0] = [700, 35]
    expect(boardSchema.safeParse(bad).success).toBe(false)
    expect(boardSchema.safeParse({ full: false, steps: [] }).success).toBe(false)
  })
})
