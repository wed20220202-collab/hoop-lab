import { angleLimit } from './uncertainty'

// Geometry in image space. No fixed target angles or physical force estimates.
export const modes = {
  shot: 'シュートフォーム',
  free: 'フリースロー',
  defense: 'ディフェンス姿勢',
  dribble: 'ドリブル姿勢',
  jump: 'ジャンプ動作',
}
export type Mode = keyof typeof modes
export type Hand = 'left' | 'right'
export type Direction = 'front' | 'side'
export type Options = { mode: Mode; hand: Hand; direction: Direction }
export type Point = { x: number; y: number; visibility: number }
export type PoseFrame = { t: number; p: Point[] }
export type Phase = { t: number; label: string }
export type PoseDetail = {
  width: number
  height: number
  kind: 'video' | 'image'
  start: number
  end: number
  frames: PoseFrame[]
  phases: Phase[]
  focus: number
  total: number
  // Absent on older results and on modes that do not use the side-shot estimator.
  sideShot?:
    | { version: 2; torsoVerified: boolean }
    | {
        version: 3
        torsoVerified: boolean
        armVerified: boolean
        timingChecked?: true
        releaseReview?: 'checked' | 'ambiguous'
      }
}
export type Metrics = Record<string, number>
export const shoot = (mode: Mode) => mode === 'shot' || mode === 'free'
export const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
export const round = (n: number, precision = 1) => Number(n.toFixed(precision))
// Angles, durations and their deltas are recorded to at most two decimal places.
export function metricDelta(current: number, previous: number) {
  const difference = round(current - previous, 2)
  return difference === 0 ? 0 : difference
}
export const mean = (x: number[]) => x.reduce((sum, y) => sum + y, 0) / x.length
export const sd = (x: number[]) => {
  const m = mean(x)
  return Math.sqrt(mean(x.map((v) => (v - m) ** 2)))
}
const span = (x: number[]) => Math.max(...x) - Math.min(...x)
export const hidden: Point = { x: 0, y: 0, visibility: 0 }
export const visible = (p?: Point): p is Point =>
  Boolean(
    p &&
    Number.isFinite(p.visibility) &&
    p.visibility >= 0.55 &&
    p.x >= 0 &&
    p.x <= 1 &&
    p.y >= 0 &&
    p.y <= 1,
  )
export function redact(p: Point[]): Point[] {
  // Keep the MediaPipe indexing. Discard facial coordinates before any persistence.
  return p.map((q, i) =>
    i < 11 || ![q.x, q.y, q.visibility].every(Number.isFinite)
      ? hidden
      : { x: round(q.x, 5), y: round(q.y, 5), visibility: round(q.visibility, 3) },
  )
}
type XY = { x: number; y: number }
export function project(p: XY, width: number, height: number, mirror = false): XY {
  return { x: (mirror ? 1 - p.x : p.x) * width, y: p.y * height }
}
export function angle(a: XY, b: XY, c: XY): number | null {
  const x = a.x - b.x,
    y = a.y - b.y,
    u = c.x - b.x,
    v = c.y - b.y
  const denom = Math.hypot(x, y) * Math.hypot(u, v)
  if (!Number.isFinite(denom) || denom < 1e-8) return null
  const cos = (x * u + y * v) / denom
  return Number.isFinite(cos) ? (Math.acos(clamp(cos, -1, 1)) * 180) / Math.PI : null
}
export const joints: Record<number, [number, number, number]> = {
  13: [11, 13, 15],
  14: [12, 14, 16],
  25: [23, 25, 27],
  26: [24, 26, 28],
}
export function jointAngle(p: Point[], joint: number, w: number, h: number, frontDribble = false) {
  if (!joints[joint]?.every((i) => visible(p[i]))) return null
  const [a, b, c] = joints[joint].map((i) => project(p[i], w, h))
  if (frontDribble && (joint === 13 || joint === 14)) {
    // A forearm pointing into the camera can have an unstable projected
    // direction even at high landmark visibility. This is a signal gate.
    if (!visible(p[joint + 10])) return null
    const hip = project(p[joint + 10], w, h)
    const torso = Math.hypot(a.x - hip.x, a.y - hip.y)
    const short = Math.min(Math.hypot(a.x - b.x, a.y - b.y), Math.hypot(b.x - c.x, b.y - c.y))
    if (torso < h * 0.05 || short < torso * 0.32) return null
  }
  return angle(a, b, c)
}
export const side = (hand: Hand) => (hand === 'left' ? 0 : 1)
export const labelOf = (hand: Hand) => (hand === 'left' ? '左' : '右')
export const errorText = {
  empty: '全身を検出できません。明るい場所で、頭から足先まで映してください。',
  multiple: '複数の人を検出しました。自分だけが映る位置や区間を選び直してください。',
  hidden: '関節が隠れています。もう少し離れて、肩・腰・膝・足首を映してください。',
  track: '選手の位置が途切れています。カメラを固定し、1人だけが続けて映る区間を選んでください。',
}
export function checkPose(people: Point[][]): string | undefined {
  if (people.length > 1) return errorText.multiple
  const p = people[0]
  if (!p || p.length !== 33) return errorText.empty
  if (![0, 1].some((s) => [11 + s, 23 + s, 25 + s, 27 + s].every((i) => visible(p[i]))))
    return errorText.hidden
}
// Isolate continuous recordings, rejecting cuts or a sudden change of subject.
export function checkTrack(a: PoseFrame, b: PoseFrame) {
  const good = [11, 12, 23, 24].filter((i) => visible(a.p[i]) && visible(b.p[i]))
  if (good.length < 2 || !(b.t > a.t) || b.t - a.t > 0.65) return false
  return mean(good.map((i) => Math.hypot(a.p[i].x - b.p[i].x, a.p[i].y - b.p[i].y))) < 0.27
}
// Maximum interval within one continuous shot, in seconds. Allow binary
// rounding at the boundary (sample times are stored to four decimals).
const maxShotStep = 0.32 + 1e-9

