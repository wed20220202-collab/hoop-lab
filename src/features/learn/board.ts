import { z } from 'zod'
import type { Point } from './questions'

const coords = z.tuple([z.number().min(0).max(320), z.number().min(0).max(576)])
const strokeSchema = z.object({
  mode: z.enum(['run', 'pass', 'screen', 'free']),
  points: z.array(coords).min(2).max(2048),
})
const stepSchema = z.object({ dots: z.array(coords).length(11), marks: z.array(strokeSchema).max(128) })
export const boardSchema = z
  .object({
    full: z.boolean(),
    steps: z.array(stepSchema).min(1).max(32),
    lesson: z.string().max(48).optional(),
  })
  .refine(
    (board) =>
      board.full ||
      board.steps.every(
        (s) =>
          s.dots.every((p) => p[1] <= 288) && s.marks.every((m) => m.points.every((p) => p[1] <= 288)),
      ),
  )
export type Mark = z.infer<typeof strokeSchema>
export type Step = z.infer<typeof stepSchema>
export type Board = z.infer<typeof boardSchema>
export interface Lesson {
  name: string
  objective: string
  tip: string
  board: Board
}
export function initialStep(): Step {
  return {
    dots: [
      [160, 215],
      [58, 151],
      [262, 151],
      [44, 50],
      [276, 50],
      [160, 177],
      [90, 133],
      [230, 133],
      [76, 64],
      [244, 64],
      [177, 205],
    ],
    marks: [],
  }
}
export function freshBoard(): Board {
  return { full: false, steps: [initialStep()] }
}
function lesson(name: string, objective: string, tip: string, steps: Step[], full = false): Lesson {
  return { name, objective, tip, board: { full, steps, lesson: name } }
}
const start = initialStep().dots
const play = (overrides: Record<number, Point>, ...marks: Mark[]): Step => ({
  dots: start.map((p, i) => overrides[i + 1] ?? p),
  marks,
})
const line = (mode: Mark['mode'], a: Point, b: Point): Mark => ({ mode, points: [a, b] })

export const lessons = [
  lesson(
    'ピックアンドロール',
    '青5が青1の守備にスクリーンをかけ、青1のドライブと青5のゴールへの動きで2つの攻め道を作る。',
    '青5は接触前に両足で静止し、相手が避けられる距離を確保。青1は守備を見てパスか突破かを選ぶ。',
    [
      play(
        { 5: [193, 177], 10: [207, 144] },
        line('screen', [193, 177], [174, 177]),
        line('run', [175, 217], [234, 183]),
      ),
      play(
        { 1: [227, 192], 5: [193, 177], 6: [182, 206], 10: [207, 144], 11: [245, 182] },
        line('run', [187, 162], [158, 85]),
      ),
      play({ 1: [241, 169], 5: [157, 81], 6: [199, 185], 10: [204, 127], 11: [174, 72] }),
    ],
  ),
  lesson(
    'ギブアンドゴー',
    '青1が左へパスしたあと、守備がボールを見たすきにリングへ走ってもう一度受ける。',
    '走る道が空いているか確認。戻すパスを無理に通さず、難しければ外の味方へつなごう。',
    [
      play({}, line('pass', [156, 202], [76, 155])),
      play(
        { 6: [135, 177], 11: [73, 166] },
        line('run', [169, 201], [176, 89]),
        line('pass', [79, 158], [157, 88]),
      ),
      play({ 1: [175, 79], 6: [157, 119], 7: [87, 148], 11: [159, 71] }),
    ],
  ),
  lesson(
    'バックドアカット',
    '青2へのパスを守備が前で防いだら、青2は相手の背中側を通ってリングへ向かう。',
    'パサーと目を合わせ、カットする空間を確かめる。他の味方は同じ場所へ走り込まない。',
    [
      play({ 7: [90, 168] }, line('run', [57, 136], [90, 92])),
      play(
        { 2: [85, 95], 7: [73, 133], 11: [142, 201] },
        line('pass', [134, 186], [120, 88]),
        line('run', [99, 86], [125, 68]),
      ),
      play({ 2: [130, 65], 7: [88, 100], 11: [146, 76] }),
    ],
  ),
  lesson(
    '2-3ゾーン',
    '前の赤2人と後ろの赤3人で空間を分担し、ボールが動く方向へ全体で寄る仕組みを観察する。',
    'ハイポストや逆サイドの空きに注意。JBAのU15以下ではゾーンディフェンス禁止。戦術理解の教材として使おう。',
    [
      play(
        { 6: [122, 152], 7: [198, 152], 8: [83, 72], 9: [160, 70], 10: [237, 72] },
        line('pass', [195, 202], [250, 166]),
      ),
      play(
        { 6: [160, 145], 7: [231, 135], 8: [108, 78], 9: [179, 65], 10: [249, 77], 11: [278, 140] },
        line('pass', [278, 123], [276, 70]),
      ),
      play({ 6: [175, 130], 7: [238, 119], 8: [115, 71], 9: [195, 57], 10: [247, 50], 11: [292, 43] }),
    ],
  ),
  lesson(
    'マンツーマン',
    '赤が同じ番号の青をそれぞれ守る。パスが出たら自分の相手とボールを確認し、位置を調整する。',
    '担当を見失わず、ボールに近い味方が抜かれたら声をかけてカバーしよう。',
    [
      play({}, line('pass', [147, 203], [73, 156])),
      play(
        { 6: [139, 178], 7: [84, 142], 8: [213, 124], 9: [75, 73], 10: [228, 74], 11: [41, 142] },
        line('run', [70, 139], [122, 103]),
      ),
      play({
        2: [120, 114],
        6: [144, 157],
        7: [141, 91],
        8: [215, 119],
        9: [77, 68],
        10: [227, 71],
        11: [108, 98],
      }),
    ],
  ),
  lesson(
    '3対2の速攻',
    '青1・2・3が幅を取って前進。赤1が青1へ寄ったら右へ展開して、残る赤2との2対1を作る。',
    '後ろの選手は追走役。守備を引きつけ、通るパスを見極める。守備がそろったら攻め直そう。',
    [
      play(
        {
          1: [160, 343],
          2: [45, 304],
          3: [276, 304],
          4: [80, 465],
          5: [242, 459],
          6: [160, 217],
          7: [160, 106],
          8: [110, 380],
          9: [185, 412],
          10: [265, 389],
          11: [177, 333],
        },
        line('run', [160, 322], [160, 256]),
      ),
      play(
        {
          1: [160, 230],
          2: [54, 156],
          3: [272, 156],
          4: [80, 367],
          5: [229, 380],
          6: [160, 190],
          7: [160, 106],
          8: [110, 311],
          9: [185, 347],
          10: [265, 328],
          11: [177, 219],
        },
        line('pass', [193, 212], [256, 161]),
        line('run', [64, 144], [110, 79]),
      ),
      play(
        {
          1: [155, 200],
          2: [111, 81],
          3: [254, 124],
          4: [80, 316],
          5: [229, 316],
          6: [170, 168],
          7: [207, 82],
          8: [110, 264],
          9: [185, 295],
          10: [265, 274],
          11: [236, 116],
        },
        line('pass', [219, 114], [129, 87]),
      ),
    ],
    true,
  ),
]

