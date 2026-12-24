import { describe, expect, it } from 'vitest'
import { analyze, hidden, type Options, type Point } from '../src/features/pose/math'
import { draw } from '../src/features/pose/overlay'

// Construct segments in pixels, with prescribed angles. Normalise only at the
// analyze() boundary so the same pose can be tested on both aspect ratios.
type XY = [number, number]
type Body = Partial<Record<number, XY>>
const rad = (a: number) => (a * Math.PI) / 180
function limb(side: 0 | 1, shoulder: XY, hip: XY, elbow: number, knee: number): Body {
  const outward = side ? 1 : -1
  const ex = shoulder[0] + outward * 90 * Math.sin(rad(elbow))
  const ey = shoulder[1] + 90 * Math.cos(rad(elbow))
  const ky = hip[1] + 90
  return {
    [11 + side]: shoulder,
    [13 + side]: [ex, ey],
    [15 + side]: [ex, ey - 90],
    [23 + side]: hip,
    [25 + side]: [hip[0], ky],
    [27 + side]: [hip[0] + outward * 90 * Math.sin(rad(knee)), ky - 90 * Math.cos(rad(knee))],
  }
}

function clip(poses: Body[], width = 1200, height = 1000) {
  // 250 ms spacing keeps the known extrema outside the 450 ms smoothing window.
  const frames = poses.map((pose, i) => ({
    t: i / 4,
    p: Array.from({ length: 33 }, (_, j): Point => {
      const xy = pose[j]
      return xy ? { x: xy[0] / width, y: xy[1] / height, visibility: 1 } : hidden
    }),
  }))
  return {
    kind: frames.length > 1 ? ('video' as const) : ('image' as const),
    frames,
    width,
    height,
    start: 0,
    end: frames.at(-1)!.t,
    total: frames.length,
  }
}

const sidePose = {
  ...limb(0, [300, 500 - 100 * Math.sqrt(3)], [400, 500], 75, 120),
  ...limb(1, [600, 300], [600, 500], 100, 165),
}
const frontPose = {
  ...limb(0, [360, 275], [400, 500], 88, 120),
  ...limb(1, [560, 325], [600, 500], 113, 160),
}
const modes = ['shot', 'free', 'dribble', 'jump'] as const
describe('4種目の既知の関節座標と基準線', () => {
  it.each(modes)('%s 真横では利き手側の角度を使い、縦横比で変わらない', (mode) => {
    for (const input of [clip([sidePose]), clip([sidePose], 1000, 1200)]) {
      const left = analyze(input, { mode, hand: 'left', direction: 'side' }).metrics
      const right = analyze(input, { mode, hand: 'right', direction: 'side' }).metrics
      expect(left).toMatchObject({ knee: 120, trunk: 30 })
      expect(right).toMatchObject({ knee: 165, trunk: 0 })
      expect(left.elbow).toBe(mode === 'jump' ? undefined : 75)
      expect(right.elbow).toBe(mode === 'jump' ? undefined : 100)
      expect(left.shoulder).toBeUndefined()
      expect(right.timing).toBeUndefined()
    }
  })
  it.each(modes)('%s 正面では肩の水平差、体幹の鉛直差、左右膝の投影角を独立に計算', (mode) => {
    for (const hand of ['left', 'right'] as const) {
      const { metrics } = analyze(clip([frontPose]), { mode, hand, direction: 'front' })
      // Shoulder line: 50/200. Midpoint shift relative to vertical: 40/200.
      expect(metrics).toMatchObject({ shoulder: 14, trunk: 11.3, leftKnee: 120, rightKnee: 160 })
      expect(metrics.knee).toBeUndefined()
      expect(metrics.elbow).toBe(mode === 'jump' ? undefined : hand === 'left' ? 88 : 113)
    }
  })
  it.each(modes)('%s 手首と足首が隠れても反対側の測定値で補わない', (mode) => {
    const { metrics } = analyze(clip([{ ...frontPose, 16: undefined, 28: undefined }]), {
      mode,
      hand: 'right',
      direction: 'front',
    })
    expect(metrics.leftKnee).toBe(120)
    expect(metrics.rightKnee).toBeUndefined()
    expect(metrics.elbow).toBeUndefined()
    expect(metrics.wristHeight).toBeUndefined()
  })
})

