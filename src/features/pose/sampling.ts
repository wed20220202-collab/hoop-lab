import { round, side, visible, type Hand, type Point } from './math'

// Select exactly the same source timestamps regardless of decode/inference latency.
// Round once here so the displayed timestamp and the one sent to the decoder agree.
export function sampleTimes(start: number, end: number) {
  const step = Math.max(1 / 12, (end - start) / 180)
  const times: number[] = []
  for (let i = 0; i < 180; i++) {
    const t = round(start + i * step, 4)
    if (t >= end - 0.001) break
    times.push(t)
  }
  return times
}

// Horizontal reflection changes both x and the anatomical side label. Use
// only the shoulder/hip pair, avoiding cross-arm swaps during ball handling.
// Never reconstruct an occluded joint from the second pass.
export function verifyTorso(
  pose: Point[],
  mirrored: Point[] | undefined,
  hand: Hand,
  width: number,
  height: number,
): Point[] | undefined {
  if (pose.length !== 33 || mirrored?.length !== 33) return
  const s = side(hand)
  const near = [pose[11 + s], pose[23 + s]]
  const far = [mirrored[12 - s], mirrored[24 - s]]
  if (![...near, ...far].every(visible)) return
  const restored = far.map((p) => ({ ...p, x: 1 - p.x }))
  const distance = (a: Point, b: Point) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height)
  const span = Math.min(distance(near[0], near[1]), distance(restored[0], restored[1]))
  if (span <= height * 0.05 || near.some((p, i) => distance(p, restored[i]) > span * 0.2)) return
  const refined = pose.slice()
  for (const [i, k] of [11 + s, 23 + s].entries()) {
    refined[k] = {
      x: round((near[i].x + restored[i].x) / 2, 5),
      y: round((near[i].y + restored[i].y) / 2, 5),
      visibility: Math.min(near[i].visibility, restored[i].visibility),
    }
  }
  return refined
}
