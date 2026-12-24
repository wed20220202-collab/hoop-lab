import { describe, expect, it, vi, afterEach } from 'vitest'
import {
  analyze,
  angle,
  checkPose,
  checkTrack,
  errorText,
  hidden,
  jointAngle,
  project,
  redact,
  shotMotion,
  smooth,
  type Point,
  type PoseFrame,
} from '../src/features/pose/math'
import { cameraStream, inputFile, recordType } from '../src/features/pose/media'
import { guidance } from '../src/features/pose/guidance'

// Mathematical fixtures only. No synthetic records are served to players.
const pt = (x: number, y: number, visibility = 1): Point => ({ x, y, visibility })
function pose() {
  const p = Array.from({ length: 33 }, () => hidden)
  for (const s of [0, 1]) {
    p[11 + s] = pt(0.4 + 0.2 * s, 0.2)
    p[13 + s] = pt(0.35 + 0.3 * s, 0.3)
    p[15 + s] = pt(0.3 + 0.4 * s, 0.2)
    p[23 + s] = pt(0.43 + 0.14 * s, 0.5)
    p[25 + s] = pt(0.36 + 0.28 * s, 0.65)
    p[27 + s] = pt(0.3 + 0.4 * s, 0.85)
  }
  return p
}
const options = { mode: 'shot', hand: 'right', direction: 'side' } as const
function input(frames: PoseFrame[]) {
  return {
    kind: frames.length > 1 ? ('video' as const) : ('image' as const),
    frames,
    width: 1000,
    height: 1000,
    start: 0,
    end: frames.at(-1)!.t,
    total: frames.length,
  }
}

describe('2D pose geometry', () => {
  it('returns 0°, 90°, 180° and filters undefined vectors', () => {
    expect(angle(pt(1, 0), pt(0, 0), pt(2, 0))).toBe(0)
    expect(angle(pt(1, 0), pt(0, 0), pt(0, 1))).toBe(90)
    expect(angle(pt(1, 0), pt(0, 0), pt(-3, 0))).toBe(180)
    expect(angle(pt(1, 0), pt(1, 0), pt(1, 2))).toBeNull()
    expect(angle(pt(NaN, 0), pt(1, 0), pt(1, 2))).toBeNull()
    expect(angle(pt(Infinity, 0), pt(1, 0), pt(1, 2))).toBeNull()
    expect(angle(pt(0.31, 0.71), pt(0, 0), pt(0.31, 0.71))).toBeCloseTo(0, 4)
  })
  it('projects into pixels before measuring and mirrors display only', () => {
    const p = pose()
    p[12] = pt(0.25, 0.25)
    p[14] = pt(0.5, 0.75)
    p[16] = pt(0.75, 0.25)
    expect(project(p[12], 200, 100, true)).toEqual({ x: 150, y: 25 })
    expect(jointAngle(p, 14, 200, 100)).toBeCloseTo(90)
    expect(jointAngle(p, 14, 100, 100)).not.toBeCloseTo(90)
    p[16].visibility = 0.3
    expect(jointAngle(p, 14, 200, 100)).toBeNull()
  })
  it('refuses absent, multiple, clipped and poorly visible bodies', () => {
    const p = pose()
    expect(checkPose([])).toBe(errorText.empty)
    expect(checkPose([p, p])).toBe(errorText.multiple)
    expect(checkPose([p])).toBeUndefined()
    p[27] = pt(0.2, -0.1)
    p[28] = pt(0.6, 0.8, 0.2)
    expect(checkPose([p])).toBe(errorText.hidden)
  })
  it('removes all face points without changing joint IDs', () => {
    const p = pose()
    p[0] = pt(0.45, 0.1)
    expect(redact(p)[0]).toEqual(hidden)
    expect(redact(p)[12]).toEqual(pt(0.6, 0.2))
    expect(redact(p)).toHaveLength(33)
  })
})

