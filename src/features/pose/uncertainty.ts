// Provisional review margins for 2-D comparisons, not confidence intervals,
// training targets, or bounds on MediaPipe's error. Keep units explicit.
const limits: Readonly<Record<string, number>> = {
  elbow: 15,
  setupElbow: 15,
  extension: 15,
  spread: 15,
  knee: 10,
  setupKnee: 10,
  leftKnee: 15,
  rightKnee: 15,
  trunk: 5,
  leanSD: 5,
  shoulder: 5,
}

export function angleLimit(key: string): number | undefined {
  return Object.hasOwn(limits, key) ? limits[key] : undefined
}

export function unreliable(a: {
  confidence?: number
  detail?: { sideShot?: { torsoVerified: boolean; armVerified?: boolean } }
}) {
  const sideShot = a.detail?.sideShot
  return (
    (a.confidence != null && a.confidence < 0.8) ||
    sideShot?.torsoVerified === false ||
    sideShot?.armVerified === false
  )
}

export function anglePolicy(key: string, delta: number, uncertain = false) {
  const limit = angleLimit(key)
  if (limit == null || !Number.isFinite(delta)) return
  if (uncertain) return 'review'
  return Math.abs(delta) <= limit ? 'hold' : 'measured'
}
