import {
  analyze,
  checkPose,
  checkTrack,
  corroboratedArm,
  reviewIsolatedGap,
  errorText,
  measureFrames,
  reviewRelease,
  shoot,
  side,
  visible,
  type Options,
  type Point,
  type PoseFrame,
} from './math'
import {
  reflectedKnee,
  invertedArtifact,
  invertedShooter,
  reflectedWristHeight,
  sampleTimes,
  verifyTorso,
} from './sampling'
import {
  armViews,
  recoveryWindows,
  refineArm,
  reliableTiming,
  restoreArm,
  restoreWindow,
  type ArmView,
  type ArmWindow,
} from './arm'
import { reobservedWrist, wristGaps } from './wrist'
import type { createEngine } from './engine'

export const badVideo =
  '動画を開けません。端末で再生できる MP4（H.264）や WebM に変換するか、別のファイルを選んでください。'
export const badImage = '画像を開けません。JPEG / PNG 形式で保存し直してください。'
export const engineError =
  '骨格検出を開始できません。通信環境のよい場所で再読み込みし、最新版の Safari または Chrome で WebGL を有効にしてください。'
export const maxClip = 30
export type Source = { blob: Blob; kind: 'image' | 'video'; duration?: number }
export function inputFile(file: File): Source {
  const image =
    /^image\/(jpeg|jpg|png|webp|avif|hei[cf]|bmp)$/i.test(file.type) ||
    /\.(jpe?g|webp|png|hei[cf]|avif|bmp)$/i.test(file.name)
  const video = file.type.startsWith('video/') || /\.(m(p4|ov|4v)|webm)$/i.test(file.name)
  if (!image && !video) throw new Error('画像または動画ファイルを選んでください。')
  if (!file.size) throw new Error(image ? badImage : badVideo)
  return { kind: image ? 'image' : 'video', blob: file }
}
export function recordTypes() {
  if (typeof MediaRecorder === 'undefined') return []
  const candidates = [
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/quicktime',
  ]
  return candidates.filter((type) => MediaRecorder.isTypeSupported?.(type))
}
export const recordType = () => recordTypes()[0]
export async function cameraStream(front: boolean) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error(
      'カメラを利用できません。HTTPS または localhost で開くか、端末の画像・動画を選んでください。',
    )
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: front ? 'user' : 'environment' },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    })
  } catch (e) {
    const name = (e as DOMException).name
    if (name === 'NotAllowedError' || name === 'SecurityError')
      throw new Error(
        'カメラの使用が許可されていません。ブラウザのサイト設定から許可するか、端末の画像・動画を選んでください。',
      )
    if (name === 'NotFoundError' || name === 'OverconstrainedError')
      throw new Error('利用できるカメラが見つかりません。端末の画像・動画を選んでください。')
    throw new Error(
      'カメラを起動できません。ほかのアプリで使用中の場合は閉じてからもう一度お試しください。',
    )
  }
}
function abort() {
  return new DOMException('中止しました', 'AbortError')
}

