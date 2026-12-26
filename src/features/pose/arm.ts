import {
  angle,
  minArmSegment,
  project,
  round,
  side,
  visible,
  type Hand,
  type Point,
  type PoseFrame,
  type PoseDetail,
} from './math'
import { angleLimit } from './uncertainty'

// Always sample the same instant. These are camera rotations in the canvas,
// not corrections to a measured angle. Both models see the same five views.
export const armViews = [0, -10, 10, -20, 20].map((degrees) => (degrees * Math.PI) / 180)

type Arm = { shoulder: Point; elbow: Point; wrist: Point }
type Dimensions = { width: number; height: number }
export type ArmView = Arm & { hip: Point }
export type ArmWindow = { x: number; y: number; size: number }
export type ArmRecovery = { windows: ArmWindow[]; expected: ArmView }

const scales = [1.25, 1.5, 1.75, 2, 2.5]

function shortSegments(a: ArmView, image: Dimensions) {
  const dist = (p: Point, q: Point) => Math.hypot((p.x - q.x) * image.width, (p.y - q.y) * image.height)
  const min = minArmSegment * dist(a.shoulder, a.hip)
  return {
    upper: dist(a.shoulder, a.elbow) < min,
    forearm: dist(a.elbow, a.wrist) < min,
  }
}

function sameShortSegment(a: ArmView, b: ArmView, image: Dimensions) {
  const x = shortSegments(a, image)
  const y = shortSegments(b, image)
  return (x.forearm && y.forearm) || (x.upper && y.upper)
}

// A single unstable elbow angle can manufacture a peak in angular velocity.
// Keep the measured endpoints, but withhold the derived timing in this case.
export function reliableTiming(
  d: PoseDetail,
  original: PoseFrame[],
  hand: Hand,
  interrupted?: ReadonlySet<number>,
) {
  const release = d.phases.find((p) => p.label === 'リリース推定')?.t
  if (release == null) return false
  return d.frames.every((frame, i) => {
    if (frame.t < d.focus || frame.t > release) return true
    if (frame.t !== original[i]?.t || interrupted?.has(frame.t)) return false
    const raw = restoreArm([original[i].p], hand, 0, d)
    const measured = restoreArm([frame.p], hand, 0, d)
    return raw && measured && !sameShortSegment(raw, measured, d)
  })
}

// If an arm segment collapses in one shot frame, simply rotating the whole
// image may leave too few pixels to localise it. Check a tighter view of
// the player. The before/after positions only validate the new detections.
export function recoveryWindows(
  frames: PoseFrame[],
  smoothed: PoseFrame,
  i: number,
  hand: Hand,
  image: Dimensions,
): ArmRecovery | undefined {
  const prev = frames[i - 1],
    curr = frames[i],
    next = frames[i + 1]
  if (!prev || !curr || !next || curr.t !== smoothed.t) return
  const raw = curr.p
  const dt = next.t - prev.t
  if (!(prev.t < curr.t && curr.t < next.t && dt <= 0.2)) return
  const [a, b, base, original] = [prev.p, next.p, smoothed.p, raw].map((p) =>
    restoreArm([p], hand, 0, image),
  )
  if (!a || !b || !base || !original) return
  const { width, height } = image
  const short = (p: ArmView) => Object.values(shortSegments(p, image)).some(Boolean)
  if (!sameShortSegment(original, base, image) || short(a) || short(b)) return
  const ratio = (curr.t - prev.t) / dt
  const between = (u: Point, v: Point) => ({
    x: u.x + (v.x - u.x) * ratio,
    y: u.y + (v.y - u.y) * ratio,
    visibility: Math.min(u.visibility, v.visibility),
  })
  const expected = {
    shoulder: between(a.shoulder, b.shoulder),
    elbow: between(a.elbow, b.elbow),
    wrist: between(a.wrist, b.wrist),
    hip: between(a.hip, b.hip),
  }
  if (short(expected)) return
  const body = raw.slice(11, 29).filter(visible)
  const xs = body.map((p) => p.x * width)
  const ys = body.map((p) => p.y * height)
  const w = Math.max(...xs) - Math.min(...xs)
  const h = Math.max(...ys) - Math.min(...ys)
  const extent = Math.max(w, h)
  if (!(extent > height * 0.05)) return
  const windows = scales.map((scale) => {
    const size = extent * scale
    return { x: Math.min(...xs) + (w - size) / 2, y: Math.min(...ys) + (h - size) / 2, size }
  })
  return { windows, expected }
}

