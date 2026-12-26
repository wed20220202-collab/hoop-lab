import { jointAngle, clamp, project, round, side, visible, type Hand, type Point } from './math'

// Select exactly the same source timestamps regardless of decode/inference latency.
// Round once here so the displayed timestamp and the one sent to the decoder agree.
export function sampleTimes(start: number, end: number, independentImages = false) {
  const duration = end - start
  const step = Math.max(1 / 12, duration / 180)
  // Keep the selected first frame. Anchor the rest to the video's clock so
  // moving a trim handle does not shift every sample near the dip. Rounding
  // to the nearest tick leaves at least half a step before the next sample.
  // Preserve the original spacing for subsecond selections and clips that
  // need a slower sampling rate to stay within the 180-frame budget.
  const anchor = independentImages && duration >= 1 - 1e-10 && duration <= 15 + 1e-10
    ? Math.round(start * 12)
    : undefined
  const times: number[] = []
  for (let i = 0; i < 180; i++) {
    const exact = i > 0 && anchor !== undefined ? (anchor + i) / 12 : start + i * step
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

type XY = { x: number; y: number }
const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y)

// A single tilted skeleton can miss the duplicate check. Compare each
// shoulder with the hip on that side and require all visible ankles above
// both hips, with at least one leg in reverse order.
export function invertedShooter(p: Point[]) {
  if (![11, 12, 23, 24].every((i) => visible(p[i]))) return false
  const upperHip = Math.min(p[23].y, p[24].y)
  if (p[11].y <= p[23].y || p[12].y <= p[24].y) return false
  if ([p[27], p[28]].some((ankle) => visible(ankle) && ankle.y >= upperHip)) return false
  return [0, 1].some((s) => {
    const knee = p[25 + s], ankle = p[27 + s]
    return visible(knee) && visible(ankle) && p[23 + s].y > knee.y && knee.y > ankle.y
  })
}

function body(p: Point[], w: number, h: number) {
  if (![11, 12, 23, 24].every((i) => visible(p[i]))) return
  const centre = (i: number) => ({
    x: (p[i].x + p[i + 1].x) * w / 2,
    y: (p[i].y + p[i + 1].y) * h / 2,
  })
  const hip = centre(23), shoulder = centre(11)
  const dy = hip.y - shoulder.y
  const size = Math.abs(dy)
  if (size < h * 0.05 || Math.abs(hip.x - shoulder.x) > size * 0.5) return
  const feet = [p[27], p[28]].filter(visible).map((foot) => project(foot, w, h))
  if (!feet.length) return
  const footGap = Math.min(...feet.map((foot) => (foot.y - hip.y) * Math.sign(dy)))
  if (dy >= 0 && footGap < size * 0.4) return
  return { p, hip, shoulder, size, inverted: dy < 0, feet, footGap }
}
type Body = NonNullable<ReturnType<typeof body>>

function clearTorso({ p, size, inverted }: Body, h: number) {
  if (![11, 12, 23, 24].every((i) => p[i].visibility >= 0.9)) return false
  const sign = inverted ? -1 : 1
  return [11, 12].every((i) => [23, 24].every((j) => (p[j].y - p[i].y) * h * sign >= 0.65 * size))
}

function nearSegment(q: XY, a: XY, b: XY, limit: number) {
  const dx = b.x - a.x, dy = b.y - a.y
  const lengthSq = dx * dx + dy * dy
  if (!lengthSq) return false
  const t = clamp(((q.x - a.x) * dx + (q.y - a.y) * dy) / lengthSq, 0, 1)
  return distance(q, { x: a.x + t * dx, y: a.y + t * dy }) <= limit
}

// In a reversed duplicate the wrist lands on a real ankle and the ankle
// lies along a real arm. Require both overlaps on the same visible side.
function reversedLimbs(upright: Body, ghost: Body, w: number, h: number) {
  const p = upright.p, q = ghost.p
  const limit = 0.25 * Math.min(upright.size, ghost.size)
  return [0, 1].some((s) => {
    if (![11, 13, 15, 23, 25, 27].every((i) => visible(q[i + s]))) return false
    if (q[15 + s].y <= q[11 + s].y || q[25 + s].y >= q[23 + s].y) return false
    const wrist = project(q[15 + s], w, h)
    if (!upright.feet.some((foot) => distance(foot, wrist) <= limit)) return false
    const ankle = project(q[27 + s], w, h)
    return [11, 12, 13, 14].some((i) =>
      visible(p[i]) && visible(p[i + 2]) &&
      nearSegment(ankle, project(p[i], w, h), project(p[i + 2], w, h), limit),
    )
  })
}

// A side-on shooter can acquire an upside-down skeleton during follow-through.
// Only discard the entire ambiguous sample. Never pick one of two people.
export function invertedArtifact(
  poses: Point[][],
  previous: Point[] | undefined,
  w: number,
  h: number,
  elapsedSeconds?: number,
) {
  if (!previous || !poses.length || poses.length > 2) return false
  const last = body(previous, w, h)
  if (!last || last.inverted) return false
  const bodies = poses.map((p) => body(p, w, h))
  const ghost = bodies.find((b) => b?.inverted)
  const upright = bodies.find((b) => b && !b.inverted)
  if (!ghost || (poses.length === 2 && !upright)) return false
  const matches = (b: Body, limit: number) =>
    distance(ghost.hip, b.hip) < limit * Math.min(ghost.size, b.size) &&
    Math.max(ghost.size, b.size) < 1.5 * Math.min(ghost.size, b.size)
  if (ghost.footGap >= ghost.size * 0.4 && matches(last, 0.65) && (!upright || matches(upright, 0.3))) {
    return true
  }

  // Less certain hip/ankle positions need a recent, stable upright track
  // and independent evidence from both ends of the reversed skeleton.
  if (!upright || elapsedSeconds === undefined) return false
  if (!(elapsedSeconds > 0 && elapsedSeconds <= 0.3)) return false
  if (ghost.footGap < ghost.size * 0.25) return false
  if (![last, upright, ghost].every((b) => clearTorso(b, h))) return false
  const size = Math.min(ghost.size, upright.size)
  const track = Math.min(last.size, upright.size)
  return (
    Math.max(last.size, upright.size, ghost.size) <= 1.25 * Math.min(last.size, size) &&
    distance(upright.hip, last.hip) <= 0.2 * track &&
    distance(upright.shoulder, last.shoulder) <= 0.2 * track &&
    distance(ghost.hip, last.hip) <= 0.5 * Math.min(ghost.size, last.size) &&
    distance(ghost.hip, upright.hip) <= 0.45 * size &&
    reversedLimbs(upright, ghost, w, h)
  )
}

// Reflection changes the anatomical side label. Keep only relative height
// for the release check, never wrist coordinates for the final skeleton.
export function reflectedWristHeight(
  mirrored: Point[] | undefined,
  hand: Hand,
  width: number,
  height: number,
) {
  if (mirrored?.length !== 33) return
  const s = side(hand)
  const [shoulder, hip, wrist] = [12 - s, 24 - s, 16 - s].map((i) => mirrored[i])
  if (![shoulder, hip, wrist].every(visible)) return
  const trunk = Math.hypot((shoulder.x - hip.x) * width, (shoulder.y - hip.y) * height)
  if (trunk > height * 0.05) return ((shoulder.y - wrist.y) * height) / trunk
}

// A reflected leg is supporting evidence for timing only. Its coordinates
// never replace the leg being measured or the displayed skeleton.
export function reflectedKnee(
  pose: Point[],
  mirrored: Point[] | undefined,
  hand: Hand,
  width: number,
  height: number,
) {
  if (pose.length !== 33 || mirrored?.length !== 33) return
  const s = side(hand)
  if (!visible(pose[11 + s]) || !visible(pose[23 + s])) return
  const ids = [23 + s, 25 + s, 27 + s]
  const other = [24 - s, 26 - s, 28 - s]
  const px = (p: Point) => project(p, width, height)
  const trunk = distance(px(pose[11 + s]), px(pose[23 + s]))
  if (trunk <= height * 0.05) return
  for (let i = 0; i < ids.length; i++) {
    const a = pose[ids[i]]
    const b = mirrored[other[i]]
    if (!visible(a) || !visible(b) || distance(px(a), project(b, width, height, true)) > 0.2 * trunk)
      return
  }
  return jointAngle(mirrored, 26 - s, width, height)
}

// Use only the shoulder/hip pair, avoiding cross-arm swaps during ball handling.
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