export function clampPoint([x, y]: Point, full: boolean, margin = 16): Point {
  return [
    Math.max(margin, Math.min(320 - margin, x)),
    Math.max(margin, Math.min((full ? 576 : 288) - margin, y)),
  ]
}
export function scaleBoard(board: Board, full: boolean): Board {
  if (full === board.full) return board
  const scale = ([x, y]: Point, margin: number) => clampPoint([x, y * (full ? 2 : 0.5)], full, margin)
  return {
    ...board,
    full,
    steps: board.steps.map((step) => ({
      dots: step.dots.map((p) => scale(p, 16)),
      marks: step.marks.map((m) => ({ ...m, points: m.points.map((p) => scale(p, 3)) })),
    })),
  }
}
export function tween(a: Step, b: Step, t: number): Step {
  const r = t * t * (3 - 2 * t)
  return {
    marks: t < 1 ? a.marks : b.marks,
    dots: a.dots.map(([x, y], i) => [x + (b.dots[i][0] - x) * r, y + (b.dots[i][1] - y) * r]),
  }
}

export type Frame = { board: Board; at: number }
export type History = { now: Frame; past: Frame[]; future: Frame[] }
export function openBoard(board: Board): History {
  return { now: { board, at: 0 }, past: [], future: [] }
}
type Edit =
  | { type: 'change'; next: Frame }
  | { type: 'undo' | 'redo' }
  | { type: 'jump'; at: number }
  | { type: 'open'; board: Board }
export function edit(history: History, action: Edit): History {
  const { past, now, future } = history
  switch (action.type) {
    case 'open':
      return openBoard(action.board)
    case 'jump':
      return { ...history, now: { ...now, at: action.at } }
    case 'undo':
      return past.length
        ? { past: past.slice(0, -1), now: past.at(-1)!, future: [now, ...future] }
        : history
    case 'redo':
      return future.length ? { past: [...past, now], now: future[0], future: future.slice(1) } : history
    case 'change':
      return { now: action.next, past: [...past.slice(-59), now], future: [] }
  }
}
