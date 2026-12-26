import { allowedMetrics, type CoachInput, type MetricKey } from './coachSchema'
import { metricDelta, metricInfo, shoot } from './features/pose/math'
import { angleLimit, anglePolicy, extensionNote, unreliable } from './features/pose/uncertainty'

export { metricDelta }
// Keep legacy feedback in backups, but never mix a previous interpretation with a new report.
export const coachVersion = 'measured-v16:'
export const coachKey = (input: unknown) => coachVersion + JSON.stringify(input)
export const signed = (value: number) => (value > 0 ? '+' : '') + value

interface Reading {
  key: MetricKey
  label: string
  unit: string
  value: number
  previous?: number
  delta?: number
  policy?: ReturnType<typeof anglePolicy>
}

// Both the device and the Worker use these rules. Axis offsets have no sign.
// Only the two projected knee angles can be compared across sides.
export function coachFacts(input: CoachInput) {
  const { metrics: m, hand, differences } = input
  const review = unreliable(input) || !!input.comparisonUncertain || !!input.dipUnresolved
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
      row.policy = anglePolicy(key, row.delta, review, shoot(input.mode) ? differences.elbow : undefined)
    }
    rows.push(row)
  }
  const changes = rows.filter((r) => r.delta !== undefined)
  const comparison = changes.map((r) => r.label + ' ' + signed(r.delta!) + r.unit).join('、')
  const { leftKnee: left, rightKnee: right, trunk, shoulder, timing } = m
  const kneeGap =
    left !== undefined && right !== undefined ? Math.abs(metricDelta(left, right)) : undefined
  const gapHeld = kneeGap != null && anglePolicy('leftKnee', kneeGap, unreliable(input)) !== 'measured'
  const current: string[] = []
  if (input.dipUnresolved)
    current.push('沈み込みを特定できませんでした。代表コマの角度だけを表示し、前回差は計算しません。')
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
        : gapHeld
          ? '検出誤差を考慮し、どちらが伸びているかは判定を保留します。'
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
  const held = changes.filter((r) => r.policy === 'hold')
  const hasAngles = changes.some((r) => r.policy != null)
  const endpointHold = held.some(
    (r) => r.key === 'extension' && Math.abs(r.delta!) > angleLimit('extension')!,
  )
  const comparisonNote = !hasAngles
    ? ''
    : review
      ? '前回か今回の骨格に不確かな箇所があり、角度の前回差はすべて判定保留です。検出のずれがないか映像で確認しましょう。'
      : held.length
        ? (held.length === changes.filter((r) => r.policy).length
            ? 'すべての角度の前回差'
            : held
                .map((r) => (r.key === 'shoulder' ? '肩' : r.key === 'trunk' ? '体幹' : r.label))
                .join('・') + 'の前回差') +
          'は検出誤差を考慮して判定保留です。' +
          (endpointHold ? extensionNote : '数値だけではフォームの良し悪しは分かりません。')
        : '角度の前回差は画面上の測定値です。差の大小や符号だけではフォームの良し悪しは分かりません。'
  const gapNote =
    gapHeld && kneeGap !== 0
      ? '今回の膝の左右差は検出誤差の影響を受けるため、左右の曲げ方の判定を保留します。'
      : ''
  return { summary, comparison, rows, kneeGap, gapHeld, comparisonNote, gapNote, review }
}
