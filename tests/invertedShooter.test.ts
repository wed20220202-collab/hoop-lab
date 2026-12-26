import { afterEach, describe, expect, it, vi } from 'vitest'
import { errorText, hidden, type Point } from '../src/features/pose/math'
import { invertedShooter } from '../src/features/pose/sampling'
import { scan } from '../src/features/pose/media'
import { createEngine } from '../src/features/pose/engine'

vi.mock('../src/features/pose/engine', () => ({ createEngine: vi.fn() }))

function pose(flipped = true) {
  const p = Array<Point>(33).fill(hidden)
  for (const s of [0, 1]) {
    for (const [j, y] of [
      [11, 0.75],
      [23, 0.62],
      [25, 0.45],
      [27, 0.3],
    ]) {
      p[j + s] = { x: 0.4 + s * 0.1, y: flipped ? y : 1 - y, visibility: 0.95 }
    }
  }
  return p
}

describe('真横のシュート動画の上下逆の単独骨格', () => {
  it('腰の左右に高低差があっても肩と腰を同じ側で照合する', () => {
    const p = pose()
    p[11].y = 0.61
    p[23].y = 0.57
    expect(invertedShooter(p)).toBe(true)
    expect(invertedShooter(pose(false))).toBe(false)
  })

  it.each([0, 1])('片側の脚だけでも膝と足首がそろえば除外する（%i）', (s) => {
    const p = pose()
    p[27 + s] = hidden
    expect(invertedShooter(p)).toBe(true)
    p[26 - s] = hidden
    expect(invertedShooter(p)).toBe(false)
  })

  it('膝と足首が逆順でないときや反対側の足が腰より低いときは除外しない', () => {
    const p = pose()
    p[27].y = 0.7
    expect(invertedShooter(p)).toBe(false)
    p[27].y = 0.47
    p[28].y = 0.47
    expect(invertedShooter(p)).toBe(false)
    p[25].y = p[27].y
    expect(invertedShooter(p)).toBe(false)
  })

  it('片側だけの逆転や見えない肩や腰から向きを決めない', () => {
    for (const j of [11, 12, 23, 24]) {
      const p = pose()
      p[j] = hidden
      expect(invertedShooter(p)).toBe(false)
    }
    for (const s of [0, 1]) {
      const p = pose()
      p[11 + s].y = p[23 + s].y
      expect(invertedShooter(p)).toBe(false)
      p[11 + s].y -= 0.01
      expect(invertedShooter(p)).toBe(false)
    }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

function run(alternate: Point[][]) {
  class Video extends EventTarget {
    videoWidth = 960
    videoHeight = 540
    currentTime = 0
    seeking = false
    readyState = 2
    pause() {}
  }
  vi.stubGlobal('HTMLVideoElement', Video)
  vi.stubGlobal('Worker', undefined)
  vi.stubGlobal('document', {
    baseURI: 'https://test.invalid/',
    createElement: () => ({ getContext: () => ({ drawImage: vi.fn(), setTransform: vi.fn() }) }),
  })
  const detect = vi.fn().mockReturnValueOnce([pose()]).mockReturnValueOnce(alternate)
  vi.mocked(createEngine).mockResolvedValue({ detect, close: vi.fn() })
  const tick = vi.fn()
  const input = new Video() as unknown as HTMLVideoElement
  const result = scan(
    input,
    { mode: 'free', direction: 'side', hand: 'right' },
    0,
    0.08,
    new AbortController().signal,
    tick,
  )
  return { result, tick, detect }
}

describe('解析前の骨格確認', () => {
  it('反転画像に複数人いるときはコマを捨てて続行しない', async () => {
    const { result, tick } = run([pose(false), pose(false)])
    await expect(result).rejects.toThrow(errorText.multiple)
    expect(tick).not.toHaveBeenCalled()
  })

  it('反転画像に検出がなくても逆転した骨格を進捗や分析に渡さない', async () => {
    const { result, tick, detect } = run([])
    await expect(result).rejects.toThrow(errorText.hidden)
    expect(detect).toHaveBeenCalledTimes(2)
    expect(tick).toHaveBeenCalledWith(0.8, undefined)
  })
})