describe('time analysis', () => {
  it('suppresses a one-frame outlier, but never fills low confidence positions', () => {
    const frames = [0, 0.1, 0.2].map((t) => ({ p: pose(), t }))
    frames[1].p[13] = pt(0.62, 0.3)
    frames[1].p[14] = hidden
    const result = smooth(frames)
    expect(result[1].p[13].x).toBeCloseTo(0.35)
    expect(result[1].p[14].visibility).toBe(0)
    expect(frames[1].p[13].x).toBe(0.62)
  })
  it('refuses identity jumps and long gaps', () => {
    const a = { p: pose(), t: 0 },
      b = { p: pose(), t: 0.1 }
    expect(checkTrack(a, b)).toBe(true)
    expect(checkTrack(a, { ...b, t: 2 })).toBe(false)
    b.p = b.p.map((p) => ({ ...p, y: p.y + 0.35 }))
    expect(() => analyze(input([a, b]), options)).toThrow(errorText.track)
  })
  it('keeps snapshots separate from dynamics and respects direction', () => {
    const still = input([{ p: pose(), t: 0 }])
    const side = analyze(still, options)
    expect(side.metrics.elbow).toBeGreaterThan(0)
    expect(side.metrics.widthRatio).toBeUndefined()
    expect(side.metrics.timing).toBeUndefined()
    expect(side.metrics.hipRange).toBeUndefined()
    expect(side.detail.phases).toEqual([])
    const opt = { ...options, mode: 'defense' as const, direction: 'front' as const }
    const front = analyze(still, opt)
    expect(front.metrics.widthRatio).toBe(2)
    expect(front.metrics.shoulder).toBe(0)
    expect(guidance({ ...opt, metrics: front.metrics }, false).advice).toContain('2 倍')
  })
  it('normalizes slide and hip range to torso length, omits missing points', () => {
    const frames = [0, 0.1, 0.2, 0.3, 0.4].map((t) => ({
      t,
      p: pose().map((p) => ({ ...p, x: p.x + t * 0.2, y: p.y + t * 0.1 })),
    }))
    frames.forEach((f) => {
      f.p[16] = hidden
    })
    const result = analyze(input(frames), { ...options, direction: 'front' })
    expect(result.metrics.hipRange).toBeCloseTo(13.3)
    expect(result.metrics.leftSlide).toBeCloseTo(26.7)
    expect(result.metrics.elbow).toBeUndefined()
    expect(result.confidence).toBeLessThan(1)
    expect(result.detail.phases).toEqual([])
  })
  it('does not label a still athlete as a shot', () => {
    const frames = Array.from({ length: 12 }, (_, i) => ({ p: pose(), t: i * 0.1 }))
    const result = analyze(input(frames), options)
    expect(result.metrics.hipRange).toBe(0)
    expect(result.metrics.extension).toBeUndefined()
    expect(result.detail.phases).toEqual([])
  })
  it('locates six possible phases only when rise, wrist and foot signals agree', () => {
    const seq = [
      [135, 70, 10, 24, 50, 100],
      [100, 65, 20, 32, 60, 100],
      [130, 70, 14, 18, 53, 100],
      [143, 95, 9, 4, 50, 96],
      [154, 145, 4, -9, 45, 87],
      [157, 160, 2, -15, 42, 85],
      [159, 159, 4, -18, 45, 87],
      [157, 158, 8, -15, 49, 96],
      [138, 100, 13, 20, 52, 100],
    ].map(([knee, elbow, sy, wy, hy, ay], i) => ({
      knee,
      elbow,
      scale: 40,
      t: i / 10,
      m: {},
      hip: pt(0, hy),
      wrist: pt(1, wy),
      shoulder: pt(1, sy),
      ankle: pt(1, ay),
      left: undefined,
      right: undefined,
    }))
    const { extra, phases } = shotMotion(seq, 40)
    expect(phases.map((x) => x.label)).toEqual([
      'セット',
      '沈み込み',
      '伸び上がり',
      'リリース推定',
      'フォロースルー',
      '着地推定',
    ])
    expect(extra.extension).toBe(95)
    expect(extra.timing).toBe(200)
    expect(extra.hold).toBe(0.2)
    const twice = shotMotion([...seq, ...seq.map((x) => ({ ...x, t: x.t + 1 }))], 40)
    expect(twice.extra.attempts).toBe(2)
    expect(twice.extra.spread).toBe(0)
  })
})

describe('media errors and local fallbacks', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('explains missing camera and permission denial', async () => {
    vi.stubGlobal('navigator', {})
    await expect(cameraStream(false)).rejects.toThrow('カメラを利用できません')
    const getUserMedia = vi.fn().mockRejectedValue(new DOMException('permission', 'NotAllowedError'))
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
    await expect(cameraStream(true)).rejects.toThrow('許可')
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }))
  })
  it('checks recorder capabilities and refuses empty or unsupported files', () => {
    vi.stubGlobal('MediaRecorder', { isTypeSupported: (mime: string) => mime === 'video/webm' })
    expect(recordType()).toBe('video/webm')
    expect(() => inputFile(new File([], 'empty.mp4'))).toThrow('動画')
    expect(() => inputFile(new File(['abc'], 'notes.txt'))).toThrow('画像または動画')
    expect(inputFile(new File(['abc'], 'clip.MOV')).kind).toBe('video')
  })
})
