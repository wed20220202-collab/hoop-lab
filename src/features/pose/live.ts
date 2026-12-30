import {
  checkPose,
  checkTrack,
  errorText,
  labelOf,
  measureFrames,
  metricInfo,
  shoot,
  type Metrics,
  type Options,
  type Point,
  type PoseFrame,
} from './math'

export const liveSeconds = 5
export const staleMs = 750
type Reading = { t: number; metrics: Metrics }
export type LiveState = { frame: PoseFrame; readings: Reading[] }

export function liveFields({ mode, hand, direction }: Options) {
  const front = direction === 'front'
  const knees = front ? ['leftKnee', 'rightKnee'] : ['knee']
  const keys = shoot(mode)
    ? ['elbow', ...knees, 'trunk']
    : mode === 'dribble'
      ? ['wristHeight', ...(front ? [] : ['elbow']), ...knees, 'trunk']
      : mode === 'defense' && front
        ? ['widthRatio', ...knees, 'trunk']
        : [...knees, 'trunk', 'height']
  const short: Record<string, string> = {
    leftKnee: '左膝',
    rightKnee: '右膝',
    trunk: '体幹',
    wristHeight: labelOf(hand) + '手首高',
    widthRatio: '足幅',
    height: '腰の高さ',
  }
  return keys.map((key) => {
    const { label, unit, joint } = metricInfo(key, hand)
    return { key, label, unit, joint, name: short[key] ?? label }
  })
}

// Keep only one pose to check continuity. The trend contains numbers, never images or tracks.
export function measureLive(
  people: Point[][],
  t: number,
  width: number,
  height: number,
  opt: Options,
  previous?: LiveState,
): LiveState | string {
  const issue = checkPose(people)
  if (issue) return issue
  if (!(width > 0 && height > 0 && Number.isFinite(t))) return errorText.hidden
  const frame = { t, p: people[0] }
  try {
    // Single video frame keeps elbow occlusion checks, without selecting a shot phase.
    const { metrics } = measureFrames(
      {
        kind: 'video',
        frames: [frame],
        width,
        height,
        start: t,
        end: t,
        total: 1,
      },
      opt,
    )
    if (!liveFields(opt).some(({ key }) => Number.isFinite(metrics[key]))) return errorText.hidden
    const readings =
      previous && checkTrack(previous.frame, frame)
        ? previous.readings.filter((r) => t - r.t <= liveSeconds)
        : []
    readings.push({ t, metrics })
    return { frame, readings }
  } catch (error) {
    if (error instanceof Error && error.message === errorText.hidden) return errorText.hidden
    throw error
  }
}

export function liveTrend(readings: Reading[], key: string, unit: string) {
  // A missing joint cuts its own trace. Never draw through a gap in the measurements.
  const samples = readings.slice(readings.findLastIndex((r) => !Number.isFinite(r.metrics[key])) + 1)
  if (samples.length < 2) return
  const end = samples[samples.length - 1].t
  const values = samples.map((r) => r.metrics[key])
  const low = Math.min(...values),
    high = Math.max(...values)
  // Avoid magnifying sub-degree jitter into full-height swings.
  const span = Math.max(high - low, unit === '°' ? 30 : unit === '%' ? 40 : 0.5)
  const mid = (high + low) / 2
  const points = samples
    .map(({ t }, i) => {
      const x = 300 * (1 - (end - t) / liveSeconds)
      const y = 20 - (32 * (values[i] - mid)) / span
      return [x.toFixed(1), y.toFixed(1)].join(',')
    })
    .join(' ')
  return { low, high, points }
}