export function smooth(frames: PoseFrame[], sideShot = false): PoseFrame[] {
  return frames.map(({ t, p }, i) => {
    const prev = frames[i - 1],
      next = frames[i + 1]
    if (!prev || !next || next.t - prev.t > 0.45) return { t, p: p.slice() }
    const left = t - prev.t,
      right = next.t - t
    // Across a missed sample within a shot, the neighbours are not symmetric.
    // Keep the light smoothing but don't snap a real turn to their midpoint.
    const uneven =
      sideShot &&
      Math.max(left, right) <= maxShotStep &&
      Math.max(left, right) > 1.5 * Math.min(left, right)
    return {
      t,
      p: p.map((q, j) => {
        const a = prev.p[j],
          b = next.p[j]
        if (!visible(q) || !visible(a) || !visible(b)) return q
        const filter = (k: 'x' | 'y') => {
          const mid = (a[k] + b[k]) / 2
          const clean = !uneven && Math.abs(q[k] - mid) > Math.abs(a[k] - b[k]) + 0.03 ? mid : q[k]
          // Reduce rounding off of a short knee/hip minimum in a side-on shot.
          const weight = sideShot && j >= 23 && j <= 28 ? 0.16 : 0.34
          return round(mid * weight + clean * (1 - weight), 5)
        }
        return { ...q, x: filter('x'), y: filter('y') }
      }),
    }
  })
}
export function nearest(frames: PoseFrame[], t: number): PoseFrame {
  return frames.reduce((a, b) => (Math.abs(t - a.t) <= Math.abs(t - b.t) ? a : b))
}
export function metricInfo(key: string, hand: Hand) {
  const name = labelOf(hand),
    s = side(hand),
    hip = 23 + s,
    elbow = 13 + s,
    knee = 25 + s
  const map: Record<string, [string, string, number]> = {
    elbow: [name + '肘', '°', elbow],
    knee: [name + '膝', '°', knee],
    leftKnee: ['左膝（投影）', '°', 25],
    rightKnee: ['右膝（投影）', '°', 26],
    trunk: ['体幹と鉛直の差', '°', hip],
    shoulder: ['肩と水平の差', '°', 11 + s],
    shoulderGap: ['両肩の高低差', '%', 11 + s],
    stance: ['足幅 / 体幹長', '倍', 27 + s],
    widthRatio: ['足幅 / 肩幅', '倍', 27 + s],
    pelvis: ['骨盤の横ずれ', '%', hip],
    height: ['腰の高さ / 体幹長', '倍', hip],
    wristHeight: [name + '手首と腰の高低差', '%', 15 + s],
    setupKnee: ['セット時の' + name + '膝', '°', knee],
    setupElbow: ['セット時の' + name + '肘', '°', elbow],
    extension: ['肘の伸展量', '°', elbow],
    timing: ['腕と膝の時間差', ' ms', elbow],
    hold: ['腕の維持時間（推定）', ' 秒', elbow],
    hipRange: ['腰の上下幅', '%', hip],
    hipSD: ['腰の高さのばらつき', '%', hip],
    shift: ['骨盤の左右移動幅', '%', hip],
    leftSlide: ['左足の移動幅', '%', 27],
    rightSlide: ['右足の移動幅', '%', 28],
    spread: ['肘の伸展量のばらつき', '°', elbow],
    attempts: ['動作候補', ' 回', elbow],
    wristRange: [name + '手首の上下幅', '%', 15 + s],
    leanSD: ['体幹角度のばらつき', '°', hip],
    riseTime: ['腰が最高点に達するまで', ' 秒', hip],
  }
  const [label, unit, joint] = Object.hasOwn(map, key) ? map[key] : [key, '', hip]
  return { label, unit, joint }
}
export function formatValue(key: string, n: number, hand: Hand) {
  return Number.isFinite(n) ? n + metricInfo(key, hand).unit : '測定不可'
}

