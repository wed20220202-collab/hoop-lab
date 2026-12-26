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

// Extension = elbow at the estimated release − elbow at the dip.
// Small opposing shifts at the two endpoints can add up to a large swing
// difference. Use the same rounded deltas on the device and the Worker.
export function anglePolicy(key: string, delta: number, uncertain = false, dipDelta?: number) {
  const limit = angleLimit(key)
  if (limit == null || !Number.isFinite(delta)) return
  if (uncertain) return 'review'
  if (Math.abs(delta) <= limit) return 'hold'
  if (key === 'extension' && dipDelta != null && Math.abs(dipDelta) <= limits.elbow) {
    // Metric differences have at most two decimal places. Compare in hundredths
    // so that the inclusive boundary is symmetric when the clips are swapped.
    const releaseDelta = Math.round(delta * 100) + Math.round(dipDelta * 100)
    if (Math.abs(releaseDelta) <= limits.elbow * 100) return 'hold'
  }
  return 'measured'
}

export const extensionNote =
  '沈み込み時とリリース推定時の肘角の前回差は、それぞれ' + limits.elbow + '°以内です。'
