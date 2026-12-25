import { useEffect, useRef, useState } from 'react'
import {
  CircleAlert,
  FlipHorizontal2,
  LoaderCircle,
  RotateCcw,
  ScanLine,
  ShieldCheck,
} from 'lucide-react'
import { award, db, storageError, toast, type Analysis } from '../../database'
import { clamp, round, shoot, type Options } from './math'
import { badImage, badVideo, maxClip, scan, type Source } from './media'
import { draw } from './overlay'
import { guidance } from './guidance'
import Playback, { usePlayer, useUrl } from './Playback'

export default function Review({
  source,
  opt,
  mirror,
  onReset,
  onResult,
}: {
  source: Source
  opt: Options
  mirror: boolean
  onReset: () => void
  onResult: (a: Analysis, flipped: boolean) => void
}) {
  const image = useRef<HTMLImageElement>(null),
    overlay = useRef<HTMLCanvasElement>(null)
  const controller = useRef<AbortController | undefined>(undefined)
  const [error, setError] = useState('')
  const [start, setStart] = useState(0),
    [end, setEnd] = useState(0)
  const [duration, setDuration] = useState(0)
  const [persists, setPersists] = useState(false)
  const [progress, setProgress] = useState<number>()
  const [flipped, setFlipped] = useState(mirror)
  const [ratio, setRatio] = useState<number>()
  const busy = progress !== undefined
  const video = source.kind === 'video'
  const url = useUrl(source.blob)
  const player = usePlayer(0, duration, 0, setError)
  const ready = !!ratio && (!video || duration > 0)
  const probing = useRef(false)
  useEffect(() => {
    const timeout = window.setTimeout(() => {
      if (!ready) setError(video ? badVideo : badImage)
    }, 12000)
    return () => window.clearTimeout(timeout)
  }, [ready, video])
  useEffect(() => () => controller.current?.abort(), [])
  function metadata() {
    const v = player.ref.current!
    if (!v.videoHeight || !v.videoWidth) return
    setRatio(v.videoWidth / v.videoHeight)
    const length = Number.isFinite(v.duration) ? v.duration : source.duration
    if (!length) {
      if (!probing.current) {
        probing.current = true
        v.currentTime = 1e7
      }
      return
    }
    if (probing.current) {
      probing.current = false
      v.currentTime = 0
    }
    if (!duration) {
      setDuration(length)
      setEnd(Math.min(maxClip, length))
    }
  }
  async function run() {
    const input = video ? player.ref.current : image.current
    if (!input || busy) return
    setError('')
    player.pause()
    setProgress(0)
    const job = new AbortController()
    controller.current = job
    try {
      const result = await scan(input, opt, start, end, job.signal, (percent, frame) => {
        if (job.signal.aborted) return
        setProgress(percent)
        if (overlay.current)
          draw(overlay.current, {
            frame,
            hand: opt.hand,
            width: ratio!,
            height: 1,
            mirror: flipped,
            preview: true,
          })
      })
      if (job.signal.aborted) return
      const advice = guidance({ ...opt, ...result }, video).advice
      const id =
        crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
      const analysis: Analysis = { ...opt, ...result, at: Date.now(), id, advice }
      if (video && persists) analysis.video = source.blob.slice(0, source.blob.size, source.blob.type)
      let saved = false
      try {
        await db.formAnalyses.add(analysis)
        saved = true
      } catch (e) {
        if (analysis.video) {
          delete analysis.video
          try {
            await db.formAnalyses.add(analysis)
            saved = true
            toast('動画を保存できなかったため、計測値と骨格のみを保存しました。')
          } catch {
            storageError(e)
          }
        } else storageError(e)
      }
      if (saved) void award('scan')
      if (!job.signal.aborted) onResult(analysis, flipped)
    } catch (e) {
      if (!job.signal.aborted) setError((e as Error).message)
      if (video && player.ref.current) player.setTime(start)
    } finally {
      setProgress(undefined)
      if (overlay.current) overlay.current.width = 0
    }
  }
  function change(t: number, isStart: boolean) {
    const min = Math.min(0.05, duration)
    if (isStart) {
      const n = clamp(t, 0, duration - min)
      setStart(n)
      setEnd(clamp(end, n + min, Math.min(n + maxClip, duration)))
      player.setTime(n)
    } else {
      const n = clamp(t, min, duration)
      setEnd(n)
      setStart(clamp(start, Math.max(0, n - maxClip), n - min))
      player.setTime(n)
    }
  }
  return (
    <section className="card stack ps-review">
      <div className="ps-between">
        <h2>{video ? '動画' : '画像'}プレビュー</h2>
        <button type="button" className="ps-text" disabled={busy} onClick={onReset}>
          <RotateCcw size={16} />
          撮り直す
        </button>
      </div>
      <div
        className={'ps-stage' + (busy ? ' ps-scanning' : '')}
        style={{ aspectRatio: ratio ?? 1.6, maxWidth: (ratio ?? 1.6) * 48 + 'svh' }}
      >
        {video ? (
          <video
            ref={player.ref}
            src={url}
            muted
            playsInline
            preload="auto"
            style={{ transform: flipped ? 'scaleX(-1)' : undefined }}
            onLoadedMetadata={metadata}
            onDurationChange={metadata}
            onLoadedData={metadata}
            onError={() => setError(badVideo)}
          />
        ) : (
          <img
            ref={image}
            src={url}
            alt="分析対象"
            style={{ transform: flipped ? 'scaleX(-1)' : undefined }}
            onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
            onError={() => setError(badImage)}
          />
        )}
        <canvas ref={overlay} />
      </div>
      {error && (
        <p role="alert" className="ps-warning">
          <CircleAlert size={18} />
          {error}
        </p>
      )}
      {busy ? (
        <div className="stack" role="status">
          <div className="row">
            <LoaderCircle className="ps-spin" size={20} />
            {video && shoot(opt.mode) && opt.direction === 'side' && (progress ?? 0) >= 0.8
              ? '腕の位置を再確認中'
              : '骨格を検出中'}
            　{Math.floor((progress ?? 0) * 100)}%
          </div>
          <progress max={1} value={progress} />
          {video && shoot(opt.mode) && opt.direction === 'side' && (
            <p className="ps-small">
              初回は腕の照合用モデル（約9.4
              MB）の読み込みに時間がかかることがあります。動画の解析は端末内で行います。
            </p>
          )}
          <button type="button" className="btn secondary" onClick={() => controller.current?.abort()}>
            分析を中止
          </button>
        </div>
      ) : (
        <>
          {video && ready && (
            <>
              <Playback player={player} start={0} end={duration} />
              <div className="ps-trim">
                <div className="ps-between">
                  <b>分析区間</b>
                  <small className="muted">最長 {maxClip} 秒 ・ コマ送りは約 1/30 秒</small>
                </div>
                {(['開始', '終了'] as const).map((title, i) => (
                  <div className="ps-trim-row" key={title}>
                    <span>
                      {title}　{round(i ? end : start, 2)}秒
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={duration}
                      value={i ? end : start}
                      step=".01"
                      onChange={(e) => change(+e.target.value, i === 0)}
                      aria-label={'分析' + title + '時間'}
                    />
                    <button type="button" className="ps-text" onClick={() => change(player.t, i === 0)}>
                      現在位置
                    </button>
                  </div>
                ))}
              </div>
              <label className="ps-check">
                <input
                  type="checkbox"
                  checked={persists}
                  onChange={(e) => setPersists(e.target.checked)}
                />
                元動画全体もこの端末に保存する
              </label>
            </>
          )}
          {ready && (
            <>
              <div className="ps-small">
                <ShieldCheck size={17} />
                {persists
                  ? '元動画には区間外の映像や音声が含まれることがあります。'
                  : 'この端末に計測値と顔を除く骨格座標のみを保存します。'}
              </div>
              <div className="ps-review-actions">
                <button
                  type="button"
                  className="ps-icon"
                  aria-label="左右反転表示"
                  aria-pressed={flipped}
                  onClick={() => setFlipped(!flipped)}
                >
                  <FlipHorizontal2 size={20} />
                </button>
                <button type="button" className="btn primary" onClick={run}>
                  <ScanLine size={20} />
                  分析を開始
                </button>
              </div>
            </>
          )}
        </>
      )}
    </section>
  )
}