function sample({ p, t }: PoseFrame, w: number, h: number, opt: Options) {
  const s = side(opt.hand),
    front = opt.direction === 'front'
  const pt = (i: number) => (visible(p[i]) ? project(p[i], w, h) : undefined)
  const axis = (i: number) => {
    const a = pt(i),
      b = pt(i + 1)
    return front ? a && b && { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : pt(i + s)
  }
  const shoulder = axis(11),
    hip = axis(23),
    ankle = axis(27),
    wrist = pt(15 + s)
  const torso = hip && shoulder ? Math.hypot(hip.x - shoulder.x, hip.y - shoulder.y) : 0
  const scale = torso > h * 0.05 ? torso : 0
  const m: Metrics = {}
  function put(key: string, n: number | null | undefined, decimals = 1) {
    if (n != null && Number.isFinite(n)) m[key] = round(n, decimals)
  }
  const knee = jointAngle(p, 25 + s, w, h)
  const elbow = jointAngle(p, 13 + s, w, h, front && opt.mode === 'dribble')
  if (shoot(opt.mode) || opt.mode === 'dribble') put('elbow', elbow)
  if (front) {
    put('leftKnee', jointAngle(p, 25, w, h))
    put('rightKnee', jointAngle(p, 26, w, h))
  } else put('knee', knee)
  if (scale && hip && shoulder) {
    put('trunk', (Math.atan2(Math.abs(shoulder.x - hip.x), hip.y - shoulder.y) * 180) / Math.PI)
    if (ankle) put('height', (ankle.y - hip.y) / scale, 2)
    if (wrist && opt.mode === 'dribble') put('wristHeight', ((hip.y - wrist.y) / scale) * 100)
    if (front) {
      const width = Math.abs(pt(11)!.x - pt(12)!.x)
      const gap = Math.abs(pt(11)!.y - pt(12)!.y)
      if (width > scale * 0.2) {
        put('shoulder', (Math.atan2(gap, width) * 180) / Math.PI)
        put('shoulderGap', (gap / scale) * 100)
      }
      if (ankle) {
        const stance = Math.abs(pt(27)!.x - pt(28)!.x)
        put('stance', stance / scale, 2)
        if (width > scale * 0.2) put('widthRatio', stance / width, 2)
        put('pelvis', (Math.abs(hip.x - ankle.x) / scale) * 100)
      }
    }
  }
  return { t, m, scale, knee, elbow, hip, shoulder, wrist, ankle, left: pt(27), right: pt(28) }
}
type Sample = ReturnType<typeof sample>
export const wristPeak = '手首が上がった時点'
export const stanceFrame = '足幅の中央値付近'

// Pick a real, fully measured frame. Avoid comparing different parts of
// the dribble cycle or an arbitrary lead-in before a defensive slide.
function representative(seq: Sample[], mode: Mode): Phase | undefined {
  const middle = (seq[0].t + seq[seq.length - 1].t) / 2
  function typical(candidates: Sample[], key: string, label: string) {
    if (!candidates.length) return
    const values = candidates.map((q) => q.m[key]).sort((a, b) => a - b)
    const median =
      (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2
    candidates.sort(
      (a, b) =>
        Math.abs(a.m[key] - median) - Math.abs(b.m[key] - median) ||
        Math.abs(a.t - middle) - Math.abs(b.t - middle),
    )
    return { label, t: candidates[0].t }
  }
  const full = (q: Sample) =>
    Number.isFinite(q.m.trunk) &&
    (Number.isFinite(q.m.knee) || (Number.isFinite(q.m.leftKnee) && Number.isFinite(q.m.rightKnee)))
  if (mode === 'defense') {
    const good = seq.filter((q) => full(q) && Number.isFinite(q.m.stance))
    if (good.length >= seq.length * 0.75) return typical(good, 'stance', stanceFrame)
  }
  if (mode !== 'dribble') return
  const peaks = seq.filter((q, i) => {
    const val = q.m.wristHeight
    if (
      !full(q) ||
      !Number.isFinite(val) ||
      !(val > seq[i - 1]?.m.wristHeight && val >= seq[i + 1]?.m.wristHeight)
    )
      return false
    // Require a distinct rise and fall on either side, without tracking gaps.
    return [-1, 1].every((dir) => {
      for (let j = i + dir; seq[j] && Math.abs(seq[j].t - q.t) <= 0.6; j += dir) {
        const v = seq[j].m.wristHeight
        if (!Number.isFinite(v) || v > val || Math.abs(seq[j].t - seq[j - dir].t) > 0.2) break
        if (val - v >= 12) return true
      }
      return false
    })
  })
  return typical(peaks, 'wristHeight', wristPeak)
}
type ShotPoint = Sample & { knee: number; elbow: number; hip: XY; shoulder: XY; wrist: XY }
function shotPoint(f: Sample): f is ShotPoint {
  return !!(f.knee != null && f.elbow != null && f.hip && f.shoulder && f.wrist && f.scale)
}

// A temporarily misplaced elbow can stop the release search while the hand is
// still rising. Look for sustained contrary evidence without joining two shots
// or moving the endpoint to a later, equally uncertain frame.
export function conflictingExtension(
  fromRelease: Sample[],
  scale: number,
  reflectedReach: ReadonlyMap<number, number>,
) {
  const [first, ...rest] = fromRelease
  if (!first || !shotPoint(first)) return false
  const reach = (q: ShotPoint) => (q.shoulder.y - q.wrist.y) / scale
  const initial = reach(first)
  const mirror = reflectedReach.get(first.t)
  let raised = true
  let risingInMirror = mirror != null && mirror > 0
  let last = first.t
  let support = false
  for (const q of rest) {
    // Use the same time, knee and reach margins as the release search.
    if (q.t - last > maxShotStep || q.t - first.t > 0.65 || !shotPoint(q) || q.knee < first.knee - 9)
      break
    const height = reach(q)
    raised &&= height > 0 && height >= initial - 0.08
    const other = reflectedReach.get(q.t)
    // If the primary view suggests a hand reset, require uninterrupted
    // corroboration in the reflection. Never use it to fill a missing joint.
    risingInMirror &&= other != null && mirror != null && other >= mirror + 0.03
    if (!raised && !risingInMirror) break
    const higher = height >= initial + 0.03 && q.elbow > first.elbow + 1.5
    if (support && higher && q.elbow > first.elbow + 6) return true
    support = higher
    last = q.t
  }
  return false
}

export const releaseMetrics = ['extension', 'timing', 'hold', 'spread', 'attempts']

// A foreshortened upper arm alone can still have a useful projection. Only
// withhold the angle if all three landmarks fit within the arm review's
// minimum segment length, including the shoulder-to-wrist distance.
export const minArmSegment = 0.2
export function compactArm(p: Point[], hand: Hand, width: number, height: number) {
  const s = side(hand)
  const [a, b, c, hip] = [11, 13, 15, 23].map((i) => p[i + s])
  if (![a, b, c, hip].every(visible)) return false
  const dist = (u: Point, v: Point) => Math.hypot((u.x - v.x) * width, (u.y - v.y) * height)
  const torso = dist(a, hip)
  return torso > 0.05 * height && Math.max(dist(a, b), dist(b, c), dist(a, c)) < minArmSegment * torso
}

// Evaluate final image coordinates after phase selection. Removing a point
// before tracking could turn a brief overlap into a different shot.
export function reviewElbowMetrics(d: PoseDetail, opt: Options, metrics: Metrics) {
  if (d.kind !== 'video' || opt.direction !== 'side' || !shoot(opt.mode) || !d.frames?.length)
    return metrics
  const setup = d.phases.find((p) => p.label === 'セット')?.t
  const release = d.phases.find((p) => p.label === 'リリース推定')?.t
  let kept = metrics
  function omit(key: string) {
    if (kept[key] == null) return
    if (kept === metrics) kept = { ...metrics }
    delete kept[key]
  }
  for (const { t, p } of d.frames) {
    if (
      t !== setup &&
      t !== d.focus &&
      t !== release &&
      metrics.spread == null &&
      !(metrics.timing != null && release != null && t >= d.focus && t <= release)
    )
      continue
    if (!compactArm(p, opt.hand, d.width, d.height)) continue
    if (t === setup) omit('setupElbow')
    if (t === d.focus) omit('elbow')
    if (t === d.focus || t === release) {
      omit('extension')
      omit('timing')
    }
    if (t === release) omit('hold')
    if (release != null && t > d.focus && t < release) omit('timing')
    // The endpoints of subsequent attempts are not stored individually.
    if (t === d.focus || release == null || t >= release) omit('spread')
  }
  return kept
}

// A swinging knee can be more flexed than the knee under load. Do not
// compare that step as the dip if the feet spread while the torso keeps
// descending and the shooting arm is still folding into the set position.
function stepBends(samples: Sample[], index: number, release: number) {
  const bends: ShotPoint[] = []
  const dip = samples[index]
  if (!shotPoint(dip) || !dip.left || !dip.right || reach(dip) >= 0) return bends
  const { scale } = dip
  // Match the outer edges in image space. The detector can swap the feet as they cross.
  const low = Math.min(dip.left.x, dip.right.x)
  const high = Math.max(dip.left.x, dip.right.x)
  let peak = dip.knee
  let prior = false
  let last = dip.t
  for (let j = index + 1; j < samples.length; j++) {
    const q = samples[j]
    if (q.t >= release || q.t - last > maxShotStep) break
    if (!shotPoint(q) || !q.left || !q.right) break
    const left = Math.min(q.left.x, q.right.x)
    const right = Math.max(q.left.x, q.right.x)
    const step =
      right - left >= high - low + 0.2 * scale &&
      Math.max(low - left, right - high) >= 0.2 * scale &&
      q.hip.y >= dip.hip.y + 0.04 * scale &&
      q.shoulder.y >= dip.shoulder.y + 0.04 * scale &&
      dip.elbow - q.elbow >= 20 &&
      reach(q) - reach(dip) >= 0.18 * scale
    // Require consecutive observations and a renewed knee bend. Neither a
    // broad stance nor a single misplaced ankle establishes a second bend.
    if (prior && step && peak - q.knee >= 9 && peak - dip.knee >= 9) bends.push(q)
    prior = step
    peak = Math.max(peak, q.knee)
    last = q.t
  }
  return bends
}

// A missing arm restarts shot tracking even when both legs remain visible.
// The first frame after that gap may already be part of the upward drive.
// A selected start has no preceding gap, but it can still show a step.
export function interruptedDip(d: PoseDetail, opt: Options) {
  if (!shoot(opt.mode) || opt.direction !== 'side') return false
  if (d.kind !== 'video' || !d.phases.some((p) => p.label === '沈み込み' && p.t === d.focus))
    return false
  // Some older summaries have phases but no saved frame sequence.
  if (!d.frames?.length) return false
  const i = d.frames.findIndex((f) => f.t === d.focus)
  if (i < 0) return false
  const seq = d.frames.map((f) => sample(f, d.width, d.height, opt))
  const release = d.phases.find((p) => p.label === 'リリース推定')?.t
  if (release != null && stepBends(seq, i, release).length) return true
  if (i === 0) return false
  const prev = d.frames[i - 1]
  if (d.focus - prev.t > maxShotStep) return true
  const s = side(opt.hand)
  if (visible(prev.p[13 + s]) && visible(prev.p[15 + s])) return false

  // Use the same final coordinates and torso scale for new and saved results.
  const dip = seq[i]
  return shotPoint(dip) && legsRising(dip, seq[i - 1], mean(seq.map((q) => q.scale).filter(Boolean)))
}

// Keep the measured frame and clip-wide readings. Use the same projection
// for older records without rewriting the saved skeleton or the backup.
export function withoutShotPhases(d: PoseDetail, metrics: Metrics) {
  const kept = { ...metrics }
  for (const key of ['setupKnee', 'setupElbow', ...releaseMetrics]) delete kept[key]
  const detail: PoseDetail = { ...d, phases: [] }
  if (d.sideShot?.version === 3) {
    detail.sideShot = { ...d.sideShot }
    delete detail.sideShot.releaseReview
  }
  return { detail, metrics: kept }
}

// A truncated step can invalidate the comparison frame without changing
// the number of observed motions. Never replace a stored count by a recount.
export function withoutInterruptedDip(
  d: PoseDetail,
  opt: Options,
  metrics: Metrics,
  knees?: KneeChecks,
  reflected?: ReadonlyMap<number, number>,
) {
  const safe = withoutShotPhases(d, metrics)
  if (d.focus !== d.frames[0]?.t) return safe
  const release = d.phases.find((p) => p.label === 'リリース推定')?.t
  const review = d.sideShot
  if (release == null || (review && (review.version !== 3 || review.releaseReview !== 'checked')))
    return safe
  const seq = d.frames.map((f) => sample(f, d.width, d.height, opt))
  const scale = mean(seq.map((q) => q.scale).filter(Boolean))
  const attempts = findAttempts(seq, scale, knees, reflected)
  const first = attempts[0]
  if (
    !first ||
    first.end.t !== release ||
    attempts.length !== (metrics.attempts ?? 1) ||
    !retryOpeningStep(seq, attempts, scale, knees, reflected) ||
    conflictingExtension(seq.slice(first.index), scale, reflected ?? new Map())
  )
    return safe
  safe.metrics.attempts = attempts.length
  return safe
}

// Smoothing can put a rising wrist above the shoulder a sample early.
// If the elbow or the hip also shows an isolated peak, the dip may
// belong to the gather. Don't silently switch to a later lift.
function unsupportedLift(
  seq: Sample[],
  index: number,
  detail: PoseDetail,
  opt: Options,
  reflected: ReadonlyMap<number, number>,
  original: PoseFrame[],
  scale: number,
) {
  const prev = seq[index - 1],
    peak = seq[index],
    next = seq[index + 1]
  if (!prev || !next || !shotPoint(prev) || !shotPoint(peak) || !shotPoint(next)) return false
  const left = peak.t - prev.t,
    right = next.t - peak.t
  if (
    Math.min(left, right) <= 0 ||
    Math.max(left, right) > 1.5 * Math.min(left, right) ||
    next.t - prev.t > 0.2 + 1e-9 ||
    reach(peak) <= 0 ||
    reach(peak) > 0.08 * peak.scale ||
    reach(next) <= 0
  )
    return false

  const frame = original[index]
  if (!frame || frame.t !== peak.t) return false
  const raw = sample(frame, detail.width, detail.height, opt)
  if (!shotPoint(raw) || reach(raw) > 0) return false
  const elbow = project(frame.p[13 + side(opt.hand)], detail.width, detail.height)
  const upperArm = Math.hypot(elbow.x - raw.shoulder.x, elbow.y - raw.shoulder.y)
  const isolatedElbow =
    upperArm < minArmSegment * raw.scale &&
    Math.min(raw.elbow, peak.elbow) >= Math.max(prev.elbow, next.elbow) + 20

  const a = reflected.get(prev.t),
    b = reflected.get(peak.t),
    c = reflected.get(next.t)
  if (a == null || b == null || c == null || !(a < 0 && b <= 0 && c > 0)) return false
  const dip = seq.findIndex((q) => q.t === detail.focus)
  if (
    dip < 0 ||
    dip >= index ||
    !detail.phases.some((p) => p.label === '沈み込み' && p.t === detail.focus) ||
    !seq.slice(dip, index).every((q) => shotPoint(q) && reach(q) < 0)
  )
    return false
  if (isolatedElbow) return true

  // Reuse the rise gate and the clip-wide scale used to find the attempt.
  // A quick lift can have support on either side of the selected endpoint.
  const bottom = seq[dip].hip
  if (!bottom) return false
  const limit = bottom.y - hipRise * scale
  return peak.hip.y <= limit && prev.hip.y > limit && next.hip.y >= bottom.y
}

// A smoothed knee can suggest a new lift while the unsmoothed leg is
// still extending. Never join attempts or choose a different endpoint.
// Only withhold the estimate when two later samples show more extension
// both before and after smoothing, with no corroborated hand or knee reset.
function disputedKneeStop(
  measured: Sample[],
  raw: Sample[],
  scale: number,
  reflectedReach: ReadonlyMap<number, number>,
  mirrorKnees: KneeChecks,
  landing?: number,
) {
  const first = measured[0],
    base = raw[0]
  if (!first || !base || first.t !== base.t || !shotPoint(first) || !shotPoint(base)) return false
  const lift = (q: ShotPoint) => reach(q) / scale
  const start = lift(first),
    prior = lift(base)
  if (start <= 0 || prior <= 0) return false
  const other = reflectedReach.get(first.t),
    knee = mirrorKnees.get(first.t)
  let stopped = false,
    supported = false
  for (let i = 1; i < measured.length; i++) {
    const q = measured[i],
      a = raw[i]
    if (
      !a ||
      q.t !== a.t ||
      !shotPoint(q) ||
      !shotPoint(a) ||
      q.t <= measured[i - 1].t ||
      q.t - measured[i - 1].t > maxShotStep ||
      q.t - first.t > 0.65 ||
      (landing != null && q.t > landing)
    )
      break
    const k = mirrorKnees.get(q.t)
    if (a.knee < base.knee - 9 || (knee != null && k != null && k < knee - 9)) break
    const height = lift(q),
      original = lift(a)
    if (height <= 0 || height < start - 0.08) break
    const mirror = reflectedReach.get(q.t)
    if (
      (original <= 0 || original < prior - 0.08) &&
      (other == null || other <= 0 || mirror == null || mirror < other + 0.03)
    )
      break
    stopped ||= q.knee < first.knee - 9
    const higher =
      height >= start + 0.03 &&
      original >= prior + 0.03 &&
      q.elbow > first.elbow + 1.5 &&
      a.elbow > base.elbow + 1.5
    if (stopped && supported && higher && q.elbow > first.elbow + 6 && a.elbow > base.elbow + 6)
      return true
    supported = higher
  }
  return false
}

// A conflicting later extension affects the endpoint only. An unsupported
// first lift also invalidates the phase used for comparing the two dips.
export function reviewRelease(
  result: { detail: PoseDetail; metrics: Metrics },
  opt: Options,
  reflectedReach: ReadonlyMap<number, number>,
  original?: PoseFrame[],
  mirrorKnees?: KneeChecks,
) {
  const { detail, metrics } = result
  const review = detail.sideShot
  if (review?.version !== 3 || !shoot(opt.mode) || opt.direction !== 'side') return
  const release = detail.phases.find((p) => p.label === 'リリース推定')
  if (!release) return
  const seq = detail.frames.map((f) => sample(f, detail.width, detail.height, opt))
  const start = seq.findIndex((q) => q.t === release.t)
  if (start < 0) return
  const scale = mean(seq.map((q) => q.scale).filter(Boolean))
  if (
    detail.kind === 'video' &&
    original &&
    unsupportedLift(seq, start, detail, opt, reflectedReach, original, scale)
  ) {
    Object.assign(result, withoutShotPhases(detail, metrics))
    return
  }
  const tail = seq.slice(start)
  if (
    !conflictingExtension(tail, scale, reflectedReach) &&
    !(
      detail.kind === 'video' &&
      original &&
      mirrorKnees &&
      disputedKneeStop(
        tail,
        original
          .slice(start, start + tail.length)
          .map((f) => sample(f, detail.width, detail.height, opt)),
        scale,
        reflectedReach,
        mirrorKnees,
        detail.phases.find((p) => p.label === '着地推定')?.t,
      )
    )
  ) {
    review.releaseReview = 'checked'
    return
  }
  withholdRelease(result)
}

function withholdRelease({ detail, metrics }: { detail: PoseDetail; metrics: Metrics }) {
  if (detail.sideShot?.version === 3) detail.sideShot.releaseReview = 'ambiguous'
  detail.phases = detail.phases.filter((p) => p.label !== 'リリース推定' && p.label !== 'フォロースルー')
  for (const key of releaseMetrics) delete metrics[key]
}

function peakSpeed(seq: ShotPoint[], key: 'knee' | 'elbow') {
  // Times centred between samples, in seconds.
  const slopes = seq
    .slice(1)
    .map((f, i) => ({ t: (f.t + seq[i].t) / 2, v: (f[key] - seq[i][key]) / (f.t - seq[i].t) }))
  return slopes.reduce((a, b) => (a.v > b.v ? a : b))
}

type Attempt = { motion: ShotPoint[]; dip: ShotPoint; end: ShotPoint; index: number; timing: number }
const reach = (q: ShotPoint) => q.shoulder.y - q.wrist.y

// Only reconsider a weak first lift once a separate, complete shot has been
// detected. A landing or an unfinished rise alone cannot undo a release.
function isGather(first: Attempt, next: Attempt, scale: number) {
  const f = first.end
  const prev = first.motion[first.motion.length - 2]
  if (
    next.index - next.motion.length !== first.index ||
    next.dip.t - f.t > 0.65 ||
    f.elbow - first.dip.elbow >= 40 ||
    f.knee >= prev.knee ||
    f.hip.y <= prev.hip.y ||
    reach(f) <= reach(prev) ||
    next.dip.knee >= first.dip.knee - 9 ||
    next.dip.hip.y <= first.dip.hip.y ||
    next.end.elbow < f.elbow + 20
  )
    return false

  // Keep separate throws separate if the hand resets, the first lift was
  // airborne or the track breaks. Compare reach relative to the shoulder.
  const floor = first.dip.ankle?.y
  if (floor == null) return false
  const uncertainFooting = (q: ShotPoint) => !q.ankle || q.ankle.y < floor - 0.1 * scale
  if (first.motion.slice(first.motion.indexOf(first.dip)).some(uncertainFooting)) return false
  // Dropped frames can hide a reset even if the ordinary tracking gap is short.
  const step = (next.end.t - f.t) / next.motion.length
  let last = f
  let highest = reach(f)
  for (const q of next.motion) {
    const height = reach(q)
    if (q.t - last.t > 1.5 * step || height <= 0 || height < highest - 0.18 * scale) return false
    if (
      q.t <= next.dip.t &&
      (uncertainFooting(q) || q.elbow > f.elbow + 1.5 || height < reach(last) - 0.08 * scale)
    )
      return false
    highest = Math.max(highest, height)
    last = q
  }
  return reach(next.dip) > reach(f) + 0.18 * scale
}

// A hand crossing the shoulder during the gather can look like a short
// extension. Only reconsider it after a stronger, complete second lift.
// Neither view supplies coordinates for missing joints in the other.
function crossesShoulder(
  first: Attempt,
  next: Attempt,
  scale: number,
  reflected: ReadonlyMap<number, number> | undefined,
) {
  const peak = first.end
  const before = first.motion.at(-2)
  const after = next.motion[0]
  if (
    !reflected || !before || !after || after === next.dip ||
    next.index - next.motion.length !== first.index ||
    next.dip.t - peak.t > 0.65 ||
    first.motion.slice(0, -1).some((q) => reach(q) >= 0) ||
    after.knee >= peak.knee - 9 || after.hip.y <= peak.hip.y ||
    next.dip.knee >= first.dip.knee - 9 || next.dip.hip.y <= first.dip.hip.y ||
    next.end.elbow < peak.elbow + 20 ||
    next.end.elbow - next.dip.elbow < peak.elbow - first.dip.elbow + 20
  ) return false

  const crossing = (get: (p: ShotPoint) => number | undefined) => {
    const a = get(before), b = get(peak), c = get(after)
    return a != null && b != null && c != null && a < 0 && b > 0 && b <= 0.08 && c > b + 0.18
  }
  if (!crossing((q) => reach(q) / scale) || !crossing((q) => reflected.get(q.t))) return false

  const floor = first.dip.ankle?.y
  if (floor == null) return false
  const track = [...first.motion.slice(first.motion.indexOf(first.dip)), ...next.motion]
  const step = (next.end.t - first.dip.t) / (track.length - 1)
  let isolatedStep = false
  let highest = reach(peak)
  let top = peak.wrist.y
  for (const [i, q] of track.entries()) {
    const prev = track[i - 1]
    if (prev && q.t - prev.t > step * 1.5) return false
    if (q.t <= next.dip.t) {
      if (!q.ankle) return false
      if (q.ankle.y < floor - 0.1 * scale) {
        // A brief ankle excursion early in the gather can occur while the
        // other foot stays planted. Do not infer contact across an occlusion.
        const later = track[i + 1]
        const planted = (['left', 'right'] as const).some((side) => {
          const foot = q[side]
          const start = first.dip[side]
          return foot && start && foot.y >= start.y - 0.05 * scale
        })
        if (
          isolatedStep ||
          q.t >= before.t ||
          !q.left ||
          !q.right ||
          !planted ||
          !prev?.ankle ||
          !later?.ankle ||
          Math.min(prev.ankle.y, later.ankle.y) < floor - 0.1 * scale
        ) return false
        isolatedStep = true
      }
    }
    if (q.t <= peak.t) continue
    // Reject a hand reset even across multiple frames. As the legs drive
    // upwards the shoulder can catch up to a still-rising hand.
    const fall = reach(prev) - reach(q)
    if (
      reach(q) < 0.18 * scale ||
      fall > 0.18 * scale ||
      (fall > 0.08 * scale && q.wrist.y > prev.wrist.y + 0.03 * scale) ||
      q.wrist.y > top + 0.18 * scale
    ) return false
    if (q.t <= next.dip.t && (q.elbow > peak.elbow + 1.5 || reach(q) < highest - 0.18 * scale))
      return false
    highest = Math.max(highest, reach(q))
    top = Math.min(top, q.wrist.y)
  }
  return true
}

type KneeChecks = ReadonlyMap<number, number>

// Two neighbouring samples can straddle the bottom of the same bend.
// Break a close tie only when the hip and a separate mirrored view agree.
function dipAtBottom(motion: ShotPoint[], dip: ShotPoint, mirrorKnees?: KneeChecks) {
  const observed = mirrorKnees?.get(dip.t)
  const limit = angleLimit('knee')
  if (observed == null || limit == null || Math.abs(observed - dip.knee) > limit) return dip
  const i = motion.indexOf(dip)
  for (const j of [i - 1, i + 1]) {
    const q = motion[j]
    if (!q || q.knee - dip.knee > limit / 2 || q.hip.y <= dip.hip.y) continue
    const other = mirrorKnees?.get(q.t)
    if (other == null || other >= observed || Math.abs(other - q.knee) > limit) continue
    const a = motion[Math.min(i, j) - 1]
    const b = motion[Math.max(i, j) + 1]
    if (!a || !b) continue
    const earlier = motion[Math.min(i, j)],
      later = motion[Math.max(i, j)]
    if (Math.max(earlier.t - a.t, later.t - earlier.t, b.t - later.t) > 0.1 + 1e-6) continue
    if (a.knee <= q.knee || b.knee <= q.knee || a.hip.y >= dip.hip.y || b.hip.y >= dip.hip.y) continue
    return q
  }
  return dip
}

// Signal gates suppress tiny tracking fluctuations. They are not coaching norms.
const hipRise = 0.04
function legsRising(f: ShotPoint, from: Sample, scale: number) {
  if (from.knee == null || !from.hip) return false
  return f.knee - from.knee >= 9 && f.hip.y <= from.hip.y - hipRise * scale
}

function liftedFrom(f: ShotPoint, dip: ShotPoint, scale: number) {
  return (
    legsRising(f, dip, scale) && f.elbow - dip.elbow >= 20 && f.wrist.y <= dip.wrist.y - 0.18 * scale
  )
}

function findAttempts(
  samples: Sample[],
  scale: number,
  mirrorKnees?: KneeChecks,
  reflectedReach?: ReadonlyMap<number, number>,
  checkApproach = false,
) {
  const attempts: Attempt[] = []
  // A short pause near the forehead can precede the main elbow extension.
  // Follow the wrist relative to the shoulder, even as a jumper descends.
  const unresolved = (f: ShotPoint, index: number, dip: ShotPoint) => {
    let last = f
    for (let j = index + 1; j < samples.length; j++) {
      const q = samples[j]
      if (q.t - last.t > maxShotStep || q.t - f.t > 0.65) break
      if (!shotPoint(q)) {
        // A small opening with the wrist still climbing just before it
        // disappears cannot establish a peak. Never bridge the occlusion.
        return (
          !q.wrist &&
          q.t - f.t <= maxShotStep &&
          f.elbow - dip.elbow < 40 &&
          reach(last) >= reach(f) + 0.03 * scale
        )
      }
      // Do not follow a lowered arm or a new knee bend into another shot.
      if (
        reach(q) <= 0 ||
        reach(q) < reach(f) - 0.08 * scale ||
        q.knee < f.knee - 9 ||
        q.elbow < f.elbow - 12
      )
        break
      if (j === index + 1 && q.elbow > f.elbow + 1.5) return true
      // A delayed increase needs support on two frames, not a single jump
      // during an otherwise steady hold.
      if (q.elbow > f.elbow + 6 && last.elbow > f.elbow + 1.5) return true
      last = q
    }
    return false
  }
  let motion: ShotPoint[] = []
  for (const [index, f] of samples.entries()) {
    if (!shotPoint(f) || (motion.length && f.t - motion[motion.length - 1].t > maxShotStep)) motion = []
    if (!shotPoint(f)) continue
    motion.push(f)
    motion = motion.filter((q) => f.t - q.t < 1.65)
    if (motion.length < 4 || f.wrist.y >= f.shoulder.y) continue
    let minimum = motion.reduce((a, b) => (a.knee < b.knee ? a : b))
    const missed = !liftedFrom(f, minimum, scale)
    if (missed) {
      if (!checkApproach || attempts.length || !mirrorKnees || !reflectedReach) continue
      const bend = liftAfterStep(motion, minimum, samples, index, scale, mirrorKnees, reflectedReach)
      if (!bend) continue
      minimum = bend
    }
    const prev = motion[motion.length - 2]
    // A clip ending mid-rise cannot establish that extension has levelled off.
    const next = samples[index + 1]
    if (!next || !shotPoint(next) || next.t - f.t > maxShotStep || unresolved(f, index, minimum))
      continue
    // Keep the original release and require a complete rise from either frame.
    if (motion.indexOf(minimum) > motion.length - 3) continue
    const candidate = missed ? minimum : dipAtBottom(motion, minimum, mirrorKnees)
    const dip =
      candidate !== minimum &&
      motion.indexOf(candidate) <= motion.length - 3 &&
      liftedFrom(f, candidate, scale) &&
      !unresolved(f, index, candidate)
        ? candidate
        : minimum
    const rise = motion.slice(motion.indexOf(dip))
    if (f.elbow < prev.elbow - 5) continue
    const arm = peakSpeed(rise, 'elbow'),
      leg = peakSpeed(rise, 'knee')
    if (!(arm.v > 0 && leg.v > 0)) continue
    const attempt = {
      motion: missed ? rise : motion,
      dip,
      end: f,
      index,
      timing: round((arm.t - leg.t) * 1000, 0),
    }
    const earlier = attempts.at(-1)
    if (
      earlier &&
      (isGather(earlier, attempt, scale) || crossesShoulder(earlier, attempt, scale, reflectedReach))
    ) {
      attempts.pop()
      // Retain the normal setup window, without changing the second dip.
      attempt.motion = [...earlier.motion, ...motion].filter((q) => f.t - q.t < 1.65)
    }
    attempts.push(attempt)
    motion = []
  }
  return attempts
}

// Drop the opening sample only for a consistency check. A changed endpoint,
// a changed count or a different later dip means we found a different motion.
function retryOpeningStep(
  samples: Sample[],
  attempts: Attempt[],
  scale: number,
  knees?: KneeChecks,
  reflected?: ReadonlyMap<number, number>,
) {
  const first = attempts[0]
  if (!first || first.dip !== samples[0] || !stepBends(samples, 0, first.end.t).length) return
  const retry = findAttempts(samples.slice(1), scale, knees, reflected)
  if (
    retry.length !== attempts.length ||
    attempts.some((a, i) => a.end !== retry[i].end || (i > 0 && a.dip !== retry[i].dip))
  )
    return
  return retry[0]
}

// The landing of the foot must be followed by a second bend, bracketed by
// higher hips and straighter knees. Check the bend in the reflection too.
function confirmedBend(
  motion: ShotPoint[],
  start: ShotPoint,
  dip: ShotPoint,
  scale: number,
  knees: KneeChecks,
) {
  const i = motion.indexOf(dip),
    j = motion.indexOf(start)
  const left = motion[i - 1],
    right = motion[i + 1]
  if (
    j < 0 ||
    i < j + 2 ||
    !right ||
    Math.max(left.hip.y, right.hip.y) >= dip.hip.y ||
    Math.min(left.knee, right.knee) <= dip.knee ||
    dip.hip.y < start.hip.y + hipRise * scale ||
    dip.shoulder.y < start.shoulder.y + hipRise * scale ||
    start.elbow - dip.elbow < 20 ||
    reach(dip) - reach(start) < 0.18 * scale
  )
    return false
  const peak = motion.slice(j + 1, i).reduce((a, b) => (a.knee > b.knee ? a : b))
  const high = knees.get(peak.t),
    low = knees.get(dip.t),
    limit = angleLimit('knee')
  return (
    peak.knee >= Math.max(start.knee, dip.knee) + 9 &&
    high != null &&
    low != null &&
    limit != null &&
    Math.abs(high - peak.knee) <= limit &&
    Math.abs(low - dip.knee) <= limit &&
    high - low >= 9
  )
}

// A swinging knee and an already open elbow can hide the first shot.
// Only accept a unique second bend followed by a clear push and a high
// wrist that has started to descend in both views.
function liftAfterStep(
  motion: ShotPoint[],
  start: ShotPoint,
  samples: Sample[],
  index: number,
  scale: number,
  knees: KneeChecks,
  reflected: ReadonlyMap<number, number>,
) {
  const end = motion[motion.length - 1],
    prev = motion[motion.length - 2]
  if (end.elbow - start.elbow >= 20 || !legsRising(end, start, scale)) return
  const next = samples[index + 1],
    tail = samples[index + 2]
  if (!next || !tail || !shotPoint(next) || !shotPoint(tail) || tail.t - end.t > maxShotStep) return
  const bends = stepBends(motion, motion.indexOf(start), end.t).filter(
    (q) => q !== prev && liftedFrom(end, q, scale) && confirmedBend(motion, start, q, scale, knees),
  )
  if (bends.length !== 1) return
  const dip = bends[0]
  if (end.elbow - dip.elbow < 40 || prev.elbow - dip.elbow < 20 || prev.elbow >= end.elbow) return
  if ([next, tail].some((q) => q.elbow > end.elbow + 1.5 || q.elbow < end.elbow - 12)) return
  const follows = (height: (q: ShotPoint) => number) =>
    [prev, end, next, tail].every((q) => height(q) > 0.2) &&
    height(end) - height(tail) >= 0.08 &&
    height(next) <= height(end) + 0.03
  if (follows((q) => reach(q) / scale) && follows((q) => reflected.get(q.t) ?? 0)) return dip
}

function shotAttempts(
  samples: Sample[],
  scale: number,
  knees?: KneeChecks,
  reflected?: ReadonlyMap<number, number>,
) {
  const attempts = findAttempts(samples, scale, knees, reflected)
  if (!knees?.size) return attempts
  const retry = retryOpeningStep(samples, attempts, scale, knees, reflected)
  const first = attempts[0]
  if (retry && confirmedBend(first.motion, first.dip, retry.dip, scale, knees)) {
    // The approach was clipped. Keep the original endpoint index and all
    // subsequent shots. Do not invent a setup pose from the truncated step.
    attempts[0] = {
      ...first,
      dip: retry.dip,
      timing: retry.timing,
      motion: retry.motion.slice(retry.motion.indexOf(retry.dip)),
    }
  }
  if (retry || !reflected?.size) return attempts

  // A recovered shot must precede every existing one, with a visible hand
  // reset before the next dip. Never move or merge existing shots here.
  const recovered = findAttempts(samples, scale, knees, reflected, true)
  if (
    recovered.length !== attempts.length + 1 ||
    attempts.some((a, i) => a.dip !== recovered[i + 1].dip || a.end !== recovered[i + 1].end)
  )
    return attempts
  if (first) {
    const between = samples.slice(recovered[0].index + 1, samples.indexOf(first.dip))
    const lowered = (q: Sample) => shotPoint(q) && reach(q) < 0 && (reflected.get(q.t) ?? 0) < 0
    if (
      !between.some(
        (q, i) =>
          i > 0 && q.t - between[i - 1].t <= maxShotStep && lowered(q) && lowered(between[i - 1]),
      )
    )
      return attempts
  }
  return recovered
}

export function shotMotion(
  samples: Sample[],
  scale: number,
  mirrorKnees?: KneeChecks,
  reflectedReach?: ReadonlyMap<number, number>,
) {
  const phases: Phase[] = [],
    extra: Metrics = {}
  const attempts = shotAttempts(samples, scale, mirrorKnees, reflectedReach)
  const swings = attempts.map(({ end, dip }) => round(end.elbow - dip.elbow))
  if (attempts.length) {
    const { motion, dip, end: f, timing } = attempts[0]
    const rise = motion.slice(motion.indexOf(dip))
    const setup = motion[0]
    if (setup.t < dip.t && setup.knee > dip.knee + 4 && setup.hip.y < dip.hip.y) {
      phases.push({ label: 'セット', t: setup.t })
      extra.setupKnee = round(setup.knee)
      extra.setupElbow = round(setup.elbow)
    }
    phases.push(
      { label: '沈み込み', t: dip.t },
      { label: '伸び上がり', t: rise[1].t },
      { label: 'リリース推定', t: f.t },
    )
    extra.extension = swings[0]
    extra.timing = timing
    const after = samples.filter((q) => q.t > f.t && q.t - f.t <= 1.5)
    let last = f.t
    for (const q of after) {
      if (
        !shotPoint(q) ||
        q.t - last > maxShotStep ||
        q.elbow < f.elbow - 12 ||
        q.wrist.y >= q.shoulder.y
      )
        break
      if (last === f.t) phases.push({ label: 'フォロースルー', t: q.t })
      last = q.t
    }
    if (last > f.t) extra.hold = round(last - f.t, 2)
    const floor = dip.ankle?.y
    if (floor != null) {
      const airborne = [...rise, ...after].find((q) => q.ankle && q.ankle.y < floor - scale * 0.1)
      const landing =
        airborne && after.find((q) => q.ankle && q.t > airborne.t && q.ankle.y >= floor - scale * 0.05)
      if (landing) phases.push({ label: '着地推定', t: landing.t })
    }
  }
  if (swings.length > 1) {
    extra.attempts = swings.length
    extra.spread = round(sd(swings))
  }
  return { phases, extra }
}

// Compare arms on the same decoded image before and after torso refinement.
// The reflection can corroborate the primary arm but never supplies its points.
export function corroboratedArm(
  pose: Point[],
  torso: Point[],
  mirrored: Point[] | undefined,
  hand: Hand,
  width: number,
  height: number,
) {
  const limit = angleLimit('elbow')
  if (limit == null || !mirrored) return false
  const s = side(hand)
  const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y)
  function arm(p: Point[], mirror = false) {
    const points = [11, 13, 15, 23].map((i) => p[i + (mirror ? 1 - s : s)])
    if (!points.every(visible) || points[2].y >= points[0].y) return
    const xy = points.map((q) => project(q, width, height, mirror))
    const scale = distance(xy[0], xy[3])
    if (
      scale <= height * 0.05 ||
      Math.min(distance(xy[0], xy[1]), distance(xy[1], xy[2])) < minArmSegment * scale
    )
      return
    const elbow = angle(xy[0], xy[1], xy[2])
    if (elbow != null) return { xy, scale, elbow }
  }
  const other = arm(mirrored, true)
  if (!other) return false
  return [pose, torso].every((p) => {
    const main = arm(p)
    if (!main || Math.abs(main.elbow - other.elbow) > limit) return false
    const tolerance = Math.min(main.scale, other.scale) * 0.2
    return main.xy.every((v, j) => distance(v, other.xy[j]) <= tolerance)
  })
}

// One unverified torso can pull an adjacent raised arm towards the ball.
// Run after dip refinement so improving the overlay cannot change which
// comparison frame or second-pass arm was accepted.
export function reviewIsolatedGap(
  result: ReturnType<typeof measureFrames>,
  opt: Options,
  raw: PoseFrame[],
  verified: ReadonlySet<number>,
  arms: ReadonlySet<number>,
  mirror: ReadonlyMap<number, number>,
  knees: KneeChecks,
  original: PoseFrame[],
) {
  const d = result.detail,
    review = d.sideShot
  if (
    !arms.size ||
    review?.version !== 3 ||
    !review.torsoVerified ||
    !review.releaseReview ||
    d.kind !== 'video' ||
    opt.direction !== 'side' ||
    !shoot(opt.mode) ||
    !d.phases.some((p) => p.label === '沈み込み' && p.t === d.focus) ||
    raw.length !== d.frames.length ||
    raw.some((f, i) => f.t !== d.frames[i].t)
  )
    return result

  const s = side(opt.hand)
  const tolerance = 0.2
  const height = (f: PoseFrame) => {
    const q = sample(f, d.width, d.height, opt)
    return shotPoint(q) ? reach(q) / q.scale : undefined
  }
  const supported = (f: PoseFrame) => {
    if (!verified.has(f.t) || !arms.has(f.t)) return false
    const h = height(f),
      other = mirror.get(f.t)
    return (
      h != null && other != null && Math.min(h, other) > tolerance && Math.abs(h - other) <= tolerance
    )
  }
  const adjacent = (l: number, r: number) =>
    Math.min(l, r) > 0 && l + r <= 0.2 + 1e-9 && Math.max(l, r) <= 1.5 * Math.min(l, r)
  const frames = d.frames.slice()
  const release = d.phases.find((p) => p.label === 'リリース推定')?.t
  let changed = false,
    interrupted = false
  for (let i = 1; i + 1 < frames.length; i++) {
    const a = raw[i - 1],
      f = raw[i],
      b = raw[i + 1]
    // Leave the entire dip recheck window and any accepted endpoint intact.
    if (
      f.t <= d.focus + 0.2 ||
      f.t === release ||
      !supported(f) ||
      verified.has(a.t) === verified.has(b.t) ||
      !adjacent(f.t - a.t, b.t - f.t)
    )
      continue
    const step = verified.has(a.t) ? 1 : -1
    const middle = raw[i + step],
      far = raw[i + 2 * step]
    if (
      !far ||
      !supported(far) ||
      (mirror.get(middle.t) ?? 0) <= tolerance ||
      !adjacent(Math.abs(middle.t - f.t), Math.abs(far.t - middle.t))
    )
      continue
    const before = height(f),
      after = height(frames[i])
    if (
      before == null ||
      after == null ||
      Math.abs(after - before) <= tolerance ||
      Math.abs(after - mirror.get(f.t)!) <= tolerance
    )
      continue
    const p = frames[i].p.slice()
    for (const j of [13 + s, 15 + s]) p[j] = f.p[j]
    frames[i] = { t: f.t, p }
    changed = true
    if (release != null && Math.min(f.t, middle.t) <= release) interrupted = true
  }
  if (!changed) return result

  // Re-measure the displayed geometry. Keep only a single, unchanged attempt
  // and never promote an ambiguous release on the strength of this repair.
  const single = (list: PoseFrame[]) => {
    const seq = list.map((f) => sample(f, d.width, d.height, opt))
    const attempts = shotAttempts(seq, mean(seq.map((q) => q.scale).filter(Boolean)), knees, mirror)
    return attempts.length === 1 && attempts[0].dip.t === d.focus
  }
  if (!single(d.frames) || !single(frames)) return result
  const next = measureFrames({ ...d, frames }, opt, knees, mirror)
  if (next.detail.focus !== d.focus) return result
  next.detail.sideShot = { ...review }
  reviewRelease(next, opt, mirror, original, knees)
  if (next.detail.sideShot?.version !== 3 || !next.detail.sideShot.releaseReview) return result
  if (review.releaseReview === 'ambiguous') withholdRelease(next)
  const phases = next.detail.phases
  if (
    phases.length !== d.phases.length ||
    phases.some((p, i) => p.label !== d.phases[i].label || p.t !== d.phases[i].t) ||
    next.metrics.hold !== result.metrics.hold ||
    next.metrics.extension !== result.metrics.extension
  )
    return result
  if (interrupted || result.metrics.timing == null) delete next.metrics.timing
  return next
}

type ArmReview = { verified: ReadonlySet<number>; interrupted: Set<number> }

// An isolated jump below the shoulder can make the smoother reject a real
// rise one sample earlier. Keep the original elbow and wrist on both sides
// only if the reflection supports both and the filter displaced one of them.
// Never substitute reflected coordinates or reconstruct the middle frame.
function protectRaisedArms(
  input: Pick<PoseDetail, 'frames' | 'width' | 'height'>,
  filtered: PoseFrame[],
  opt: Options,
  reflected: ReadonlyMap<number, number>,
  review: ArmReview,
) {
  const height = (f: PoseFrame) => {
    const q = sample(f, input.width, input.height, opt)
    return shotPoint(q) ? reach(q) / q.scale : undefined
  }
  const tolerance = 0.2
  const series = input.frames.map((f, i) => {
    const mirror = reflected.get(f.t)
    if (mirror == null || !(mirror > 0)) return
    const raw = height(f)
    const smoothHeight = height(filtered[i])
    if (raw == null || smoothHeight == null) return
    return {
      t: f.t,
      raw,
      agrees: Math.abs(raw - mirror) <= tolerance,
      stable: Math.abs(smoothHeight - mirror) <= tolerance,
    }
  })
  const s = side(opt.hand)
  for (let i = 1; i < series.length - 1; i++) {
    const a = series[i - 1],
      b = series[i],
      c = series[i + 1]
    if (!a || !b || !c || c.t - a.t > 0.2 + 1e-9) continue
    const left = b.t - a.t, right = c.t - b.t
    if (Math.min(left, right) <= 0 || Math.max(left, right) > 1.5 * Math.min(left, right)) continue
    if (
      b.raw >= 0 || b.agrees || !b.stable ||
      !a.agrees || !c.agrees || (a.stable && c.stable) ||
      Math.min(a.raw, c.raw) <= tolerance ||
      !review.verified.has(a.t) || !review.verified.has(c.t)
    ) continue
    for (const j of [i - 1, i + 1]) {
      for (const k of [13 + s, 15 + s]) filtered[j].p[k] = input.frames[j].p[k]
    }
    review.interrupted.add(b.t)
  }
}

export function analyze(
  input: Omit<PoseDetail, 'focus' | 'phases'>,
  opt: Options,
  mirrorKnees?: KneeChecks,
  reflectedReach?: ReadonlyMap<number, number>,
  armReview?: ArmReview,
) {
  if (!input.frames.length) throw new Error(errorText.empty)
  if (input.frames.some((f, i) => i > 0 && !checkTrack(input.frames[i - 1], f)))
    throw new Error(errorText.track)
  const sideShot = input.kind === 'video' && opt.direction === 'side' && shoot(opt.mode)
  const frames = smooth(input.frames, sideShot)
  if (sideShot && armReview && reflectedReach)
    protectRaisedArms(input, frames, opt, reflectedReach, armReview)
  return measureFrames({ ...input, frames }, opt, mirrorKnees, reflectedReach)
}

// Measurement and overlay must see identical coordinates. The second pass
// revisits the decoded frame, so never apply temporal smoothing a second time.
export function measureFrames(
  input: Omit<PoseDetail, 'focus' | 'phases'>,
  opt: Options,
  mirrorKnees?: KneeChecks,
  reflectedReach?: ReadonlyMap<number, number>,
) {
  const frames = input.frames
  const seq = frames.map((f) => sample(f, input.width, input.height, opt))
  const scales = seq.map((q) => q.scale).filter(Boolean)
  if (!scales.length) throw new Error(errorText.hidden)
  const scale = mean(scales)
  let phases: Phase[] = [],
    extra: Metrics = {}
  const video = input.kind === 'video'
  if (video && seq.length >= 4 && frames.length >= input.total * 0.65) {
    const rangeOf = (key: string, values: (number | undefined)[], variation?: string) => {
      const valid = values.filter((v): v is number => v !== undefined && Number.isFinite(v))
      if (valid.length < 4 || valid.length < seq.length * 0.75) return
      extra[key] = round((span(valid) / scale) * 100)
      if (variation) extra[variation] = round((sd(valid) / scale) * 100)
    }
    rangeOf(
      'hipRange',
      seq.map((q) => q.hip?.y),
      'hipSD',
    )
    const trunks = seq.map((q) => q.m.trunk).filter(Number.isFinite)
    if (trunks.length >= 4 && trunks.length >= seq.length * 0.75) extra.leanSD = round(sd(trunks))
    if (opt.direction === 'front') {
      rangeOf(
        'shift',
        seq.map((q) => q.hip?.x),
      )
      rangeOf(
        'leftSlide',
        seq.map((q) => q.left?.x),
      )
      rangeOf(
        'rightSlide',
        seq.map((q) => q.right?.x),
      )
    }
    if (opt.mode === 'dribble')
      rangeOf(
        'wristRange',
        seq.map((q) => q.wrist?.y),
      )
    const selected = representative(seq, opt.mode)
    if (selected) phases.push(selected)
    if (shoot(opt.mode) && opt.direction === 'side') {
      const result = shotMotion(seq, scale, mirrorKnees, reflectedReach)
      phases = result.phases
      extra = { ...extra, ...result.extra }
    }
    if (opt.mode === 'jump' && seq.every((q) => q.hip && q.ankle)) {
      // A plateau starts on the first frame at peak hip height.
      const top = seq.reduce((a, b) => (a.hip!.y <= b.hip!.y ? a : b))
      const before = seq.slice(0, seq.indexOf(top))
      if (before.length >= 2) {
        // Track the ascent ending at this peak. Do not pair its apex with a
        // deeper dip from an earlier jump in a multi-attempt clip.
        let low = before[before.length - 1]
        for (let i = before.length - 2; i >= 0; i--) {
          const candidate = before[i]
          if (low.hip!.y - candidate.hip!.y > scale * 0.12) break
          if (candidate.hip!.y > low.hip!.y) low = candidate
        }
        if (low.hip!.y - top.hip!.y > scale * 0.12) {
          phases.push({ label: '沈み込み', t: low.t }, { label: '腰の最高点', t: top.t })
          extra.riseTime = round(top.t - low.t, 2)
          const landing = seq.find((q) => q.t > top.t && q.ankle!.y >= low.ankle!.y - 0.05 * scale)
          if (landing && top.ankle!.y < low.ankle!.y - 0.1 * scale)
            phases.push({ label: '着地推定', t: landing.t })
        }
      }
    }
  }
  const best = seq.reduce((a, b) => (Object.keys(a.m).length >= Object.keys(b.m).length ? a : b))
  const focus = phases.find((p) => ['沈み込み', wristPeak, stanceFrame].includes(p.label))?.t ?? best.t
  const m = seq.find((q) => q.t === focus)!.m
  if (!Object.keys(m).length) throw new Error(errorText.hidden)
  const s = side(opt.hand),
    keys = [11 + s, 23 + s, 25 + s, 27 + s]
  if (shoot(opt.mode) || opt.mode === 'dribble') keys.push(13 + s, 15 + s)
  if (opt.direction === 'front') keys.push(12 - s, 24 - s, 26 - s, 28 - s)
  const confidence = round(
    (mean(frames.map((f) => mean(keys.map((i) => (visible(f.p[i]) ? f.p[i].visibility : 0))))) *
      frames.length) /
      input.total,
    2,
  )
  const detail = { ...input, frames, phases, focus }
  const metrics = reviewElbowMetrics(detail, opt, { ...m, ...extra })
  if (interruptedDip(detail, opt))
    return { ...withoutInterruptedDip(detail, opt, metrics, mirrorKnees, reflectedReach), confidence }
  return { detail, metrics, confidence }
}
