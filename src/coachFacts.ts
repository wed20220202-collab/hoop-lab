import { allowedMetrics, type CoachInput, type MetricKey } from './coachSchema'
import { metricDelta, metricInfo } from './features/pose/math'

export { metricDelta }
// Keep legacy feedback in backups, but never mix a previous interpretation with a new report.
export const coachVersion = 'measured-v11:'
export const coachKey = (input: unknown) => coachVersion + JSON.stringify(input)
export const signed = (value: number) => (value > 0 ? '+' : '') + value

interface Reading {
  key: MetricKey
  label: string
  unit: string
  value: number
  previous?: number
  delta?: number
}

// Both the device and the Worker use these rules. Axis offsets have no sign.
// Only the two projected knee angles can be compared across sides.
export function coachFacts(input: CoachInput) {
  const { metrics: m, hand, differences } = input
  const rows: Reading[] = []
  for (const key of allowedMetrics) {
    const value = m[key]
    if (value === undefined) continue
    const { label, unit } = metricInfo(key, hand)
    const delta = differences[key]
    const row: Reading = { key, value, label, unit }
    if (delta !== undefined) {
      row.previous = metricDelta(value, delta)
      row.delta = metricDelta(value, row.previous)
    }
    rows.push(row)
  }
  const changes = rows.filter((r) => r.delta !== undefined)
  const comparison = changes.map((r) => r.label + ' ' + signed(r.delta!) + r.unit).join('、')
  const { leftKnee: left, rightKnee: right, trunk, shoulder, timing } = m
  const kneeGap =
    left !== undefined && right !== undefined ? Math.abs(metricDelta(left, right)) : undefined
  const current: string[] = []
  if (trunk !== undefined)
    current.push(trunk === 0 ? '体幹は鉛直と一致（0°）。' : '体幹は鉛直から' + trunk + '°。')
  if (shoulder !== undefined)
    current.push(
      shoulder === 0 ? '両肩を結ぶ線は水平（0°）。' : '両肩を結ぶ線は水平から' + shoulder + '°。',
    )
  if (left !== undefined && right !== undefined) {
    const relation =
      left === right
        ? '左右は同じ角度です。'
        : (left > right ? '左膝' : '右膝') + 'のほうが画面上では伸びています。'
    current.push('膝の投影角は左' + left + '°、右' + right + '°（左右差' + kneeGap + '°）。' + relation)
  } else if (left !== undefined || right !== undefined) {
    current.push(
      (left !== undefined ? '左' : '右') +
        '膝の投影角は' +
        (left ?? right) +
        '°。左右差は測定できません。',
    )
  }
  const other = rows.filter(
    (r) => !['trunk', 'shoulder', 'leftKnee', 'rightKnee', 'timing'].includes(r.key),
  )
  if (other.length) current.push(other.map((r) => r.label + ' ' + r.value + r.unit).join('、') + '。')
  if (timing !== undefined)
    current.push(
      '計測上、' +
        (timing === 0
          ? '腕と膝の伸展速度のピークは同時（0 ms）。'
          : (timing > 0 ? '膝' : '腕') + 'の伸展速度のピークが' + Math.abs(timing) + ' ms先です。'),
    )
  const summary = current.join('')
  return { summary, comparison, rows, kneeGap }
}
