import type { Level, Point } from './questions'

export const games = ['REACTION', 'COURT VISION', 'PASS DECISION', 'COLOR DRIBBLE'] as const
export type Game = (typeof games)[number]
export const gameIntros = [
  '色が変わったらすぐにタップ。5回の平均反応時間を測ります。',
  '一瞬だけ並ぶ選手の位置を覚えて、指定された背番号の場所を答えよう。',
  '青い味方の中から、直線パスが通る1人を制限時間内に選ぼう。',
  '色と矢印に合わせてドリブル。最後にできた回数を自分で記録します。',
]
export const dribbles = [
  { name: '右手', icon: '→', color: '#42a5ff' },
  { name: '左手', icon: '←', color: '#ffb547' },
  { name: 'クロスオーバー', icon: '⇄', color: '#c6ff39' },
]
export const units = [' ms', ' / 5', ' / 5', ' / 10']
export function isRecord(game: Game, score: number, previous: number[]) {
  if (!previous.length) return false
  return game === games[0] ? score < Math.min(...previous) : score > Math.max(...previous)
}
export const meanTime = (times: number[]) => Math.round(times.reduce((a, b) => a + b, 0) / times.length)
export function shuffled<T>(arr: T[], rng = Math.random): T[] {
  const clone = arr.slice()
  for (let i = clone.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[clone[j], clone[i]] = [clone[i], clone[j]]
  }
  return clone
}
export const cells: Point[] = Array.from({ length: 9 }, (_, i) => [
  56 + (i % 3) * 104,
  50 + Math.floor(i / 3) * 94,
])
export function visionRound(level: Level, rng = Math.random) {
  const shown = shuffled(
    cells.map((_, i) => i),
    rng,
  ).slice(0, [3, 4, 5][level])
  const number = Math.floor(rng() * shown.length)
  return { shown, number: number + 1, answer: shown[number] }
}

export const passer: Point = [160, 246]
const lanes: Point[] = [
  [39, 166],
  [83, 72],
  [163, 68],
  [240, 72],
  [281, 166],
]
export function distanceToPass([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) {
  const dx = bx - ax,
    dy = by - ay
  const t = Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / (dx ** 2 + dy ** 2 || 1)))
  return Math.hypot(x - ax - t * dx, y - ay - t * dy)
}
export function passRound(level: Level, rng = Math.random) {
  const targets = shuffled(lanes, rng)
    .slice(0, 3 + level)
    .sort((a, b) => a[0] - b[0])
  const open = Math.floor(rng() * targets.length)
  const blockers = targets
    .filter((_, i) => i !== open)
    .map(([x, y]): Point => {
      const t = 0.52 + rng() * 0.15
      return [passer[0] + (x - passer[0]) * t, passer[1] + (y - passer[1]) * t]
    })
  const answer = targets.findIndex((b) => blockers.every((p) => distanceToPass(p, passer, b) > 18))
  return { targets, blockers, answer }
}

export function dribbleSequence(level: Level, rng = Math.random) {
  const result: number[] = []
  while (result.length < 10) {
    const options = [0, 1, 2].slice(0, level === 0 ? 2 : 3).filter((i) => result.at(-1) !== i)
    result.push(options[Math.floor(rng() * options.length)])
  }
  return result
}
