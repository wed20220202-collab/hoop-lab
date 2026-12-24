import { useEffect, useReducer, useRef, useState, type PointerEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  CirclePlus,
  Download,
  ExternalLink,
  FolderOpen,
  Hand,
  ListVideo,
  Minus,
  MoveDiagonal,
  PencilLine,
  Play,
  Redo2,
  RotateCcw,
  Save,
  Square,
  Trash2,
  Undo2,
} from 'lucide-react'
import { award, db, fmtDate, storageError, toast } from '../../database'
import { Ball, CourtLines, Dot } from './Court'
import {
  boardSchema,
  clampPoint,
  edit,
  freshBoard,
  lessons,
  openBoard,
  scaleBoard,
  tween,
  type Board,
  type Mark,
  type Step,
} from './board'
import type { Point } from './questions'

type Mode = 'move' | Mark['mode']
const tools = [
  ['move', '選手', Hand, '選手やボールをドラッグして配置'],
  ['run', '移動', ArrowUpRight, '始点から終点までなぞって移動矢印を描く'],
  ['pass', 'パス', MoveDiagonal, 'パスを出す場所から受ける場所へなぞる'],
  ['screen', 'スクリーン', Minus, 'スクリーンを置く場所へなぞってT字を描く'],
  ['free', 'ペン', PencilLine, '指やマウスで自由に描く'],
] as const
interface Gesture {
  pointer: number
  start: Point
  index: number
  mode: Mode
  points: Point[]
  preview: Step
}

function Marks({ mark: { points, mode } }: { mark: Mark }) {
  const [x, y] = points.at(-1)!
  const [a, b] = points[0]
  const angle = (Math.atan2(y - b, x - a) * 180) / Math.PI
  const color = { run: '#c6ff39', pass: '#ff9c58', free: '#ecf2ff', screen: '#ffdf70' }[mode]
  return (
    <g stroke={color} strokeWidth="2.3" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <polyline
        points={points.map((p) => p.join(',')).join(' ')}
        strokeDasharray={mode === 'pass' ? '6 6' : undefined}
      />
      {mode !== 'free' && (
        <path
          transform={'translate(' + x + ' ' + y + ') rotate(' + angle + ')'}
          d={mode === 'screen' ? 'M0 -10V10' : 'M-8 -5L0 0 -8 5'}
        />
      )}
    </g>
  )
}

async function downloadPng(svg: SVGSVGElement, full: boolean, title: string) {
  const copy = svg.cloneNode(true) as SVGSVGElement
  copy.removeAttribute('class')
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  copy.setAttribute('width', '1280')
  copy.setAttribute('height', full ? '2304' : '1152')
  const url = URL.createObjectURL(
    new Blob([new XMLSerializer().serializeToString(copy)], { type: 'image/svg+xml;charset=utf-8' }),
  )
  const canvas = document.createElement('canvas')
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = reject
      img.src = url
    })
    canvas.width = 1280
    canvas.height = full ? 2304 : 1152
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error()
    ctx.drawImage(img, 0, 0)
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error())), 'image/png'),
    )
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = title + '.png'
    document.body.appendChild(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  } catch {
    toast('画像を出力できませんでした。空き容量とブラウザの設定を確認してください。')
  } finally {
    URL.revokeObjectURL(url)
    canvas.width = canvas.height = 0
  }
}

