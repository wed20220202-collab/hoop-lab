import { Activity } from 'lucide-react'
import { liveFields, liveSeconds, liveTrend, type LiveState } from './live'
import type { Options } from './math'

type Props = {
  opt: Options
  current?: LiveState
  selected: string
  select: (key: string) => void
}

export default function LivePanel({ opt, current, selected, select }: Props) {
  const fields = liveFields(opt)
  const field = fields.find((f) => f.key === selected) ?? fields[0]
  const readings = current?.readings ?? []
  const metrics = readings.at(-1)?.metrics
  const trend = liveTrend(readings, field.key, field.unit)
  const missing = current && metrics?.[field.key] == null
  const hint =
    field.key === 'elbow'
      ? '肩・肘・手首を重ねずに映してください。'
      : field.key === 'wristHeight'
        ? '手首と腰を一緒に映してください。'
        : field.key === 'widthRatio'
          ? '両肩と両足が見えるよう正面を向いてください。'
          : '肩から足首まで画面に入れてください。'
  return (
    <div className="ps-live" aria-label="ライブ計測値" role="group">
      <div className="ps-live-grid">
        {fields.map(({ key, label, name, unit }) => {
          const value = metrics?.[key]
          const text = value == null ? '—' : value + unit
          return (
            <button
              className="ps-live-metric"
              key={key}
              type="button"
              aria-label={label + ' ' + (value == null ? '未検出' : text)}
              aria-pressed={key === field.key}
              onClick={() => select(key)}
            >
              <span>{name}</span>
              <strong className="ps-live-value">{text}</strong>
            </button>
          )
        })}
      </div>
      <div className="ps-live-trend">
        <div>
          <span>
            <Activity size={14} />
            {field.label} ・ 直近{liveSeconds}秒
          </span>
          <b>{trend ? trend.low + field.unit + ' 〜 ' + trend.high + field.unit : '—'}</b>
        </div>
        {trend ? (
          <svg viewBox="0 0 300 40" preserveAspectRatio="none" aria-hidden="true">
            <path d="M0 20H300" fill="none" stroke="var(--line)" strokeDasharray="3 4" />
            <polyline
              points={trend.points}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>
        ) : (
          <p>{missing ? hint : '項目をタップすると、その値の変化を表示します。'}</p>
        )}
      </div>
    </div>
  )
}