export function createDetector(
  video: boolean,
  width: number,
  height: number,
  signal: AbortSignal,
  full = false,
) {
  const base = new URL(import.meta.env.BASE_URL, document.baseURI).href
  const canvas = document.createElement('canvas')
  const scale = Math.min(1, 1024 / Math.max(width, height))
  const renderWidth = (canvas.width = Math.round(width * scale))
  const renderHeight = (canvas.height = Math.round(height * scale))
  const ctx = canvas.getContext('2d', { alpha: false })
  let worker: Worker | undefined, engine: Awaited<ReturnType<typeof createEngine>> | undefined
  let closed = false
  let workerReady = false
  let cancelPending: (() => void) | undefined
  if (
    !signal.aborted &&
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    typeof createImageBitmap === 'function'
  ) {
    try {
      worker = new Worker(new URL('./pose.worker.ts', import.meta.url), { type: 'module' })
    } catch {
      /* fallback */
    }
  }
  function close() {
    if (closed) return
    closed = true
    cancelPending?.()
    worker?.terminate()
    worker = undefined
    engine?.close()
    engine = undefined
    canvas.width = canvas.height = 0
    signal.removeEventListener('abort', close)
  }
  if (signal.aborted) close()
  else signal.addEventListener('abort', close, { once: true })

  // Only one frame is in flight. Neither bitmap creation nor MediaPipe
  // startup accepts an AbortSignal, so dispose resources that arrive late.
  // Loading the model and WASM on a cold connection can take much longer
  // than inference. Cancellation is immediate even while these files load.
  async function bounded<T>(start: (active: () => boolean) => Promise<T>, timeoutMs: number) {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const interrupted = new Promise<never>((_, reject) => {
      cancelPending = () => reject(abort())
      timer = setTimeout(() => reject(new Error(engineError)), timeoutMs)
    })
    try {
      return await Promise.race([interrupted, start(() => active && !closed)])
    } finally {
      active = false
      clearTimeout(timer)
      cancelPending = undefined
    }
  }
  async function loadEngine(active: () => boolean) {
    const { createEngine } = await import('./engine')
    if (!active()) throw abort()
    const model = await createEngine(base, video, false, full)
    if (!active()) {
      model.close()
      throw abort()
    }
    engine = model
    return model
  }
  async function offThread(w: Worker, time: number, active: () => boolean) {
    const image = await createImageBitmap(canvas)
    if (!active()) {
      image.close()
      throw abort()
    }
    return new Promise<Point[][]>((resolve, reject) => {
      const fail = () => reject(new Error(engineError))
      w.onerror = (e) => {
        e.preventDefault()
        fail()
      }
      w.onmessage = ({ data }) => (data.poses ? resolve(data.poses) : fail())
      try {
        w.postMessage({ image, time, base, video, full }, [image])
      } catch {
        image.close()
        fail()
      }
    })
  }
  async function detect(
    input: HTMLImageElement | HTMLVideoElement,
    time: number,
    mirror = false,
    radians = 0,
    crop?: ArmWindow,
  ): Promise<Point[][]> {
    if (closed) throw abort()
    if (!ctx) throw new Error(engineError)
    const w = crop ? 768 : renderWidth
    const h = crop ? 768 : renderHeight
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    ctx.setTransform(mirror ? -1 : 1, 0, 0, 1, mirror ? canvas.width : 0, 0)
    if (crop) {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, w, h)
      ctx.drawImage(input, crop.x, crop.y, crop.size, crop.size, 0, 0, w, h)
    } else if (radians) {
      ctx.fillStyle = '#000'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.translate(canvas.width / 2, canvas.height / 2)
      ctx.rotate(radians)
      ctx.drawImage(input, -canvas.width / 2, -canvas.height / 2, canvas.width, canvas.height)
    } else {
      ctx.drawImage(input, 0, 0, canvas.width, canvas.height)
    }
    if (worker) {
      const current = worker
      try {
        const poses = await bounded(
          (active) => offThread(current, time, active),
          workerReady ? 25000 : 90000,
        )
        workerReady = true
        return poses
      } catch {
        if (closed) throw abort()
        worker?.terminate()
        worker = undefined
      }
    }
    try {
      const model = engine ?? (await bounded(loadEngine, 90000))
      if (closed) throw abort()
      return model.detect(canvas, time)
    } catch {
      throw closed ? abort() : new Error(engineError)
    }
  }
  // Valid until the next detect() or close(). The camera paints this frame
  // together with its landmarks instead of overlaying them on a later image.
  return { detect, close, width: canvas.width, height: canvas.height, captured: canvas }
}
export function seek(
  video: HTMLVideoElement,
  t: number,
  signal: AbortSignal,
  settleCurrent = false,
) {
  if (signal.aborted) return Promise.reject(abort())
  // Even a sub-millisecond change can cross the next source frame.
  const atTarget = !video.seeking && video.readyState >= 2 && video.currentTime === t
  if (atTarget && !settleCurrent) return Promise.resolve()
  return new Promise<void>((resolve, reject) => {
    let paint: number | undefined
    let frame: number | undefined
    let positioned = false
    let painting = false
    function cancelFrame() {
      if (frame !== undefined) video.cancelVideoFrameCallback(frame)
      frame = undefined
    }
    function cleanup() {
      clearTimeout(timer)
      positioned = false
      cancelFrame()
      if (paint !== undefined) cancelAnimationFrame(paint)
      video.removeEventListener('seeked', reached)
      video.removeEventListener('error', fail)
      signal.removeEventListener('abort', fail)
    }
    function finish() {
      cleanup()
      resolve()
    }
    function fail() {
      cleanup()
      reject(signal.aborted ? abort() : new Error(badVideo))
    }
    function waitForPaint() {
      if (painting) return
      painting = true
      cancelFrame()
      // At a frame boundary, drawImage can still read transient pixels in
      // the seeked task and in the next pre-paint callback. Let one paint
      // complete before either inference reads the paused video. Preserve
      // the requested timestamp, including the user's trim point.
      clearTimeout(timer)
      timer = setTimeout(finish, 120) // Animation callbacks can stop in a hidden tab.
      if (typeof requestAnimationFrame === 'function') {
        paint = requestAnimationFrame(() => {
          paint = requestAnimationFrame(finish)
        })
      }
    }
    function reached() {
      positioned = true
      clearTimeout(timer)
      // A repaint of the page can happen before the video compositor has
      // replaced its surface. Wait for both notifications, in either order.
      // Paused videos may not deliver a frame when seeking within one frame.
      if (frame === undefined) waitForPaint()
      else timer = setTimeout(waitForPaint, 150)
    }
    let timer = setTimeout(fail, 7000)
    signal.addEventListener('abort', fail, { once: true })
    if (!atTarget) video.addEventListener('seeked', reached, { once: true })
    video.addEventListener('error', fail, { once: true })
    if (
      typeof video.requestVideoFrameCallback === 'function' &&
      typeof video.cancelVideoFrameCallback === 'function'
    ) {
      try {
        frame = video.requestVideoFrameCallback(() => {
          frame = undefined
          if (positioned) waitForPaint()
        })
      } catch {
        // Some video implementations expose the API but reject the request.
      }
    }
    // The first draw can still be black after loadeddata or show the old
    // surface just after a trim. Wait for presentation without starting a
    // second seek, which could move a boundary frame.
    if (atTarget) {
      reached()
      return
    }
    try {
      video.currentTime = t
    } catch {
      fail()
    }
  })
}
export async function scan(
  input: HTMLImageElement | HTMLVideoElement,
  opt: Options,
  start: number,
  end: number,
  signal: AbortSignal,
  onProgress: (progress: number, frame?: PoseFrame) => void,
) {
  const video = input instanceof HTMLVideoElement
  const width = video ? input.videoWidth : input.naturalWidth
  const height = video ? input.videoHeight : input.naturalHeight
  if (!width || !height) throw new Error(video ? badVideo : badImage)
  if (video) {
    input.pause()
    if (!(end > start) || end - start > maxClip + 0.001)
      throw new Error('分析区間は ' + maxClip + ' 秒以内にしてください。')
  }
  // The two views must not share temporal tracking state. Use the same
  // independent image detector for both, with one model allocation per scan.
  const sideShot = video && shoot(opt.mode) && opt.direction === 'side'
  let detector = createDetector(video && !sideShot, width, height, signal)
  const frames: PoseFrame[] = []
  const verified = new Set<number>()
  const arms = new Set<number>()
  const weakWrists = new Map<number, Point[]>()
  const mirrorKnees = new Map<number, number>()
  const reflectedReach = new Map<number, number>()
  const times = video ? sampleTimes(start, end, sideShot) : [start]
  let total = 0,
    hidden = false
  try {
    for (const t of times) {
      if (video) await seek(input, t, signal, total === 0)
      if (signal.aborted) throw abort()
      const time = Math.round((t - start) * 1000)
      const detected = await detector.detect(input, time)
      total++
      const previous = frames.at(-1)
      const skip =
        sideShot &&
        previous &&
        t - previous.t <= 0.65 &&
        invertedArtifact(detected, previous.p, width, height, t - previous.t)
      const poses = skip ? [] : detected
      let problem = checkPose(poses)
      if (problem === errorText.multiple) throw new Error(problem)
      const alternate = sideShot && !problem ? await detector.detect(input, time, true) : undefined
      if (alternate && alternate.length > 1) throw new Error(errorText.multiple)
      // Check both views for extra people before discarding a single inverted pose.
      if (alternate && invertedShooter(poses[0])) problem = errorText.hidden
      if (problem === errorText.hidden) hidden = true
      const frame = problem ? undefined : { t, p: poses[0] }
      if (frame) {
        if (alternate) {
          const reach = reflectedWristHeight(alternate[0], opt.hand, width, height)
          if (reach != null) reflectedReach.set(t, reach)
          const torso = verifyTorso(frame.p, alternate[0], opt.hand, width, height)
          if (torso) {
            if (corroboratedArm(frame.p, torso, alternate[0], opt.hand, width, height)) arms.add(t)
            frame.p = torso
            verified.add(frame.t)
            if (!visible(torso[15 + side(opt.hand)])) weakWrists.set(t, alternate[0])
            const k = reflectedKnee(torso, alternate[0], opt.hand, width, height)
            if (k != null) mirrorKnees.set(t, k)
          }
        }
        const last = frames[frames.length - 1]
        if (last && !checkTrack(last, frame)) throw new Error(errorText.track)
        frames.push(frame)
      }
      onProgress((sideShot ? 0.8 : 1) * (total / times.length), frame)
      if (!video) break
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    if (!frames.length || (video && frames.length < total * 0.5))
      throw new Error(hidden ? errorText.hidden : errorText.empty)
    // A second observation can recover a position, but cannot independently
    // confirm peak angular velocity where the first pass missed the wrist.
    const timingFrames = weakWrists.size ? frames.slice() : frames
    if (video && weakWrists.size) {
      const image = { width, height }
      const gaps = wristGaps(frames, weakWrists, opt.hand, image)
      if (gaps.length) {
        // Keep only one model in memory. Restore an entire gap or none of it.
        detector.close()
        const full = createDetector(false, width, height, signal, true)
        try {
          for (const gap of gaps) {
            const updates: PoseFrame[] = []
            for (const { t, p } of gap) {
              await seek(input, t, signal)
              const time = Math.round((t - start) * 1000)
              const main = await full.detect(input, time)
              const mirror = await full.detect(input, time, true)
              const arm = reobservedWrist(p, weakWrists.get(t)!, main, mirror, opt.hand, image)
              if (!arm) break
              updates.push({ t, p: arm })
            }
            if (updates.length === gap.length) {
              for (const [i, f] of gap.entries()) frames[frames.indexOf(f)] = updates[i]
            }
          }
        } catch (error) {
          if (signal.aborted) throw abort()
          if (!(error instanceof Error) || ![engineError, badVideo].includes(error.message)) throw error
        } finally {
          full.close()
        }
        detector = createDetector(false, width, height, signal)
      }
    }
    const interrupted = new Set<number>()
    let result = analyze(
      { width, height, frames, start, end, kind: video ? 'video' : 'image', total },
      opt,
      mirrorKnees,
      reflectedReach,
      { verified, interrupted },
    )
    if (sideShot) {
      const torsoVerified = verified.has(result.detail.focus)
      result.detail.sideShot = { version: 3, torsoVerified, armVerified: false, timingChecked: true }
      if (torsoVerified) {
        try {
          const refined = await recheckArm(
            input,
            opt,
            result,
            frames,
            verified,
            mirrorKnees,
            reflectedReach,
            detector,
            signal,
            onProgress,
          )
          if (refined) result = refined
        } catch (error) {
          if (signal.aborted) throw abort()
          // A missing optional model or failed re-seek preserves the first pass.
          if (!(error instanceof Error) || ![engineError, badVideo].includes(error.message)) throw error
        }
      }
      if (result.metrics.timing != null && !reliableTiming(result.detail, timingFrames, opt.hand, interrupted))
        delete result.metrics.timing
      reviewRelease(result, opt, reflectedReach, timingFrames, mirrorKnees)
      result = reviewIsolatedGap(result, opt, frames, verified, arms, reflectedReach, mirrorKnees, timingFrames)
      onProgress(1)
    }
    return result
  } finally {
    detector.close()
  }
}

async function recheckArm(
  video: HTMLVideoElement,
  opt: Options,
  first: ReturnType<typeof analyze>,
  original: PoseFrame[],
  verified: Set<number>,
  mirrorKnees: ReadonlyMap<number, number>,
  reflectedReach: ReadonlyMap<number, number>,
  detector: ReturnType<typeof createDetector>,
  signal: AbortSignal,
  onProgress: (progress: number, frame?: PoseFrame) => void,
) {
  const { focus, frames, width, height, start, end, total, phases } = first.detail
  const index = frames.findIndex((f) => f.t === focus)
  const nearby = frames.filter(
    (f, i) => Math.abs(i - index) <= 2 && Math.abs(f.t - focus) <= 0.2 && verified.has(f.t),
  )
  const release = phases.find((p) => p.label === 'リリース推定')?.t
  const image = { width, height }
  const recovery = new Map(
    nearby.map(
      (f) =>
        [
          f.t,
          release != null && f.t > focus && f.t < release
            ? recoveryWindows(original, f, frames.indexOf(f), opt.hand, image)
            : undefined,
        ] as const,
    ),
  )
  async function collect(engine: typeof detector, pass: 0 | 1) {
    const all = new Map<number, (ArmView | undefined)[]>()
    for (const [i, frame] of nearby.entries()) {
      await seek(video, frame.t, signal)
      const views: (ArmView | undefined)[] = []
      const plan = recovery.get(frame.t)
      const time = Math.round((frame.t - start) * 1000)
      if (plan) {
        for (const box of plan.windows) {
          const poses = await engine.detect(video, time, false, 0, box)
          views.push(restoreWindow(poses, opt.hand, box, image))
        }
      } else {
        for (const radians of armViews) {
          const poses = await engine.detect(video, time, false, radians)
          views.push(restoreArm(poses, opt.hand, radians, engine))
        }
      }
      all.set(frame.t, views)
      onProgress(0.8 + 0.1 * (pass + (i + 1) / nearby.length), frame)
      await new Promise((resolve) => setTimeout(resolve, 0))
      if (signal.aborted) throw abort()
    }
    return all
  }

  // Keep only one model instance in memory at a time, including on mobile.
  const lite = await collect(detector, 0)
  detector.close()
  const fullDetector = createDetector(false, width, height, signal, true)
  try {
    const full = await collect(fullDetector, 1)
    const corrected = frames.map((f, i) => {
      const a = lite.get(f.t)
      const b = full.get(f.t)
      const p = a && b && refineArm(f.p, opt.hand, image, a, b, i - index, recovery.get(f.t))
      return p ? { t: f.t, p } : f
    })
    if (corrected[index] === frames[index]) return
    const refined = measureFrames(
      { width, height, frames: corrected, start, end, kind: 'video', total },
      opt,
      mirrorKnees,
      reflectedReach,
    )
    // Never switch to another movement or definition of the comparison frame.
    const next = refined.detail
    if (
      next.focus !== focus ||
      refined.metrics.attempts !== first.metrics.attempts ||
      next.phases.length !== phases.length ||
      phases.some((p, i) => p.label !== next.phases[i].label || p.t !== next.phases[i].t)
    )
      return
    next.sideShot = { version: 3, torsoVerified: true, armVerified: true, timingChecked: true }
    return refined
  } finally {
    fullDetector.close()
  }
}
