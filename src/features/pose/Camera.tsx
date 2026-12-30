import { useCallback, useEffect, useRef, useState } from 'react'
import { Camera, Circle, Radio, RefreshCcw, Square, X } from 'lucide-react'
import { cameraStream, createDetector, maxClip, recordTypes, type Source } from './media'
import { checkPose, modes, labelOf, type Options } from './math'
import { liveFields, measureLive, staleMs, type LiveState } from './live'
import LivePanel from './LivePanel'
import { draw } from './overlay'

type Props = Options & {
  live: boolean
  onSource: (s: Source, mirror: boolean) => void
  onClose: (msg?: string) => void
}
export default function CameraView({ mode, hand, direction, live, onSource, onClose }: Props) {
  const opt = { mode, hand, direction }
  const [reading, setReading] = useState<LiveState>()
  const [selected, setSelected] = useState(() => liveFields(opt)[0].key)
  const activeMetric = useRef(selected)
  const [front, setFront] = useState(false)
  const [ready, setReady] = useState(false)
  const [delay, setDelay] = useState(3)
  const [counter, setCounter] = useState<number>()
  const [secs, setSecs] = useState<number>()
  const [status, setStatus] = useState('カメラを準備中')
  const [size, setSize] = useState([4, 3])
  const ref = useRef<HTMLVideoElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const current = useRef<MediaRecorder | undefined>(undefined)
  const controller = useRef<AbortController | undefined>(undefined)
  const dead = useRef(false)
  const timer = useRef<number | undefined>(undefined)
  const formats = recordTypes()
  const mime = formats[0]
  const busy = counter !== undefined || secs !== undefined
  const close = useCallback(() => {
    window.clearInterval(timer.current)
    if (current.current) {
      const rec = current.current
      rec.onstop = null
      rec.ondataavailable = null
      rec.onerror = null
      if (rec.state !== 'inactive') rec.stop()
      current.current = undefined
    }
    controller.current?.abort()
    const video = ref.current
    if (video?.srcObject) {
      ;(video.srcObject as MediaStream).getTracks().forEach((t) => t.stop())
      video.srcObject = null
    }
  }, [])
  useEffect(() => {
    let stream: MediaStream | undefined
    const job = new AbortController()
    controller.current = job
    dead.current = false
    const video = ref.current!
    const fields = liveFields({ mode, hand, direction })
    let expiry: number | undefined
    let last: LiveState | undefined
    function clearLive(message: string) {
      window.clearTimeout(expiry)
      const canvas = overlay.current
      if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
      last = undefined
      setReading(undefined)
      setStatus(message)
    }
    function ended() {
      if (job.signal.aborted) return
      close()
      onClose('カメラの映像が途切れました。カメラを開き直してください。')
    }
    const onHidden = () => {
      if (document.hidden) {
        close()
        onClose('画面を離れたためカメラを停止しました。')
      }
    }
    document.addEventListener('visibilitychange', onHidden)
    async function open() {
      clearLive('カメラを準備中')
      setReady(false)
      try {
        stream = await cameraStream(front)
        if (job.signal.aborted) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        for (const track of stream.getVideoTracks())
          track.addEventListener('ended', ended, { signal: job.signal })
        video.srcObject = stream
        await video.play()
        if (job.signal.aborted) return
        setSize([video.videoWidth, video.videoHeight])
        setReady(true)
        setStatus('骨格を確認中')
      } catch (e) {
        if (!job.signal.aborted) onClose((e as Error).message)
        return
      }
      let width = video.videoWidth,
        height = video.videoHeight
      let detector = createDetector(true, width, height, job.signal)
      let lastVideoTime = -1
      try {
        while (!job.signal.aborted && overlay.current) {
          if (
            video.readyState < 2 ||
            !video.videoWidth ||
            !video.videoHeight ||
            (live && video.currentTime === lastVideoTime)
          ) {
            await new Promise((resolve) => setTimeout(resolve, 50))
            continue
          }
          if (width !== video.videoWidth || height !== video.videoHeight) {
            clearLive('骨格を確認中')
            width = video.videoWidth
            height = video.videoHeight
            setSize([width, height])
            detector.close()
            detector = createDetector(true, width, height, job.signal)
          }
          lastVideoTime = video.currentTime
          const t = performance.now()
          const poses = await detector.detect(video, t)
          if (job.signal.aborted || !overlay.current) break
          if (live) {
            const age = performance.now() - t
            if (age >= staleMs || width !== video.videoWidth || height !== video.videoHeight) {
              clearLive('映像の更新を待っています')
            } else {
              const next = measureLive(poses, t / 1000, width, height, { mode, hand, direction }, last)
              if (typeof next === 'string') clearLive(next)
              else {
                last = next
                const field = fields.find((item) => item.key === activeMetric.current) ?? fields[0]
                const value = next.readings.at(-1)?.metrics[field.key]
                draw(overlay.current, {
                  width,
                  height,
                  mirror: front,
                  hand,
                  frame: next.frame,
                  preview: true,
                  captured: detector.captured,
                  joint: value != null ? field.joint : undefined,
                  cue: value != null ? field.name + ' ' + value + field.unit : undefined,
                })
                setReading(next)
                setStatus('1人を検出')
                window.clearTimeout(expiry)
                expiry = window.setTimeout(() => clearLive('映像の更新を待っています'), staleMs - age)
              }
            }
            // One in-flight inference. Slow devices always sample the latest available frame.
            await new Promise((resolve) => setTimeout(resolve, Math.max(8, 1000 / 12 - age)))
            continue
          }
          const problem = checkPose(poses)
          setStatus(problem ?? '1人を検出')
          draw(overlay.current, {
            frame: problem ? undefined : { p: poses[0], t },
            width: video.videoWidth,
            height: video.videoHeight,
            hand,
            mirror: front,
            preview: true,
          })
          await new Promise((resolve) => setTimeout(resolve, 130))
        }
      } catch {
        if (!job.signal.aborted)
          clearLive('骨格を検出できません。通信環境を確認してカメラを開き直してください。')
      } finally {
        detector.close()
      }
    }
    void open()
    return () => {
      dead.current = true
      window.clearTimeout(expiry)
      document.removeEventListener('visibilitychange', onHidden)
      stream?.getTracks().forEach((t) => t.stop())
      close()
    }
  }, [close, front, hand, mode, direction, live, onClose])
  function start() {
    const stream = ref.current?.srcObject as MediaStream
    if (!stream || !mime) return
    // A supported codec can still fail for the actual camera resolution.
    for (const format of formats)
      try {
        const recorder = new MediaRecorder(stream, { mimeType: format })
        const parts: Blob[] = []
        current.current = recorder
        let started = 0
        recorder.ondataavailable = (e) => {
          if (e.data.size) parts.push(e.data)
        }
        recorder.onstop = () => {
          window.clearInterval(timer.current)
          if (dead.current) return
          if (!parts.length) {
            onClose('録画を保存できませんでした。端末の標準カメラで撮影した動画を選んでください。')
            return
          }
          onSource(
            {
              kind: 'video',
              blob: new Blob(parts, { type: recorder.mimeType || format }),
              duration: (performance.now() - started) / 1000,
            },
            front,
          )
        }
        recorder.onerror = () => {
          close()
          onClose('録画に失敗しました。端末の標準カメラから動画を撮影してください。')
        }
        recorder.start()
        started = performance.now()
        setSecs(0)
        timer.current = window.setInterval(() => {
          const elapsed = (performance.now() - started) / 1000
          setSecs(Math.floor(elapsed))
          if (elapsed >= maxClip) stop()
        }, 200)
        return
      } catch {
        current.current = undefined
      }
    onClose('この端末は録画形式に対応していません。端末で撮影した動画を選んでください。')
  }
  function stop() {
    window.clearInterval(timer.current)
    if (current.current?.state === 'recording') current.current.stop()
  }
  function countdown() {
    if (counter !== undefined) {
      window.clearInterval(timer.current)
      setCounter(undefined)
      return
    }
    let left = delay
    setCounter(left)
    timer.current = window.setInterval(() => {
      if (--left > 0) {
        setCounter(left)
        return
      }
      window.clearInterval(timer.current)
      setCounter(undefined)
      start()
    }, 1000)
  }
  function snapshot() {
    const video = ref.current!
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    canvas.getContext('2d')?.drawImage(video, 0, 0)
    canvas.toBlob(
      (blob) => {
        canvas.width = canvas.height = 0
        if (dead.current) return
        if (blob) onSource({ blob, kind: 'image' }, front)
        else onClose('静止画の撮影に失敗しました。')
      },
      'image/jpeg',
      0.94,
    )
  }
  return (
    <div className={'card stack ps-camera' + (live ? ' ps-camera-live' : '')}>
      <div className="ps-between">
        {live ? (
          <div className="ps-live-head">
            <h1>
              <Radio size={19} />
              ライブ分析
            </h1>
            <span>
              {modes[mode]} ・ {labelOf(hand)}利き ・ {direction === 'front' ? '正面' : '真横'}
            </span>
          </div>
        ) : (
          <h2>カメラ撮影</h2>
        )}
        <button type="button" className="ps-icon" aria-label="カメラを閉じる" onClick={() => onClose()}>
          <X />
        </button>
      </div>
      <div className={live ? 'ps-live-view' : undefined}>
        <div
          className="ps-stage"
          style={{
            aspectRatio: size[0] / size[1],
            maxWidth: live
              ? 'calc(clamp(210px, 100svh - 500px, 44svh) * ' + size[0] / size[1] + ')'
              : (size[0] / size[1]) * 50 + 'svh',
          }}
        >
          <video
            ref={ref}
            muted
            playsInline
            autoPlay
            style={{ transform: front ? 'scaleX(-1)' : undefined }}
          />
          <canvas ref={overlay} />
          {counter != null && <b className="ps-count">{counter}</b>}
          {secs != null && <span className="ps-rec">● REC　{secs} 秒</span>}
        </div>
        <div className={live ? 'ps-live-info' : undefined}>
          <p className="ps-small" role="status" data-tracking={!!reading}>
            {status}
          </p>
          {live && (
            <LivePanel
              opt={opt}
              current={reading}
              selected={selected}
              select={(key) => {
                activeMetric.current = key
                setSelected(key)
              }}
            />
          )}
        </div>
      </div>
      <div className="ps-camera-controls">
        <button
          className="ps-icon"
          aria-label="前面・背面カメラ切替"
          disabled={!ready || busy}
          onClick={() => {
            setReading(undefined)
            setReady(false)
            setFront(!front)
          }}
        >
          <RefreshCcw />
        </button>
        {secs != null ? (
          <button className="btn primary" onClick={stop}>
            <Square size={17} fill="currentColor" /> 録画停止
          </button>
        ) : (
          <button className="btn primary" disabled={!ready || !mime} onClick={countdown}>
            <Circle size={17} fill="currentColor" />
            {counter ? '中止する' : '録画開始'}
          </button>
        )}
        <button
          className="ps-icon"
          aria-label="静止画を撮影"
          disabled={!ready || busy}
          onClick={snapshot}
        >
          <Camera />
        </button>
      </div>
      {live && (
        <div className="ps-live-help">
          <p>ライブの数値は画面上の推定値です。ライブ分析だけでは映像や履歴は保存されません。</p>
          {direction === 'front' && <p>正面の膝は投影角です。体幹は鉛直からの傾きです。</p>}
          {mode === 'dribble' && <p>手首高は腰からの高低差を体幹長に対する割合で示します。</p>}
          {mode === 'defense' && direction === 'front' && <p>足幅は肩幅に対する倍率です。</p>}
          {mime && <p>録画後に「分析を開始」で、動作全体の分析や前回との比較ができます。</p>}
        </div>
      )}
      {mime ? (
        <>
          <div className="row">
            <label htmlFor="ps-delay">録画開始まで</label>
            <select
              id="ps-delay"
              value={delay}
              onChange={(e) => setDelay(Number(e.target.value))}
              disabled={busy}
            >
              {[3, 5, 10].map((t) => (
                <option key={t} value={t}>
                  {t} 秒
                </option>
              ))}
            </select>
          </div>
          <small className="muted">
            最長 {maxClip} 秒 ・ 音声なし ・ {mime.split(';')[0]}
          </small>
        </>
      ) : (
        <p className="ps-small">
          この端末ではブラウザから録画できません。動画は標準のカメラで撮影し、ファイルから選んでください。
        </p>
      )}
    </div>
  )
}
