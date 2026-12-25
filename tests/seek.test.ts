import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { badVideo, seek } from '../src/features/pose/media'

function fixture() {
  const target = Object.assign(new EventTarget(), { currentTime: 0, readyState: 2, seeking: false })
  const video = target as unknown as HTMLVideoElement
  const ctrl = new AbortController()
  return { video, ctrl, emit: (type: string) => target.dispatchEvent(new Event(type)) }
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
