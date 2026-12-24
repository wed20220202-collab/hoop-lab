import { useEffect, useRef, useState, type RefObject } from 'react'
import { Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { clamp, round, type Phase } from './math'
import { badVideo } from './media'

export function useUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!blob) {
      setUrl(undefined)
      return
    }
    const temp = URL.createObjectURL(blob)
    setUrl(temp)
    return () => URL.revokeObjectURL(temp)
  }, [blob])
  return url
}
export type Player = {
  ref: RefObject<HTMLVideoElement | null>
  t: number
  setTime: (at: number) => void
  running: boolean
  toggle: () => void
  speed: number
  setSpeed: (n: number) => void
  pause: () => void
}
export function usePlayer(
  start: number,
  end: number,
  initial: number,
  onError: (text: string) => void,
): Player {
  const ref = useRef<HTMLVideoElement>(null)
  const [t, setT] = useState(initial)
  const [speed, setSpeed] = useState(0.5)
  const [running, setRunning] = useState(false)
  function pause() {
    ref.current?.pause()
    setRunning(false)
  }
  function setTime(at: number) {
    pause()
    const value = clamp(at, start, end)
    setT(value)
    if (ref.current) ref.current.currentTime = value
  }
  function toggle() {
    if (running) {
      pause()
      return
    }
    if (t >= end - 0.015 || t < start) setTime(start)
    const v = ref.current
    if (v) {
      v.playbackRate = speed
      v.play().catch((e) => {
        if (e.name !== 'AbortError') {
          onError(badVideo)
          pause()
        }
      })
    }
    setRunning(true)
  }
  useEffect(() => {
    if (!running) return
    const v = ref.current
    if (v) v.playbackRate = speed
    let at = performance.now()
    let id: number
    const frame = (now: number) => {
      const elapsed = (Math.max(0, now - at) * speed) / 1000
      at = now
      setT((old) => Math.min(end, v?.currentTime ?? old + elapsed))
      if (v && (v.ended || v.currentTime >= end)) {
        pause()
        return
      }
      id = requestAnimationFrame(frame)
    }
    id = requestAnimationFrame(frame)
    return () => cancelAnimationFrame(id)
  }, [running, speed, end])
  useEffect(() => {
    if (running && t >= end) pause()
  }, [running, t, end])
  return { ref, t, setTime, running, toggle, speed, setSpeed, pause }
}

export default function Playback({
  player: p,
  start,
  end,
  phases = [],
}: {
  player: Player
  start: number
  end: number
  phases?: Phase[]
}) {
  if (!(end > start)) return null
  const current = phases.filter((s) => s.t <= p.t).at(-1)
  return (
    <div className="ps-playback">
      <div className="ps-track">
        <input
          type="range"
          min={start}
          max={end}
          step=".001"
          value={p.t}
          onChange={(e) => p.setTime(+e.target.value)}
          aria-label="再生位置"
        />
        {phases.map((s) => (
          <i key={s.label} style={{ left: (100 * (s.t - start)) / (end - start) + '%' }} />
        ))}
      </div>
      <div className="ps-between">
        <div className="ps-controls">
          <button
            type="button"
            className="ps-icon"
            onClick={() => p.setTime(p.t - 1 / 30)}
            aria-label="1コマ戻す"
          >
            <SkipBack size={17} />
          </button>
          <button
            type="button"
            className="ps-icon ps-action"
            onClick={p.toggle}
            aria-label={p.running ? '一時停止' : '再生'}
          >
            {p.running ? <Pause size={18} /> : <Play fill="currentColor" size={18} />}
          </button>
          <button
            type="button"
            className="ps-icon"
            onClick={() => p.setTime(p.t + 1 / 30)}
            aria-label="1コマ進む"
          >
            <SkipForward size={17} />
          </button>
        </div>
        <span className="ps-time">
          {round(p.t, 2)} / {round(end, 2)}s
        </span>
        <select aria-label="再生速度" value={p.speed} onChange={(e) => p.setSpeed(+e.target.value)}>
          {[0.25, 0.5, 1, 1.5].map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
        </select>
      </div>
      {phases.length > 0 && (
        <div className="ps-tags">
          {phases.map((s) => (
            <button
              type="button"
              key={s.label}
              aria-pressed={current === s}
              onClick={() => p.setTime(s.t)}
            >
              {s.label} <small>{round(s.t, 2)}s</small>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
