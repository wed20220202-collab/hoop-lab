import { checkPose, jointAngle, side, visible, type Hand, type Point, type PoseFrame } from './math'
import { angleLimit } from './uncertainty'

type ImageSize = { width: number; height: number }

function distance(a: Point, b: Point, size: ImageSize) {
  return Math.hypot((a.x - b.x) * size.width, (a.y - b.y) * size.height)
}

// A low score alone cannot establish that the two views found the same hand.
// The weak point may veto an inconsistent match, but is never a measurement.
function sameArm(p: Point[], q: Point[], hand: Hand, image: ImageSize, flip: boolean) {
  if (p.length !== 33 || checkPose([q])) return false
  const s = side(hand)
  const scale = distance(p[11 + s], p[23 + s], image)
  if (!(scale > 0.05 * image.height)) return false
  const ids = [11, 13, 15, 23]
  const other = flip ? 1 - s : s
  const arm = ids.map((i) => q[i + other])
  if (!arm.every(visible)) return false
  const [shoulder, elbow, wrist] = arm
  const near = (a: Point, b: Point) => distance(a, b, image) < 0.2 * scale
  const guide = q[16 - other]
  if (near(shoulder, elbow) || near(elbow, wrist) || (visible(guide) && near(wrist, guide))) return false
  return arm.every((point, i) => {
    const b = flip ? { ...point, x: 1 - point.x } : point
    return distance(p[ids[i] + s], b, image) <= 0.1 * scale
  })
}

// Re-observe only one or two consecutive weak wrists during an upward lift.
// Require continuous measurements of the rest of the limb and leg, plus
// visible bookends. No interpolation or synthesis from the opposite hand.
export function wristGaps(
  frames: PoseFrame[],
  reflected: ReadonlyMap<number, Point[]>,
  hand: Hand,
  image: ImageSize,
) {
  const s = side(hand)
  const wrist = (f: PoseFrame) => f.p[15 + s]
  const gaps: PoseFrame[][] = []
  for (let i = 0; i < frames.length; i++) {
    if (visible(wrist(frames[i]))) continue
    const begin = i
    while (i + 1 < frames.length && !visible(wrist(frames[i + 1]))) i++
    if (!begin || i - begin >= 2 || i + 1 >= frames.length) continue
    const span = frames.slice(begin - 1, i + 2)
    if (
      !span.every(
        (f, j) =>
          (!j || (f.t > span[j - 1].t && f.t - span[j - 1].t <= 0.100001)) &&
          [11, 13, 23, 25, 27].every((k) => visible(f.p[k + s])),
      )
    )
      continue
    const before = span[0],
      after = frames[i + 1]
    const scale = distance(before.p[11 + s], before.p[23 + s], image)
    if (
      wrist(after).y >= after.p[11 + s].y ||
      (wrist(before).y - wrist(after).y) * image.height < 0.18 * scale
    )
      continue
    const weak = span.slice(1, -1)
    let y = wrist(before).y
    const rising = weak.every(({ t, p }) => {
      const a = p[15 + s]
      const b = reflected.get(t)
      const guide = p[16 - s]
      if (
        !b ||
        !(a.visibility > 0 && a.visibility < 0.55) ||
        !(a.x >= 0 && a.x <= 1 && a.y >= 0 && a.y <= 1) ||
        (visible(guide) && distance(a, guide, image) < 0.2 * scale) ||
        !sameArm(p, b, hand, image, true)
      )
        return false
      const next = b[16 - s].y
      if ((next - y) * image.height > 0.08 * scale) return false
      y = Math.min(y, next)
      return true
    })
    if (rising && (wrist(after).y - y) * image.height <= 0.08 * scale) gaps.push(weak)
  }
  return gaps
}

// Only the unreflected Full observation can supply a replacement wrist.
// Both Full views and reflected Lite must support the resulting elbow.
export function reobservedWrist(
  p: Point[],
  reflected: Point[],
  full: Point[][],
  reverse: Point[][],
  hand: Hand,
  image: ImageSize,
): Point[] | undefined {
  const s = side(hand)
  if (
    full.length !== 1 ||
    reverse.length !== 1 ||
    visible(p[15 + s]) ||
    !sameArm(p, reflected, hand, image, true) ||
    !sameArm(p, full[0], hand, image, false) ||
    !sameArm(p, reverse[0], hand, image, true)
  )
    return
  const updated = p.slice()
  updated[15 + s] = full[0][15 + s]
  const { width, height } = image
  const arm = [11, 13, 15, 23].map((i) => updated[i + s])
  const segment = 0.2 * distance(arm[0], arm[3], image)
  if (distance(arm[0], arm[1], image) < segment || distance(arm[1], arm[2], image) < segment) return
  const angles = [updated, full[0], reflected, reverse[0]].map((pose, i) =>
    jointAngle(pose, i < 2 ? 13 + s : 14 - s, width, height),
  )
  const ok = angles.filter((value): value is number => value != null)
  const limit = angleLimit('elbow')
  if (ok.length !== 4 || limit == null || Math.max(...ok) - Math.min(...ok) > limit) return
  return updated
}
