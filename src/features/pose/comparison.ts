import type { Analysis } from '../../database'
import { metricDelta, metricInfo, shoot, stanceFrame, wristPeak } from './math'

export function referencePoint(a: Analysis) {
  if (a.detail?.kind !== 'video') return a.detail?.kind === 'image' ? '静止画' : '記録'
  return a.detail.phases.find(
    (p) => ['沈み込み', wristPeak, stanceFrame].includes(p.label) && p.t === a.detail!.focus,
  )?.label ?? '動画の代表コマ'
}

// Two fallback frames can show different parts of a shot even when both
// skeletons are reliable. A shared label alone cannot align those frames.
export function isUnresolvedSideShot(a: Analysis): boolean {
  const { detail } = a
  return (
    shoot(a.mode) &&
    a.direction === 'side' &&
    detail?.kind === 'video' &&
    !detail.phases.some((p) => p.label === '沈み込み' && p.t === detail.focus)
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

// The peak timing reliability check does not change the reference angle.
// Preserve the other comparisons when only the timing policy differs.
export function comparableMetric(a: Analysis, b: Analysis, key: string) {
  if (!sameReference(a, b)) return false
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
