import {
  clamp,
  compactArm,
  joints,
  jointAngle,
  labelOf,
  project,
  round,
  side,
  visible,
  type Hand,
  type Point,
  type PoseFrame,
} from './math'

type XY = { x: number; y: number }
const bones = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [24, 26],
  [26, 28],
  [27, 29],
  [29, 31],
  [27, 31],
  [28, 30],
  [30, 32],
  [28, 32],
  [15, 17],
  [15, 19],
  [16, 18],
  [16, 20],
]
const ice = '#eaf8ff',
  blue = '#42a5ff',
  orange = '#ff8a42',
  red = '#ff5263',
  gray = '#a6afbe',
  ink = '#0a101b'
export type Overlay = {
  frame?: PoseFrame
  width: number
  height: number
  mirror: boolean
  hand: Hand
  frontDribble?: boolean
  sideShotVideo?: boolean
  trace?: PoseFrame[]
  reference?: PoseFrame
  refAspect?: number
  joint?: number
  cue?: string
  flagsOnly?: boolean
  primary?: boolean
  preview?: boolean
  captured?: HTMLCanvasElement
}

export function draw(canvas: HTMLCanvasElement, o: Overlay) {
  const width = Math.round(1300 * Math.min(o.width / o.height, 1))
  const height = Math.round(1300 * Math.min(o.height / o.width, 1))
  if (!width || !height) return
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }
  const c = canvas.getContext('2d')
  if (!c) return
  c.clearRect(0, 0, width, height)
  if (!o.frame) return
  if (o.captured) {
    c.save()
    if (o.mirror) {
      c.translate(width, 0)
      c.scale(-1, 1)
    }
    c.drawImage(o.captured, 0, 0, width, height)
    c.restore()
  }
  const p = o.frame.p,
    s = side(o.hand),
    base = Math.min(width, height) / 350
  const norm = (a: Point) => project(a, width, height, o.mirror)
  const points = p.map(norm)
  const joint = o.joint ?? 13 + s
  const compact = o.sideShotVideo && compactArm(p, o.hand, o.width, o.height)
  const relevant =
    joints[joint] ??
    (joint >= 27
      ? [23 + s, 25 + s, 27 + s, 28 - s, 29 + s, 31 + s]
      : joint > 14 && joint <= 16
        ? [11 + s, 13 + s, 15 + s]
        : [11, 12, 23, 24])
  const selected = (i: number) => relevant.includes(i)
  const emphasis = o.primary ? red : orange
  c.lineJoin = 'round'
  c.lineCap = 'round'
  c.shadowColor = '#0009'
  c.shadowBlur = base * 2
  function line(a: XY, b: XY, color: string, size = 1.5, dash = false) {
    c!.beginPath()
    c!.lineWidth = size * base
    c!.strokeStyle = color
    c!.setLineDash(dash ? [base * 4, base * 4] : [])
    c!.moveTo(a.x, a.y)
    c!.lineTo(b.x, b.y)
    c!.stroke()
    c!.setLineDash([])
  }
  function tag(txt: string, at: XY, color: string, align = -1) {
    const ctx = c!,
      y = clamp(at.y, 13 * base, height - 13 * base)
    ctx.font = 'bold ' + base * 13 + 'px sans-serif'
    const w = ctx.measureText(txt).width + base * 13
    const x = clamp(at.x - (align < 0 ? w : 0), base * 4, width - w - base * 4)
    ctx.fillStyle = ink
    ctx.beginPath()
    if (ctx.roundRect) ctx.roundRect(x, y - base * 11, w, base * 22, 4 * base)
    else ctx.rect(x, y - base * 11, w, base * 22)
    ctx.fill()
    ctx.fillStyle = color
    ctx.textBaseline = 'middle'
    ctx.fillText(txt, x + base * 6, y)
    return { x: align < 0 ? x + w : x, y }
  }
  function arrow(a: XY, b: XY, color: string) {
    const theta = Math.atan2(b.y - a.y, b.x - a.x)
    line(a, b, color, 1.6)
    for (const d of [-0.5, 0.5])
      line(
        b,
        { x: b.x - base * 7 * Math.cos(theta + d), y: b.y - base * 7 * Math.sin(theta + d) },
        color,
        1.6,
      )
  }
  if (!o.preview) {
    if (visible(p[23 + s])) {
      const hip = points[23 + s]
      line({ x: hip.x, y: 0 }, { x: hip.x, y: height }, blue, 1, true)
    }
    if (visible(p[11 + s])) {
      const shoulder = points[11 + s]
      line({ x: 0, y: shoulder.y }, { x: width, y: shoulder.y }, blue, 1, true)
    }
  }
  if (o.trace) {
    for (const j of new Set([joint, 23 + s, 15 + s])) {
      if (o.flagsOnly && j !== joint) continue
      o.trace.forEach((f, i) => {
        if (i && visible(f.p[j]) && visible(o.trace![i - 1].p[j]) && f.t - o.trace![i - 1].t <= 0.32) {
          c.globalAlpha = 0.35 + (0.65 * i) / o.trace!.length
          line(norm(o.trace![i - 1].p[j]), norm(f.p[j]), j === joint ? orange : blue, 1.8)
        }
      })
      c.globalAlpha = 1
    }
  }
  if (o.reference) {
    // Align to the dominant hip, rescale by same-side torso length.
    const q = o.reference.p
    const old = q.map((a) => project(a, height * (o.refAspect ?? width / height), height, o.mirror))
    const size = (v: XY[]) => Math.hypot(v[11 + s].x - v[23 + s].x, v[11 + s].y - v[23 + s].y)
    if ([p, q].every((r) => visible(r[11 + s]) && visible(r[23 + s])) && size(old) > 0) {
      const k = size(points) / size(old)
      const ghost = old.map((a) => ({
        x: points[23 + s].x + k * (a.x - old[23 + s].x),
        y: points[23 + s].y + k * (a.y - old[23 + s].y),
      }))
      for (const [i, j] of bones)
        if (visible(q[i]) && visible(q[j])) line(ghost[i], ghost[j], blue, 2.4, true)
      if (
        visible(q[joint]) &&
        visible(p[joint]) &&
        (joint !== 13 + s ||
          !o.sideShotVideo ||
          (!compact && !compactArm(q, o.hand, height * (o.refAspect ?? width / height), height))) &&
        Math.hypot(points[joint].x - ghost[joint].x, points[joint].y - ghost[joint].y) > 10 * base
      )
        arrow(points[joint], ghost[joint], blue)
    }
  }
  for (const [i, j] of bones) {
    if (!visible(p[i]) || !visible(p[j]) || (o.flagsOnly && (!selected(i) || !selected(j)))) continue
    line(points[i], points[j], o.preview ? '#c6ff39' : selected(i) && selected(j) ? emphasis : ice, 2)
  }
  points.forEach((a, i) => {
    if (!visible(p[i]) || i < 11 || (o.flagsOnly && !selected(i))) return
    c.beginPath()
    c.fillStyle = o.preview ? ice : i === joint ? emphasis : ice
    c.strokeStyle = ink
    c.lineWidth = base * 0.8
    c.arc(
      a.x,
      a.y,
      base * (i === joint ? 4.5 : i > 28 || (i >= 17 && i <= 22) ? 1.8 : 3.2),
      0,
      Math.PI * 2,
    )
    c.fill()
    c.stroke()
  })
  if (o.preview) {
    if (o.cue && o.joint != null && visible(p[joint])) {
      const spot = points[joint]
      const sign = spot.x > width / 2 ? -1 : 1
      c.beginPath()
      c.arc(spot.x, spot.y, 7 * base, 0, Math.PI * 2)
      c.lineWidth = 2 * base
      c.strokeStyle = orange
      c.stroke()
      tag(o.cue, { x: spot.x + sign * 10 * base, y: spot.y - 16 * base }, orange, sign)
    }
    return
  }
  for (const j of new Set([13 + s, 25 + s, joint])) {
    if (compact && j === 13 + s) continue
    if (!joints[j] || (o.flagsOnly && j !== joint)) continue
    const value = jointAngle(p, j, o.width, o.height, o.frontDribble)
    if (value === null) continue
    const [a, b, d] = joints[j].map((i) => points[i])
    const theta = (xy: XY) => Math.atan2(xy.y - b.y, xy.x - b.x)
    const start = theta(a),
      end = theta(d)
    const delta = Math.atan2(Math.sin(end - start), Math.cos(end - start))
    c.beginPath()
    c.lineWidth = base * 2.2
    c.strokeStyle = j === joint ? emphasis : ice
    c.arc(b.x, b.y, base * 15, start, end, delta < 0)
    c.stroke()
    const sign = b.x > width / 2 ? 1 : -1
    tag(
      labelOf(j % 2 ? 'left' : 'right') + (j > 20 ? '膝 ' : '肘 ') + round(value) + '°',
      { x: b.x + base * 22 * sign, y: b.y + base * 10 },
      j === joint ? emphasis : ice,
      sign,
    )
  }
  if (o.cue) {
    if (compact && joint === 13 + s) {
      tag('腕が重なるため角度は保留', { x: base * 4, y: height - base * 15 }, gray, 1)
      return
    }
    if (!visible(p[joint])) {
      tag('× 関節が隠れています', { x: base * 4, y: height - base * 15 }, gray, 1)
      return
    }
    const a = points[joint],
      sign = a.x > width / 2 ? -1 : 1
    const b = tag(
      (o.primary ? '! ' : '› ') + o.cue,
      { x: a.x + base * 50 * sign, y: a.y + base * (a.y < height * 0.35 ? 55 : -55) },
      emphasis,
      sign,
    )
    arrow(b, { x: a.x + 5 * base * sign, y: a.y }, emphasis)
  }
}