export default function Tactics() {
  const records = useLiveQuery(() => db.tactics.orderBy('at').reverse().toArray(), []) ?? []
  const [history, dispatch] = useReducer(edit, undefined, () => openBoard(freshBoard()))
  const [name, setName] = useState('マイ戦術')
  const [recordId, setRecordId] = useState('')
  const [saved, setSaved] = useState(() => ({ board: history.now.board, name }))
  const [mode, setMode] = useState<Mode>('move')
  const [preview, setPreview] = useState<Step | null>(null)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [saving, setSaving] = useState(false)
  const {
    now: { board, at },
  } = history
  const { steps, full } = board
  const step = steps[at]
  const display = preview ?? step
  const dirty = saved.board !== board || saved.name !== name
  const lesson = lessons.find((l) => l.name === board.lesson)
  const svg = useRef<SVGSVGElement>(null)
  const gesture = useRef<Gesture | null>(null)
  const panel = useRef<HTMLDetailsElement>(null)
  const validName = name.trim() || 'マイ戦術'
  const instructions = tools.find(([id]) => id === mode)![3]
  function change(next: Board, index = at) {
    dispatch({ type: 'change', next: { board: next, at: index } })
  }
  function changeStep(next: Step) {
    change({ ...board, steps: steps.map((s, i) => (i === at ? next : s)) })
  }
  function jump(index: number) {
    dispatch({ type: 'jump', at: index })
  }
  function addStep() {
    const list = [...steps]
    list.splice(at + 1, 0, { dots: step.dots, marks: [] })
    change({ ...board, steps: list }, at + 1)
    setMode('move')
  }
  function begin() {
    setPreview(null)
    jump(0)
    setPlaying(true)
    svg.current?.scrollIntoView({ block: 'center' })
  }
  useEffect(() => {
    if (!playing) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    let handle = 0
    let last = 0
    const started = performance.now()
    function tick(now: number) {
      const elapsed = Math.max(0, ((now - started) * speed) / 1450)
      const n = Math.min(Math.floor(elapsed), steps.length - 1)
      if (n !== last) {
        last = n
        dispatch({ type: 'jump', at: n })
      }
      if (n === steps.length - 1) {
        setPlaying(false)
        setPreview(null)
        return
      }
      const t = Math.min(1, Math.max(0, (elapsed - n - 0.15) / 0.76))
      if (!reduce) setPreview(tween(steps[n], steps[n + 1], t))
      handle = requestAnimationFrame(tick)
    }
    handle = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(handle)
  }, [playing, steps, speed])
  function stop() {
    setPlaying(false)
    setPreview(null)
  }
  function coords(e: PointerEvent<SVGSVGElement>): Point {
    const node = e.currentTarget
    const p = node.createSVGPoint()
    p.x = e.clientX
    p.y = e.clientY
    const loc = p.matrixTransform(node.getScreenCTM()!.inverse())
    return clampPoint([Math.round(loc.x), Math.round(loc.y)], full, 3)
  }
  function pointerStart(e: PointerEvent<SVGSVGElement>) {
    if (playing || gesture.current || e.button !== 0 || !e.isPrimary) return
    const p = coords(e)
    let index = -1
    if (mode === 'move') {
      let min = 25
      step.dots.forEach(([x, y], i) => {
        const d = Math.hypot(x - p[0], y - p[1])
        if (d <= min) {
          min = d
          index = i
        }
      })
      if (index === -1) return
    } else if (step.marks.length >= 128) {
      toast('このステップの線は128本までです。新しいステップを追加してください。')
      return
    }
    e.currentTarget.setPointerCapture(e.pointerId)
    gesture.current = { pointer: e.pointerId, start: p, index, mode, points: [p], preview: step }
  }
  function pointerMove(e: PointerEvent<SVGSVGElement>) {
    const g = gesture.current
    if (!g || g.pointer !== e.pointerId) return
    const p = coords(e)
    if (g.mode === 'move') {
      const [x, y] = step.dots[g.index]
      const next = clampPoint(
        [x + p[0] - g.start[0], y + p[1] - g.start[1]],
        full,
        g.index === 10 ? 10 : 16,
      )
      g.preview = { ...step, dots: step.dots.map((dot, i) => (i === g.index ? next : dot)) }
    } else {
      const [x, y] = g.points.at(-1)!
      if (Math.hypot(x - p[0], y - p[1]) <= 1) return
      g.points = g.mode === 'free' ? [...g.points.slice(0, 2047), p] : [g.start, p]
      g.preview = { ...step, marks: [...step.marks, { mode: g.mode, points: g.points }] }
    }
    setPreview(g.preview)
  }
  function pointerEnd(e: PointerEvent<SVGSVGElement>, commit: boolean) {
    const g = gesture.current
    if (!g || g.pointer !== e.pointerId) return
    if (commit && g.preview !== step) changeStep(g.preview)
    gesture.current = null
    setPreview(null)
  }
  function open(name: string, target: unknown, id = '') {
    const parsed = boardSchema.safeParse(target)
    if (!parsed.success) {
      toast('戦術データを読み込めませんでした。')
      return
    }
    if (dirty && !window.confirm('保存していない変更を破棄して開きますか？')) return
    stop()
    setMode('move')
    setRecordId(id)
    setName(name)
    setSaved({ board: parsed.data, name })
    dispatch({ type: 'open', board: parsed.data })
    if (panel.current) panel.current.open = false
  }
  async function persist(asNew = false) {
    if (saving) return
    setSaving(true)
    try {
      const id = asNew || !recordId ? crypto.randomUUID() : recordId
      await db.tactics.put({ id, name: validName, at: Date.now(), data: board })
      setRecordId(id)
      setName(validName)
      setSaved({ board, name: validName })
      toast('「' + validName + '」をこの端末に保存しました。')
      await award('tactics')
    } catch (e) {
      storageError(e)
    } finally {
      setSaving(false)
    }
  }
  async function remove(id: string, title: string) {
    if (!window.confirm('保存済みの「' + title + '」を削除しますか？')) return
    try {
      await db.tactics.delete(id)
      if (id === recordId) setRecordId('')
      toast('保存した戦術を削除しました。')
    } catch (e) {
      storageError(e)
    }
  }
  return (
    <div className="stack">
      <details className="card hliq-folder" ref={panel}>
        <summary>
          <FolderOpen size={18} />
          戦術例・保存済みの戦術<span>{records.length} 件保存</span>
        </summary>
        <div className="stack">
          <h3>戦術例を開く</h3>
          <div className="hliq-lessons">
            {lessons.map((l) => (
              <button className="btn secondary" key={l.name} onClick={() => open(l.name, l.board)}>
                {l.name}
              </button>
            ))}
          </div>
          <h3>この端末の戦術</h3>
          {!records.length && <p className="muted">保存した戦術はここから開けます。</p>}
          {records.map((r) => (
            <div className="hliq-saved" key={r.id}>
              <button onClick={() => open(r.name, r.data, r.id)}>
                {r.name}
                <small className="muted">{fmtDate(r.at)}</small>
              </button>
              <button
                className="hliq-icon"
                aria-label={r.name + 'を削除'}
                onClick={() => remove(r.id, r.name)}
              >
                <Trash2 size={18} />
              </button>
            </div>
          ))}
          <button className="btn secondary" onClick={() => open('マイ戦術', freshBoard())}>
            <CirclePlus size={17} />
            新規ボード
          </button>
        </div>
      </details>
      {lesson && (
        <div className="hliq-comment">
          <strong>{lesson.name}</strong>
          {lesson.objective}
          <p>{lesson.tip}</p>
          {lesson.name === '2-3ゾーン' && (
            <a
              className="hliq-source"
              href="https://www.japanbasketball.jp/players_development"
              target="_blank"
              rel="noreferrer"
            >
              JBA マンツーマンの推進
              <ExternalLink size={15} />
            </a>
          )}
        </div>
      )}
      <div className="hliq-workbench">
        <section className="hliq-drawing card">
          <div className="hliq-between">
            <div className="hliq-options hliq-view">
              {['ハーフ', 'オール'].map((type, i) => (
                <button
                  key={type}
                  disabled={playing}
                  aria-pressed={full === !!i}
                  onClick={() => {
                    if (full !== !!i) change(scaleBoard(board, !!i))
                  }}
                >
                  {type}
                </button>
              ))}
            </div>
            <div className="hliq-actions">
              <button
                className="hliq-icon"
                title="元に戻す"
                aria-label="元に戻す"
                disabled={playing || !history.past.length}
                onClick={() => dispatch({ type: 'undo' })}
              >
                <Undo2 size={18} />
              </button>
              <button
                className="hliq-icon"
                title="やり直す"
                aria-label="やり直す"
                disabled={playing || !history.future.length}
                onClick={() => dispatch({ type: 'redo' })}
              >
                <Redo2 size={18} />
              </button>
              <button
                className="hliq-icon"
                title="初期化"
                aria-label="初期化"
                disabled={playing}
                onClick={() => {
                  if (window.confirm('全ステップを初期化しますか？ 元に戻すこともできます。')) {
                    change(freshBoard(), 0)
                    setMode('move')
                  }
                }}
              >
                <RotateCcw size={17} />
              </button>
            </div>
          </div>
          <div className="hliq-tools">
            {tools.map(([type, label, Icon]) => (
              <button
                key={type}
                aria-pressed={mode === type}
                disabled={playing}
                onClick={() => setMode(type)}
              >
                <Icon size={19} />
                {label}
              </button>
            ))}
          </div>
          <p className="hliq-caption">{playing ? 'ステップ ' + (at + 1) + ' を再生中' : instructions}</p>
          <svg
            ref={svg}
            className={'hliq-court hliq-board ' + (full ? 'hliq-full' : '')}
            viewBox={'0 0 320 ' + (full ? 576 : 288)}
            role="group"
            aria-label="戦術ボード・青5人と赤5人、ボール"
            onPointerDown={pointerStart}
            onPointerMove={pointerMove}
            onPointerUp={(e) => pointerEnd(e, true)}
            onPointerCancel={(e) => pointerEnd(e, false)}
            onLostPointerCapture={(e) => pointerEnd(e, false)}
          >
            <CourtLines full={full} />
            {display.dots.slice(0, 10).map((p, i) => (
              <Dot
                point={p}
                team={i < 5 ? 'blue' : 'red'}
                key={i}
                label={String((i % 5) + 1)}
                size={14}
              />
            ))}
            <Ball point={display.dots[10]} radius={9} />
            {display.marks.map((m, i) => (
              <Marks key={i} mark={m} />
            ))}
          </svg>
          <div className="hliq-steps">
            <button
              className="hliq-icon"
              disabled={playing || at === 0}
              onClick={() => jump(at - 1)}
              aria-label="前のステップ"
            >
              <ChevronLeft size={18} />
            </button>
            <select
              aria-label="ステップを選択"
              disabled={playing}
              value={at}
              onChange={(e) => jump(Number(e.target.value))}
            >
              {steps.map((_, i) => (
                <option key={i} value={i}>
                  STEP {i + 1} / {steps.length}
                </option>
              ))}
            </select>
            <button
              className="hliq-icon"
              disabled={playing || at === steps.length - 1}
              onClick={() => jump(at + 1)}
              aria-label="次のステップ"
            >
              <ChevronRight size={18} />
            </button>
            <button
              className="hliq-icon"
              disabled={playing || steps.length === 1}
              aria-label="ステップ削除"
              title="ステップ削除"
              onClick={() =>
                change({ ...board, steps: steps.filter((_, i) => i !== at) }, Math.max(0, at - 1))
              }
            >
              <Trash2 size={18} />
            </button>
          </div>
        </section>
        <section className="card stack hliq-board-side">
          <h3 className="row">
            <ListVideo size={21} />
            ステップをつなぐ
          </h3>
          <p className="muted">
            ステップを追加して選手やボールを移動すると、配置の変化を連続再生できます。矢印や線は各ステップだけに表示されます。
          </p>
          <button className="btn secondary" disabled={playing || steps.length === 32} onClick={addStep}>
            <CirclePlus size={17} />
            ステップを追加
          </button>
          <div className="hliq-play">
            <select
              aria-label="再生速度"
              disabled={playing}
              value={speed}
              onChange={(e) => setSpeed(Number(e.target.value))}
            >
              {[0.5, 1, 1.5, 2].map((n) => (
                <option key={n} value={n}>
                  {n}倍
                </option>
              ))}
            </select>
            <button className="btn primary" disabled={steps.length < 2} onClick={playing ? stop : begin}>
              {playing ? (
                <>
                  <Square size={15} />
                  停止
                </>
              ) : (
                <>
                  <Play size={16} />
                  再生
                </>
              )}
            </button>
          </div>
          <hr />
          <label className="hliq-field">
            戦術名{dirty && <span>未保存</span>}
            <input
              placeholder="マイ戦術"
              value={name}
              maxLength={48}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button className="btn secondary" disabled={saving || playing} onClick={() => void persist()}>
            <Save size={17} />
            {recordId ? '上書き保存' : '端末に保存'}
          </button>
          {recordId && (
            <button
              className="btn secondary"
              disabled={saving || playing}
              onClick={() => void persist(true)}
            >
              別の戦術として保存
            </button>
          )}
          <button
            className="btn secondary"
            disabled={playing}
            onClick={() =>
              svg.current && void downloadPng(svg.current, full, validName + '-' + (at + 1))
            }
          >
            <Download size={17} />
            現在の図をPNGで保存
          </button>
        </section>
      </div>
    </div>
  )
}