describe('4種目の動作区間', () => {
  it('骨格に重ねる角度は元の縦横比・計測欄と同じ小数精度を使う', () => {
    const src = clip([limb(1, [340, 260], [340, 490], 82.4, 112.6)], 683, 1024)
    const result = analyze(src, { mode: 'shot', hand: 'right', direction: 'side' })
    const printed: string[] = []
    const context = new Proxy(
      {
        measureText: () => ({ width: 70 }),
        fillText: (text: string) => printed.push(text),
      },
      { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
    )
    const canvas = { getContext: () => context } as unknown as HTMLCanvasElement
    for (const mirror of [true, false]) {
      printed.length = 0
      draw(canvas, {
        width: src.width,
        height: src.height,
        frame: result.detail.frames[0],
        mirror,
        hand: 'right',
      })
      expect(result.metrics).toMatchObject({ elbow: 82.4, knee: 112.6 })
      expect(printed).toContain('右肘 82.4°')
      expect(printed).toContain('右膝 112.6°')
    }
  })
  it.each([
    { mode: 'shot', hand: 'right', knee: [130, 145], elbow: [80, 125], timing: 250 },
    { mode: 'free', hand: 'left', knee: [110, 140], elbow: [120, 145], timing: -250 },
    { mode: 'free', hand: 'right', knee: [110, 140], elbow: [80, 125], timing: 0 },
  ] as const)(
    '$mode $hand 肘の伸展とピークの時間差 $timing ms',
    ({ mode, hand, knee, elbow, timing }) => {
      const side = hand === 'left' ? 0 : 1
      const x = side ? 600 : 400
      const knees = [145, 100, ...knee, 155, 155]
      const elbows = [82, 70, ...elbow, 160, 160]
      const frames = [500, 525, 505, 475, 465, 465].map((y, i) => ({
        ...sidePose,
        ...limb(side, [x, y - 200], [x, y], elbows[i], knees[i]),
      }))
      const opt: Options = { mode, hand, direction: 'side' }
      const { metrics, detail } = analyze(clip(frames), opt)
      expect(detail.focus).toBe(0.25)
      expect(metrics).toMatchObject({
        setupKnee: 145,
        setupElbow: 82,
        knee: 100,
        elbow: 70,
        extension: 90,
        hold: 0.25,
        timing,
      })
      expect(analyze(clip(frames), { ...opt, direction: 'front' }).metrics.timing).toBeUndefined()
    },
  )

  it('正面ディフェンスの足幅が中央値の実測コマを選ぶ', () => {
    const src = clip([380, 160, 300, 320, 200].map((width): Body =>
      ({ ...frontPose, 27: [300, 650], 28: [300 + width, 650] })))
    const { detail } = analyze(src, { mode: 'defense', hand: 'right', direction: 'front' })
    expect(detail.focus).toBe(0.5)
    expect(detail.phases).toEqual([{ t: 0.5, label: '足幅の中央値付近' }])
  })
  it('ドリブルは区間の先頭や追跡が途切れた位置でなく、手首の上昇と下降を確認する', () => {
    const opt = { mode: 'dribble', hand: 'right', direction: 'side' } as const
    const src = clip([545, 515, 490, 470, 490, 515, 545].map((y): Body =>
      ({ ...sidePose, 14: [700, 400], 16: [700, y] })))
    expect(analyze(src, opt).detail.phases).toEqual([])
    src.frames.forEach((f, i) => (f.t = i / 8))
    const { detail } = analyze(src, opt)
    expect(detail.focus).toBe(0.375)
    expect(detail.phases).toEqual([{ t: 0.375, label: '手首が上がった時点' }])
    src.frames[3].p[16] = hidden
    expect(analyze(src, opt).detail.phases).toEqual([])
  })
  it('正面で前腕が短く投影されたら手首を残して肘角度は保留する', () => {
    const src = clip([{ ...frontPose, 14: [600, 375], 16: [605, 380] }])
    const { metrics } = analyze(src, { mode: 'dribble', hand: 'right', direction: 'front' })
    expect(metrics.elbow).toBeUndefined()
    expect(metrics.wristHeight).toBeGreaterThan(0)
    expect(metrics.leftKnee).toBe(120)
  })
  it('ドリブルは手首の腰に対する高さと動画内の上下幅を区別', () => {
    const opt = { mode: 'dribble', hand: 'right', direction: 'side' } as const
    const frames = [450, 475, 525, 550].map((y): Body => ({
      ...sidePose,
      14: [700, 400],
      16: [700, y],
    }))
    // Torso = 200 px. The wrist starts 50 px above the waist and ends 50 px below.
    expect(analyze(clip(frames), opt).metrics).toMatchObject({
      elbow: 135,
      wristHeight: 25,
      wristRange: 50,
    })
    expect(analyze(clip([frames[3]]), opt).metrics.wristHeight).toBe(-25)
    const partial = frames.map((pose, i) => (i === 1 ? { ...pose, 16: undefined } : pose))
    expect(analyze(clip(partial), opt).metrics.wristRange).toBeUndefined()
  })

  it('ジャンプは最高点で同じ腰位置が続いても最初の到達までの秒数を表示', () => {
    const frames = [450, 500, 380, 380, 500].map((y, i) =>
      limb(1, [600, y - 200], [600, y], 90, [135, 105, 160, 160, 105][i]),
    )
    const { metrics, detail } = analyze(clip(frames), {
      mode: 'jump',
      hand: 'right',
      direction: 'side',
    })
    expect(metrics).toMatchObject({ knee: 105, hipRange: 60, riseTime: 0.25 })
    expect(detail.phases).toEqual([
      { label: '沈み込み', t: 0.25 },
      { label: '腰の最高点', t: 0.5 },
      { label: '着地推定', t: 1 },
    ])
  })

  it('連続ジャンプで、前の深い沈み込みと次のジャンプの最高点をつながない', () => {
    const frames = [460, 530, 410, 440, 495, 360, 470, 495].map((y) =>
      limb(1, [600, y - 200], [600, y], 90, 120),
    )
    const { metrics, detail } = analyze(clip(frames), { mode: 'jump', hand: 'right', direction: 'side' })
    expect(detail.focus).toBe(1)
    expect(metrics.riseTime).toBe(0.25)
  })
})