export function restoreWindow(
  poses: Point[][],
  hand: Hand,
  box: ArmWindow,
  image: Dimensions,
): ArmView | undefined {
  const arm = restoreArm(poses, hand, 0, { width: box.size, height: box.size })
  if (!arm) return
  for (const point of Object.values(arm)) {
    point.x = (box.x + point.x * box.size) / image.width
    point.y = (box.y + point.y * box.size) / image.height
    if (!visible(point)) return
  }
  return arm
}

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

// Register rotations to the verified shoulder. A separately verified short
// segment recovery can update the entire arm only between dip and release.
export function refineArm(
  p: Point[],
  hand: Hand,
  image: Dimensions,
  lite: (ArmView | undefined)[],
  full: (ArmView | undefined)[],
  offset = 0,
  recovery?: ArmRecovery,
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
    Math.min(dist(a.shoulder, a.elbow), dist(a.elbow, a.wrist)) >= minArmSegment * trunk
  const measure = (a: Arm) =>
    angle(
      project(a.shoulder, width, height),
      project(a.elbow, width, height),
      project(a.wrist, width, height),
    )
  const aligned = (a: Arm, b: Arm) =>
    near(a.shoulder, b.shoulder) && near(a.elbow, b.elbow) && near(a.wrist, b.wrist)
  const expected = recovery?.expected
  if (
    expected &&
    (offset <= 0 ||
      longEnough(base) ||
      !longEnough(expected) ||
      !near(expected.hip, base.hip) ||
      !aligned(expected, base))
  )
    return
  const maxError = (a: Arm, b: Arm) =>
    Math.max(dist(a.shoulder, b.shoulder), dist(a.elbow, b.elbow), dist(a.wrist, b.wrist))
  const plausible = (a: ArmView | undefined): a is ArmView =>
    !!a &&
    near(a.hip, base.hip) &&
    aligned(a, base) &&
    (!expected || aligned(a, expected)) &&
    longEnough(a)
  const limit = angleLimit('elbow')
  if (limit == null) return
  function consensus(views: (ArmView | undefined)[], tolerance: number): Arm | undefined {
    // A majority with a valid unrotated detection is required independently
    // for each model. Never let additional rotations outvote a missing arm.
    const count = expected ? scales.length : armViews.length
    if (views.length !== count || !plausible(views[0])) return
    const ok = views.filter(plausible)
    if (ok.length <= count / 2) return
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
    return support.length > count / 2 ? candidate : undefined
  }
  const a = consensus(lite, limit)
  const b = consensus(full, limit)
  if (!a || !b || (!expected && !longEnough(base)) || !longEnough(a) || !longEnough(b)) return
  const x = measure(a)
  const y = measure(b)
  if (x == null || y == null || Math.abs(x - y) > limit) return
  const anchor = centre([a.shoulder, b.shoulder])
  const result = p.slice()
  const s = side(hand)
  const temporal = expected && measure(expected)
  if (expected) {
    const observed = measure(base)
    if (
      temporal == null ||
      observed == null ||
      Math.abs(temporal - observed) <= limit ||
      Math.max(Math.abs(x - temporal), Math.abs(y - temporal)) > limit ||
      maxError(a, b) > 0.1 * trunk
    )
      return
  }
  for (const key of ['shoulder', 'elbow', 'wrist'] as const) {
    if (key === 'shoulder' && !expected) continue
    const k = (key === 'shoulder' ? 11 : key === 'elbow' ? 13 : 15) + s
    const mid = centre([a[key], b[key]])
    const q = {
      x: round(expected ? mid.x : p[k].x + weight * (mid.x + base.shoulder.x - anchor.x - p[k].x), 5),
      y: round(expected ? mid.y : p[k].y + weight * (mid.y + base.shoulder.y - anchor.y - p[k].y), 5),
      visibility: Math.min(p[k].visibility, a[key].visibility, b[key].visibility),
    }
    if (!visible(q) || !near(q, p[k])) return
    result[k] = q
  }
  const corrected = restoreArm([result], hand, 0, image)
  if (!corrected || !longEnough(corrected)) return
  const fused = measure(corrected)
  if (fused == null || Math.max(Math.abs(fused - x), Math.abs(fused - y)) > limit) return
  if (
    expected &&
    (temporal == null ||
      maxError(corrected, expected) >= maxError(base, expected) ||
      maxError(corrected, expected) > 0.12 * trunk ||
      Math.abs(fused - temporal) > limit)
  )
    return
  return result
}
