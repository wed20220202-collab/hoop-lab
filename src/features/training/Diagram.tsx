import { useId } from 'react'
import type { Drill } from './data'

export function Diagram({ drill, mini = false }: { drill: Drill; mini?: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const d = drill.diagram
  const compact = mini ? 9 : 7.6
  return (
    <svg className="hl-diagram" viewBox="0 0 150 104" role="img" aria-label={d.label}>
      <defs>
        {['run', 'ball'].map((kind) => (
          <marker
            id={kind + id}
            key={kind}
            orient="auto"
            markerWidth="4"
            markerHeight="4"
            refX="3.6"
            refY="2"
          >
            <path d="M0 0L4 2L0 4Z" fill={kind === 'run' ? '#C6FF39' : '#FF853E'} />
          </marker>
        ))}
      </defs>
      <rect width="150" height="104" fill="#101D2B" rx="9" />
      <g fill="none" stroke="#68819C" strokeWidth=".8" opacity=".55">
        <path d="M6 7H144V97H6ZM52 7V60H98V7M14 7V32A63 63 0 0 0 136 32V7" />
        <circle cx="75" cy="60" r="16" />
        <path d="M66 12H84M58 97A17 17 0 0 1 92 97" />
        <circle cx="75" cy="15" r="3" strokeWidth="1.5" />
      </g>
      <g strokeWidth={mini ? 3.6 : 2.1} fill="none" strokeLinejoin="round">
        {d.run?.split(/\s*(?=M)/).map((part, i) => (
          <path key={'run' + i} d={part} stroke="#C6FF39" markerEnd={`url(#run${id})`} />
        ))}
        {d.pass?.split(/\s*(?=M)/).map((part, i) => (
          <path
            key={'ball' + i}
            d={part}
            stroke="#FF853E"
            strokeDasharray="4 2"
            markerEnd={`url(#ball${id})`}
          />
        ))}
      </g>
      {[d.from, ...(d.teammates ?? [])].map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r={compact} fill={i ? '#42A5FF' : '#F5F7FA'} />
          {!mini && (
            <text x={x} y={y + 3} fill="#090B10" textAnchor="middle" fontSize="8" fontWeight="900">
              {i + 1}
            </text>
          )}
        </g>
      ))}
      {d.defenders?.map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r={compact} fill="#FF5263" />
          <path d={`M${x - 3} ${y - 3}l6 6m-6 0l6 -6`} stroke="#28060C" strokeWidth="1.5" />
        </g>
      ))}
    </svg>
  )
}

export function Instruction({ drill }: { drill: Drill }) {
  const d = drill.diagram
  return (
    <div className="hl-instructions">
      <p className="hl-objective">{drill.purpose}</p>
      <figure>
        <Diagram drill={drill} />
        <figcaption>
          <div>{d.label}</div>
          <div className="hl-key">
            {d.run && (
              <span>
                <i />
                移動
              </span>
            )}
            {d.pass && (
              <span>
                <i className="hl-dash" />
                ボールの方向
              </span>
            )}
            {d.defenders && <span>× 相手</span>}
          </div>
        </figcaption>
      </figure>
      <h3>手順</h3>
      <ol>
        {drill.steps.map((s, i) => (
          <li key={s}>
            <b>{i + 1}</b>
            {s}
          </li>
        ))}
      </ol>
      <dl>
        <dt>よくある失敗</dt>
        <dd>{drill.mistake}</dd>
        <dt>上達のポイント</dt>
        <dd>{drill.tip}</dd>
        <dt>注意点</dt>
        <dd>{drill.caution}</dd>
      </dl>
    </div>
  )
}
