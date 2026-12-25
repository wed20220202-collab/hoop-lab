import { angle, project, round, side, visible, type Hand, type Point } from './math'
import { angleLimit } from './uncertainty'

// Always sample the same instant. These are camera rotations in the canvas,
// not corrections to a measured angle. Both models see the same five views.
export const armViews = [0, -10, 10, -20, 20].map((degrees) => (degrees * Math.PI) / 180)

type Arm = { shoulder: Point; elbow: Point; wrist: Point }
type Dimensions = { width: number; height: number }
export type ArmView = Arm & { hip: Point }

// Invert the canvas rotation in pixel space (normalised axes can have different scales).
export function restoreArm(
  poses: Point[][],
  hand: Hand,
  radians: number,
  canvas: Dimensions,
): ArmView | undefined {
  if (poses.length !== 1 || poses[0].length !== 33) return
  const { width: w, height: h } = canvas
  const s = side(hand)
  const selected = [11 + s, 13 + s, 15 + s, 23 + s].map((k) => poses[0][k])
  if (!selected.every(visible)) return
  const cos = Math.cos(radians)
  const sin = Math.sin(radians)
  const points = selected.map((p) => {
    const x = (p.x - 0.5) * w
    const y = (p.y - 0.5) * h
    return {
      x: 0.5 + (cos * x + sin * y) / w,
      y: 0.5 + (cos * y - sin * x) / h,
      visibility: p.visibility,
    }
  })
  if (!points.every(visible)) return
  const [shoulder, elbow, wrist, hip] = points
  return { shoulder, elbow, wrist, hip }
}

function median(values: number[]) {
  const a = values.sort((x, y) => x - y)
  return (a[Math.floor((a.length - 1) / 2)] + a[Math.floor(a.length / 2)]) / 2
}

function centre(points: Point[]): Point {
  return {
    x: median(points.map((p) => p.x)),
    y: median(points.map((p) => p.y)),
    visibility: median(points.map((p) => p.visibility)),
  }
}

// Register the observed arm to the already verified shoulder. Keep everything
// else (including torso length, knees, and the opposite arm) on its original track.
export function refineArm(
  p: Point[],
  hand: Hand,
  image: Dimensions,
  lite: (ArmView | undefined)[],
  full: (ArmView | undefined)[],
  offset = 0,
): Point[] | undefined {
  // A raised cosine tapers the correction into the unmodified trajectory.
  // This limits velocity spikes where the extra measurements begin/end.
  if (!Number.isInteger(offset) || Math.abs(offset) > 2) return
  const weight = 0.5 + 0.5 * Math.cos((Math.PI * offset) / 3)
  const base = restoreArm([p], hand, 0, image)
  if (!base) return
  const { width, height } = image
  const dist = (a: Point, b: Point) => Math.hypot((a.x - b.x) * width, (a.y - b.y) * height)
  const trunk = dist(base.shoulder, base.hip)
  if (!(trunk > 0.05 * height)) return
  const near = (a: Point, b: Point) => dist(a, b) <= 0.2 * trunk
  const longEnough = (a: Arm) =>
    Math.min(dist(a.shoulder, a.elbow), dist(a.elbow, a.wrist)) >= 0.2 * trunk
  const measure = (a: Arm) =>
    angle(
      project(a.shoulder, width, height),
      project(a.elbow, width, height),
      project(a.wrist, width, height),
    )
  const plausible = (a: ArmView | undefined): a is ArmView =>
    !!a &&
    near(a.hip, base.hip) &&
    near(a.shoulder, base.shoulder) &&
    near(a.elbow, base.elbow) &&
    near(a.wrist, base.wrist) &&
    longEnough(a)
  const limit = angleLimit('elbow')
  if (limit == null) return
  function consensus(views: (ArmView | undefined)[], tolerance: number): Arm | undefined {
    // A majority with a valid unrotated detection is required independently
    // for each model. Never let additional rotations outvote a missing arm.
    if (views.length !== armViews.length || !plausible(views[0])) return
    const ok = views.filter(plausible)
    if (ok.length <= armViews.length / 2) return
    const candidate = {
      shoulder: centre(ok.map((a) => a.shoulder)),
      elbow: centre(ok.map((a) => a.elbow)),
      wrist: centre(ok.map((a) => a.wrist)),
    }
    // Component-wise medians can land between two incompatible arm poses.
    // Require a majority of measured angles to support this estimate too.
    const target = measure(candidate)
    if (target == null) return
    const support = ok.filter((view) => {
      const observed = measure(view)
      return observed != null && Math.abs(observed - target) <= tolerance
    })
    return support.length > armViews.length / 2 ? candidate : undefined
  }
  const a = consensus(lite, limit)
  const b = consensus(full, limit)
  if (!a || !b || !longEnough(base) || !longEnough(a) || !longEnough(b)) return
  const x = measure(a)
  const y = measure(b)
  if (x == null || y == null || Math.abs(x - y) > limit) return
  const anchor = centre([a.shoulder, b.shoulder])
  const result = p.slice()
  const s = side(hand)
  for (const key of ['elbow', 'wrist'] as const) {
    const k = (key === 'elbow' ? 13 : 15) + s
    const mid = centre([a[key], b[key]])
    const q = {
      x: round(p[k].x + weight * (mid.x + base.shoulder.x - anchor.x - p[k].x), 5),
      y: round(p[k].y + weight * (mid.y + base.shoulder.y - anchor.y - p[k].y), 5),
      visibility: Math.min(p[k].visibility, a[key].visibility, b[key].visibility),
    }
    if (!visible(q) || !near(q, p[k])) return
    result[k] = q
  }
  const corrected = restoreArm([result], hand, 0, image)
  if (!corrected || !longEnough(corrected)) return
  const fused = measure(corrected)
  if (fused == null || Math.max(Math.abs(fused - x), Math.abs(fused - y)) > limit) return
  return result
}
