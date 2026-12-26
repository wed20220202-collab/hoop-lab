import type { Analysis } from '../../database'
import {
  interruptedDip,
  withoutShotPhases,
  metricDelta,
  metricInfo,
  releaseMetrics,
  shoot,
  stanceFrame,
  wristPeak,
} from './math'

function interruptedShot(a: Analysis) {
  return shoot(a.mode) && a.direction === 'side' && !!a.detail && interruptedDip(a.detail)
}

export function reviewShot(a: Analysis): Analysis {
  if (!a.detail || !interruptedShot(a)) return a
  return { ...a, ...withoutShotPhases(a.detail, a.metrics) }
}

export function referencePoint(a: Analysis) {
  if (interruptedShot(a)) return '動画の代表コマ'
  if (a.detail?.kind !== 'video') return a.detail?.kind === 'image' ? '静止画' : '記録'
  return (
    a.detail.phases.find(
      (p) => ['沈み込み', wristPeak, stanceFrame].includes(p.label) && p.t === a.detail!.focus,
    )?.label ?? '動画の代表コマ'
  )
}

// Two fallback frames can show different parts of a shot even when both
// skeletons are reliable. A shared label alone cannot align those frames.
export function isUnresolvedSideShot(a: Analysis): boolean {
  const { detail } = a
  return (
    shoot(a.mode) &&
    a.direction === 'side' &&
    detail?.kind === 'video' &&
    (interruptedDip(detail) ||
      !detail.phases.some((p) => p.label === '沈み込み' && p.t === detail.focus))
  )
}

export function sameReference(a: Analysis, b: Analysis) {
  return (
    a.mode === b.mode &&
    a.hand === b.hand &&
    a.direction === b.direction &&
    a.detail?.kind === b.detail?.kind &&
    a.detail?.sideShot?.version === b.detail?.sideShot?.version &&
    !isUnresolvedSideShot(a) &&
    !isUnresolvedSideShot(b) &&
    referencePoint(a) === referencePoint(b)
  )
}

export function releaseReview(detail: Analysis['detail']) {
  return detail?.sideShot?.version === 3 ? detail.sideShot.releaseReview : undefined
}

export const isReleaseMetric = (key: string) => releaseMetrics.includes(key)

// Release and peak checks do not change the dip or setup angles. Older
// recordings without a release check can still be compared with each other.
export function comparableMetric(a: Analysis, b: Analysis, key: string) {
  if (!sameReference(a, b)) return false
  if (isReleaseMetric(key)) {
    const review = releaseReview(a.detail)
    if (review === 'ambiguous' || review !== releaseReview(b.detail)) return false
  }
  if (key !== 'timing') return true
  const checked = ({ detail }: Analysis) =>
    detail?.sideShot?.version === 3 && detail.sideShot.timingChecked === true
  return checked(a) === checked(b)
}

// The manual comparison can point to any compatible recording. The coach
// always compares with the most recent strictly earlier matching observation.
export function previousAnalysis(a: Analysis, history: Analysis[]) {
  let prior: Analysis | undefined
  for (const entry of history) {
    if (
      entry.id !== a.id &&
      entry.at < a.at &&
      (!prior || entry.at > prior.at) &&
      sameReference(a, entry)
    )
      prior = entry
  }
  return prior
}

// These readings stay on the device, even when the user opts into AI advice.
export function localChanges(a: Analysis, prior?: Analysis | null) {
  if (!prior || prior.at >= a.at || !sameReference(a, prior)) return []
  const keys =
    a.mode === 'dribble'
      ? ['wristHeight', 'wristRange', 'hipRange']
      : a.mode === 'jump'
        ? ['hipRange', 'riseTime']
        : a.mode === 'shot' || a.mode === 'free'
          ? ['hipRange']
          : []
  return keys.flatMap((key) => {
    const value = a.metrics[key],
      previous = prior.metrics[key]
    if (!Number.isFinite(value) || !Number.isFinite(previous)) return []
    const { label, unit } = metricInfo(key, a.hand)
    return [{ key, label, unit, value, previous, delta: metricDelta(value, previous) }]
  })
}
