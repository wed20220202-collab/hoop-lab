import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEngine } from '../src/features/pose/engine'
import { createDetector, engineError } from '../src/features/pose/media'

vi.mock('../src/features/pose/engine', () => ({ createEngine: vi.fn() }))
const startup = vi.mocked(createEngine)
const model = () => ({ detect: vi.fn(() => []), close: vi.fn() })
const input = {} as HTMLVideoElement

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => (resolve = done))
  return { promise, resolve }
}

function workerFixture() {
  const posted = deferred<void>()
  const worker = {
    postMessage: vi.fn(() => posted.resolve()),
    terminate: vi.fn(),
    onmessage: undefined as ((event: { data: unknown }) => void) | undefined,
  }
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        return worker
      }
    },
  )
  vi.stubGlobal('OffscreenCanvas', class {})
  vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ close: vi.fn() }))
  return { worker, posted: posted.promise }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('document', {
    baseURI: 'https://test.invalid/',
    createElement: () => ({ getContext: () => ({ drawImage: vi.fn(), setTransform: vi.fn() }) }),
  })
  vi.stubGlobal('Worker', undefined)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  startup.mockReset()
})

describe('検出器の起動と中止', () => {
  it.each(['abort', 'close', 'timeout'])(
    '%s で起動待ちを終え、遅れて届くモデルを一度だけ閉じる',
    async (action) => {
      const started = deferred<void>()
      const ready = deferred<ReturnType<typeof model>>()
      startup.mockImplementationOnce(() => {
        started.resolve()
        return ready.promise
      })
      const controller = new AbortController()
      const detector = createDetector(false, 640, 480, controller.signal, true)
      const pending = detector.detect(input, 0)
      await started.promise
      expect(startup).toHaveBeenCalledWith(expect.any(String), false, false, true)
      if (action === 'timeout') {
        const failed = expect(pending).rejects.toThrow(engineError)
        await vi.advanceTimersByTimeAsync(90000)
        await failed
      } else {
        if (action === 'abort') controller.abort()
        else detector.close()
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      }
      expect(vi.getTimerCount()).toBe(0)
      const late = model()
      ready.resolve(late)
      await vi.advanceTimersByTimeAsync(0)
      expect(late.detect).not.toHaveBeenCalled()
      expect(late.close).toHaveBeenCalledTimes(1)
      detector.close()
      expect(late.close).toHaveBeenCalledTimes(1)
    },
  )

  it('ワーカーが検出なしと返しても成功として扱い、タイマーを解除する', async () => {
    const { worker, posted } = workerFixture()
    const detector = createDetector(false, 640, 480, new AbortController().signal)
    const pending = detector.detect(input, 0)
    await posted
    worker.onmessage!({ data: { poses: [] } })
    await expect(pending).resolves.toEqual([])
    expect(vi.getTimerCount()).toBe(0)
    expect(startup).not.toHaveBeenCalled()
    expect(worker.terminate).not.toHaveBeenCalled()
    detector.close()
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })

  it('ワーカーの応答待ちを中止してもメインスレッドで再起動しない', async () => {
    const { worker, posted } = workerFixture()
    const controller = new AbortController()
    const detector = createDetector(false, 640, 480, controller.signal)
    const pending = detector.detect(input, 0)
    await posted
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    detector.close()
    expect(startup).not.toHaveBeenCalled()
    expect(worker.terminate).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('初回の読み込みに余裕を持たせ、起動後の停止は25秒で検知する', async () => {
    const { worker, posted } = workerFixture()
    const fallback = model()
    startup.mockResolvedValue(fallback)
    const detector = createDetector(false, 640, 480, new AbortController().signal)
    const first = detector.detect(input, 0)
    await posted
    await vi.advanceTimersByTimeAsync(45000)
    expect(startup).not.toHaveBeenCalled()
    worker.onmessage!({ data: { poses: [] } })
    await expect(first).resolves.toEqual([])
    const second = detector.detect(input, 100)
    await vi.advanceTimersByTimeAsync(25000)
    await expect(second).resolves.toEqual([])
    expect(startup).toHaveBeenCalledTimes(1)
    detector.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('中止後に届いたビットマップを転送せず破棄する', async () => {
    const { worker } = workerFixture()
    const ready = deferred<{ close: () => void }>()
    vi.stubGlobal('createImageBitmap', () => ready.promise)
    const controller = new AbortController()
    const detector = createDetector(false, 640, 480, controller.signal)
    const pending = detector.detect(input, 0)
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    const bitmap = { close: vi.fn() }
    ready.resolve(bitmap)
    await vi.advanceTimersByTimeAsync(0)
    expect(bitmap.close).toHaveBeenCalledTimes(1)
    expect(worker.postMessage).not.toHaveBeenCalled()
    expect(startup).not.toHaveBeenCalled()
  })

  it.each(['error', 'timeout'])('ワーカーの %s 後は同じモデルで再試行して使い回す', async (reason) => {
    const { worker, posted } = workerFixture()
    const fallback = model()
    startup.mockResolvedValueOnce(fallback)
    const controller = new AbortController()
    const detector = createDetector(false, 640, 480, controller.signal, true)
    const pending = detector.detect(input, 0)
    await posted
    if (reason === 'timeout') await vi.advanceTimersByTimeAsync(90000)
    else worker.onmessage!({ data: { error: true } })
    await expect(pending).resolves.toEqual([])
    await expect(detector.detect(input, 100)).resolves.toEqual([])
    expect(startup).toHaveBeenCalledWith(expect.any(String), false, false, true)
    expect(startup).toHaveBeenCalledTimes(1)
    expect(fallback.detect).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
    controller.abort()
    detector.close()
    expect(fallback.close).toHaveBeenCalledTimes(1)
    expect(worker.terminate).toHaveBeenCalledTimes(1)
  })
})
