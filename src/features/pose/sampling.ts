import { round, side, visible, type Hand, type Point } from './math'

// Select exactly the same source timestamps regardless of decode/inference latency.
// Round once here so the displayed timestamp and the one sent to the decoder agree.
export function sampleTimes(start: number, end: number, independentImages = false) {
  const step = Math.max(1 / 12, (end - start) / 180)
  const times: number[] = []
  for (let i = 0; i < 180; i++) {
    const exact = start + i * step
    // Independent image inference uses two views of the decoded surface.
    // Never seek just before the intended frame boundary, e.g. 10/12 s
    // rounded to 0.8333 s can decode the previous frame on a 30 fps clip.
    // Leave the first user-selected time and VIDEO tracking grid intact.
    const nearest = i === 0 ? start : round(exact, 4)
    const t = independentImages && i > 0 && nearest < exact - 1e-10
      ? round(nearest + 0.0001, 4)
      : nearest
    if (t >= end - 0.001) break
    times.push(t)
  }
  return times
}

// A side-on shooter can acquire a second, upside-down skeleton on top of
// the first during follow-through. Drop the entire ambiguous sample only
// when the two pelvis centres coincide with the previous upright track.
// Never choose one person from two candidates.
export function invertedArtifact(poses: Point[][], previous: Point[] | undefined, w: number, h: number) {
  if (!previous || !poses.length || poses.length > 2) return false
  const body = (p: Point[]) => {
    if (![11, 12, 23, 24].every((i) => visible(p[i]))) return
    const x = (p[23].x + p[24].x) * w / 2
    const y = (p[23].y + p[24].y) * h / 2
    const dy = y - (p[11].y + p[12].y) * h / 2
    const size = Math.abs(dy)
    if (size < h * 0.05 || Math.abs(x - (p[11].x + p[12].x) * w / 2) > size * 0.5) return
    const feet = [p[27], p[28]].filter(visible)
    if (!feet.length || feet.some((foot) => (foot.y * h - y) * Math.sign(dy) < size * 0.4)) return
    return { x, y, size, inverted: dy < 0 }
  }
  const last = body(previous)
  if (!last || last.inverted) return false
  const bodies = poses.map(body)
  const ghost = bodies.find((b) => b?.inverted)
  const upright = bodies.find((b) => b && !b.inverted)
  if (!ghost || (poses.length === 2 && !upright)) return false
  const matches = (b: typeof last, limit: number) =>
    Math.hypot(ghost.x - b.x, ghost.y - b.y) < limit * Math.min(ghost.size, b.size) &&
    Math.max(ghost.size, b.size) < 1.5 * Math.min(ghost.size, b.size)
  return matches(last, 0.65) && (!upright || matches(upright, 0.3))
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
