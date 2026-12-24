import type { ReactNode } from 'react'
import type { Point } from './questions'

export const courtWidth = 320
export const halfH = 288

function HalfLines() {
  return (
    <g fill="none" stroke="#526378" strokeWidth="1.15">
      <path d="M21 5V64A141 141 0 0 0 299 64V5" />
      <path fill="#1e2a3c" d="M109 5V125H211V5Z" />
      <circle cx="160" cy="125" r="37" />
      <path d="M133 38a27 27 0 0 0 54 0M141 29h38M160 29v5" />
      <circle cx="160" cy="39" r="5" strokeWidth="2" />
      {[44, 62, 80, 98].map((y) => (
        <path key={y} d={'M104 ' + y + 'h5M211 ' + y + 'h5'} />
      ))}
      <path d="M123 288a37 37 0 0 1 74 0" />
    </g>
  )
}
export function CourtLines({ full = false }: { full?: boolean }) {
  const h = full ? halfH * 2 : halfH
  return (
    <>
      <rect width={courtWidth} height={h} fill="#121b2a" />
      <HalfLines />
      {full && (
        <g transform="translate(0 576) scale(1 -1)">
          <HalfLines />
        </g>
      )}
      <rect x="5" y="5" width="310" height={h - 10} fill="none" stroke="#8290a6" strokeWidth="1.3" />
      {full && <path d="M5 288H315" stroke="#8290a6" strokeWidth="1.3" />}
    </>
  )
}
export function Court({ children, label }: { children: ReactNode; label: string }) {
  return (
    <svg viewBox="0 0 320 288" className="hliq-court" aria-label={label} role="group">
      <CourtLines />
      {children}
    </svg>
  )
}

interface DotProps {
  point: Point
  team: 'red' | 'blue' | 'target' | 'success'
  label?: string
  choose?: () => void
  size?: number
  title?: string
}
export function Dot({ point: [x, y], team, label = '', size = 14, choose, title }: DotProps) {
  const fill = { red: '#ff5263', blue: '#42a5ff', target: '#1d2330', success: '#c6ff39' }[team]
  const border = team === 'target' ? '#f5f7fa' : '#111725'
  return (
    <g
      transform={'translate(' + x + ' ' + y + ')'}
      role={choose ? 'button' : undefined}
      aria-label={choose ? (title ?? label) : undefined}
      tabIndex={choose ? 0 : undefined}
      style={choose ? { cursor: 'pointer' } : undefined}
      onClick={choose}
      onKeyDown={(e) => {
        if (choose && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          choose()
        }
      }}
    >
      <circle r={Math.max(size, 24)} fill="transparent" />
      <circle
        r={size}
        fill={fill}
        stroke={border}
        strokeWidth={2}
        strokeDasharray={team === 'target' ? '4 2' : undefined}
      />
      {team === 'red' && !label && (
        <path d="M-5 -5L5 5M5 -5L-5 5" stroke="#471320" strokeWidth="2.8" strokeLinecap="round" />
      )}
      <text
        x="0"
        y={size * 0.33}
        fontFamily="Arial, sans-serif"
        textAnchor="middle"
        fill={team === 'target' ? 'white' : '#0c121f'}
        fontSize={size * 0.95}
        fontWeight={800}
      >
        {label}
      </text>
    </g>
  )
}
export function Ball({ point: [x, y], radius = 8 }: { point: Point; radius?: number }) {
  return (
    <g
      transform={'translate(' + x + ' ' + y + ') scale(' + radius / 10 + ')'}
      stroke="#331709"
      strokeWidth="1.3"
    >
      <circle r="10" fill="#ff762d" />
      <path d="M-9 4L9 -4M-4 -9L4 9M-9 -3Q-2 0 4 -9M-3 9Q-1 2 9 3" fill="none" />
    </g>
  )
}
