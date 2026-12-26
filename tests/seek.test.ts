import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { badVideo, seek } from '../src/features/pose/media'

function fixture() {
  const target = Object.assign(new EventTarget(), { currentTime: 0, readyState: 2, seeking: false })
  const video = target as unknown as HTMLVideoElement
  const ctrl = new AbortController()
  return { video, ctrl, emit: (type: string) => target.dispatchEvent(new Event(type)) }
}

function withVideoFrames() {
  const item = fixture()
  let present: VideoFrameRequestCallback
  item.video.requestVideoFrameCallback = vi.fn((callback: VideoFrameRequestCallback) => {
    present = callback
    return 41
  })
  item.video.cancelVideoFrameCallback = vi.fn()
  return { ...item, notify: () => present(0, {} as VideoFrameCallbackMetadata) }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('測定中の動画の読み出し', () => {
  it('画面が再描画されても動画の新しいコマが届くまでは読み出さない', async () => {
    const { video, ctrl, emit, notify } = withVideoFrames()
    const draw = vi.fn()
    const pending = seek(video, 1.5, ctrl.signal).then(draw)
    emit('seeked')
    await vi.advanceTimersByTimeAsync(100)
    expect(draw).not.toHaveBeenCalled()
    notify()
    await vi.advanceTimersByTimeAsync(16)
    expect(draw).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(16)
    await pending
    expect(video.currentTime).toBe(1.5)
    expect(draw).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('動画の描画通知が移動完了より先に届いても両方を待つ', async () => {
    const { video, ctrl, emit, notify } = withVideoFrames()
    const draw = vi.fn()
    const pending = seek(video, 0.8334, ctrl.signal).then(draw)
    notify()
    await vi.advanceTimersByTimeAsync(100)
    expect(draw).not.toHaveBeenCalled()
    emit('seeked')
    await vi.advanceTimersByTimeAsync(32)
    await pending
    expect(draw).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('停止中の動画で描画通知が来ない場合は待機を解除する', async () => {
    const { video, ctrl, emit, notify } = withVideoFrames()
    const draw = vi.fn()
    const pending = seek(video, 1.5, ctrl.signal).then(draw)
    emit('seeked')
    await vi.advanceTimersByTimeAsync(190)
    await pending
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(41)
    notify()
    expect(draw).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('描画通知の待機中に中止すると古い動画の通知が次の処理に残らない', async () => {
    const { video, ctrl, emit, notify } = withVideoFrames()
    const pending = expect(seek(video, 1.5, ctrl.signal)).rejects.toMatchObject({ name: 'AbortError' })
    emit('seeked')
    ctrl.abort()
    await pending
    notify()
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(41)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('動画の描画通知の登録に失敗しても通常の再描画を待つ', async () => {
    const { video, ctrl, emit } = withVideoFrames()
    video.requestVideoFrameCallback = () => {
      throw new Error('unsupported')
    }
    const done = seek(video, 1.5, ctrl.signal)
    emit('seeked')
    await vi.advanceTimersByTimeAsync(32)
    await done
    expect(vi.getTimerCount()).toBe(0)
  })
  it('seeked 直後に残っている画素を読み出さず、同じ時刻の映像の更新を待つ', async () => {
    const { video, ctrl, emit } = fixture()
    const draw = vi.fn()
    const pending = seek(video, 1.5, ctrl.signal).then(draw)
    expect(video.currentTime).toBe(1.5)
    emit('seeked')
    await vi.advanceTimersByTimeAsync(16)
    expect(draw).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(16)
    await pending
    expect(draw).toHaveBeenCalledOnce()
    expect(video.currentTime).toBe(1.5)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('近接した時刻でも別のコマになり得るので選択した開始時刻を省略しない', async () => {
    const { video, ctrl, emit } = fixture()
    video.currentTime = 0.3333
    const pending = seek(video, 0.3334, ctrl.signal)
    expect(video.currentTime).toBe(0.3334)
    emit('seeked')
    await vi.runAllTimersAsync()
    await pending
  })

  it('すでに読み込み済みで同じ時刻なら再移動しない', async () => {
    const { video, ctrl } = fixture()
    await seek(video, 0, ctrl.signal)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([0, 1.5])(
    '分析開始時に %s 秒で停止していれば再移動せず、動画の更新と再描画を待つ',
    async (t) => {
      const { video, ctrl, notify } = withVideoFrames()
      const move = vi.fn()
      Object.defineProperty(video, 'currentTime', { get: () => t, set: move })
      const draw = vi.fn()
      const pending = seek(video, t, ctrl.signal, true).then(draw)
      await vi.advanceTimersByTimeAsync(100)
      expect(draw).not.toHaveBeenCalled()
      notify()
      await vi.advanceTimersByTimeAsync(16)
      expect(draw).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(16)
      expect(draw).toHaveBeenCalledOnce()
      await pending
      expect(move).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('分析開始時に移動が必要なら、移動完了後の描画待ちを重ねない', async () => {
    const { video, ctrl, emit, notify } = withVideoFrames()
    const draw = vi.fn()
    const pending = seek(video, 1.5, ctrl.signal, true).then(draw)
    expect(video.currentTime).toBe(1.5)
    emit('seeked')
    await vi.advanceTimersByTimeAsync(32)
    expect(draw).not.toHaveBeenCalled()
    notify()
    await vi.advanceTimersByTimeAsync(32)
    expect(draw).toHaveBeenCalledOnce()
    await pending
    expect(vi.getTimerCount()).toBe(0)
  })

  it('先頭コマの更新通知がないときは150msで通知待ちを切り上げて再描画を待つ', async () => {
    const { video, ctrl, notify } = withVideoFrames()
    const draw = vi.fn()
    const pending = seek(video, 0, ctrl.signal, true).then(draw)
    await vi.advanceTimersByTimeAsync(149)
    expect(video.cancelVideoFrameCallback).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(41)
    await vi.advanceTimersByTimeAsync(16)
    expect(draw).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(16)
    expect(draw).toHaveBeenCalledOnce()
    await pending
    notify()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('動画の更新通知に非対応なら先頭コマの再描画をすぐに待ち始める', async () => {
    const { video, ctrl } = fixture()
    const draw = vi.fn()
    const pending = seek(video, 0, ctrl.signal, true).then(draw)
    await vi.advanceTimersByTimeAsync(16)
    expect(draw).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(16)
    expect(draw).toHaveBeenCalledOnce()
    await pending
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([false, true])(
    '先頭コマの再描画が止まっても120msで待機を解除する（動画通知対応 %s）',
    async (supportsFrames) => {
      vi.stubGlobal('requestAnimationFrame', () => 21)
      const { video, ctrl } = supportsFrames ? withVideoFrames() : fixture()
      const draw = vi.fn()
      const pending = seek(video, 0, ctrl.signal, true).then(draw)
      if (supportsFrames) await vi.advanceTimersByTimeAsync(150)
      await vi.advanceTimersByTimeAsync(119)
      expect(draw).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(draw).toHaveBeenCalledOnce()
      await pending
      expect(vi.getTimerCount()).toBe(0)
    },
  )

  it('先頭コマの更新通知待ち中に中止できる', async () => {
    const { video, ctrl, notify } = withVideoFrames()
    const pending = seek(video, 0, ctrl.signal, true)
    await vi.advanceTimersByTimeAsync(16)
    ctrl.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(video.cancelVideoFrameCallback).toHaveBeenCalledWith(41)
    notify()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('先頭コマの描画待ち中に発生した動画エラーを伝える', async () => {
    const { video, ctrl, emit } = fixture()
    const pending = seek(video, 0, ctrl.signal, true)
    emit('error')
    await expect(pending).rejects.toThrow(badVideo)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([0, 16])('移動完了後の描画待ちを %i ms で中止できる', async (ms) => {
    const { video, ctrl, emit } = fixture()
    const done = seek(video, 1, ctrl.signal).then(
      () => 'resolved',
      (e: DOMException) => e.name,
    )
    emit('seeked')
    await vi.advanceTimersByTimeAsync(ms)
    ctrl.abort()
    expect(await done).toBe('AbortError')
    expect(vi.getTimerCount()).toBe(0)
    emit('seeked')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('端末で描画通知が停止した場合にも読み出しを再開する', async () => {
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 21),
    )
    const { video, ctrl, emit } = fixture()
    const done = seek(video, 0.45, ctrl.signal)
    emit('seeked')
    await vi.advanceTimersByTimeAsync(150)
    await done
    expect(vi.getTimerCount()).toBe(0)
  })

  it('描画中の動画エラーは無視しない', async () => {
    const { video, ctrl, emit } = fixture()
    const pending = seek(video, 1, ctrl.signal)
    emit('seeked')
    emit('error')
    await expect(pending).rejects.toThrow(badVideo)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('移動の完了通知がない場合は従来どおり失敗する', async () => {
    const { video, ctrl } = fixture()
    const pending = expect(seek(video, 1, ctrl.signal)).rejects.toThrow(badVideo)
    await vi.advanceTimersByTimeAsync(7001)
    await pending
    expect(vi.getTimerCount()).toBe(0)
  })
})
