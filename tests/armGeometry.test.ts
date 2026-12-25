import { describe, expect, it } from 'vitest'
import {
  armViews,
  recoveryWindows,
  refineArm,
  reliableTiming,
  restoreArm,
  restoreWindow,
  type ArmView,
} from '../src/features/pose/arm'
import type { Point } from '../src/features/pose/math'

const image = { width: 1000, height: 500 }
const pixel = (x: number, y: number, visibility = 0.9): Point => ({
  x: x / image.width,
  y: y / image.height,
  visibility,
})

// A right angle, two equal segments and a torso twice their length, all in pixels.
function arm(x = 350, length = 100): ArmView {
  return {
    shoulder: pixel(x, 200),
    elbow: pixel(x + length, 200),
    wrist: pixel(x + length, 200 - length),
    hip: pixel(x, 200 + 2 * length),
  }
}

function pose(right = arm()): Point[] {
  const p = Array.from({ length: 33 }, () => pixel(0, 0, 0))
  p[11] = pixel(650, 200)
  p[13] = pixel(550, 200)
  p[15] = pixel(550, 100)
  p[23] = pixel(650, 400)
  p[12] = right.shoulder
  p[14] = right.elbow
  p[16] = right.wrist
  p[24] = right.hip
  p[26] = pixel(360, 470)
  return p
}

const views = (a = arm()) => armViews.map(() => a)

describe('伸び上がり中の短い投影の再検出', () => {
  const short = { ...arm(), wrist: pixel(440, 185) }
  const observed = { ...arm(), wrist: pixel(450, 150) }
  const before = { ...observed, wrist: pixel(446, 152) }
  const after = { ...observed, wrist: pixel(454, 148) }
  const frames = [before, short, after].map((a, i) => ({ t: i * 0.08, p: pose(a) }))
  const plan = recoveryWindows(frames, frames[1], 1, 'right', image)!
  const detail = {
    ...image,
    kind: 'video' as const,
    start: 0,
    end: 0.2,
    focus: 0,
    total: 3,
    frames,
    phases: [{ label: 'リリース推定', t: 0.16 }],
  }

  it('同じコマで両モデルと前後が一致するときだけ実測位置を使う', () => {
    expect(plan.windows).toHaveLength(5)
    const best = { ...observed, elbow: pixel(451, 201), wrist: pixel(451, 148) }
    const result = refineArm(frames[1].p, 'right', image, views(best), views(best), 1, plan)!
    expect(result[16]).toEqual(best.wrist)
    expect(result[16]).not.toEqual(plan.expected.wrist)
    expect(frames[1].p[16]).toEqual(short.wrist)
    for (let i = 0; i < result.length; i++)
      if (![12, 14, 16].includes(i)) expect(result[i]).toBe(frames[1].p[i])
    expect(reliableTiming(detail, frames, 'right')).toBe(false)
    expect(
      reliableTiming(
        { ...detail, frames: [frames[0], { ...frames[1], p: result }, frames[2]] },
        frames,
        'right',
      ),
    ).toBe(true)
  })
  it('基準コマ、片方のモデルだけ、角度や位置が食い違う候補は採用しない', () => {
    const match = views(observed)
    const attempt = (other: (ArmView | undefined)[], offset = 1) =>
      refineArm(frames[1].p, 'right', image, match, other, offset, plan)
    expect(attempt(match, 0)).toBeUndefined()
    expect(attempt(match, -1)).toBeUndefined()
    expect(attempt([observed, observed, undefined, undefined, undefined])).toBeUndefined()
    expect(attempt(views({ ...observed, shoulder: pixel(380, 200) }))).toBeUndefined()
    expect(attempt(views({ ...observed, wrist: pixel(420, 150) }))).toBeUndefined()
    expect(attempt(views({ ...observed, wrist: pixel(450, 151) }))).toBeDefined()
  })
  it('未検出、欠けた隣接コマ、連続した短縮、片方だけの短縮では補わない', () => {
    const change = (n: number, p: Point[]) => frames.map((row, i) => (i === n ? { ...row, p } : row))
    for (const seq of [
      frames.slice(0, 2),
      change(0, pose({ ...observed, wrist: pixel(446, 152, 0.2) })),
      change(0, pose(short)),
      change(2, pose(short)),
      change(1, pose(observed)),
      [frames[0], frames[1], { ...frames[2], t: 0.31 }],
    ])
      expect(recoveryWindows(seq, frames[1], 1, 'right', image)).toBeUndefined()
    expect(
      recoveryWindows(frames, { ...frames[1], p: pose(observed) }, 1, 'right', image),
    ).toBeUndefined()
  })
  it('短く見えても前後の角度が同じなら上書きしない', () => {
    const natural = pose({ ...short, wrist: pixel(450, 175) })
    const seq = [frames[0], { t: 0.08, p: natural }, frames[2]]
    const test = recoveryWindows(seq, seq[1], 1, 'right', image)!
    expect(test).toBeDefined()
    expect(refineArm(natural, 'right', image, views(observed), views(observed), 1, test)).toBeUndefined()
  })
  it('切り出し座標を映像上に戻し、画面外・複数人を排除する', () => {
    const input = pose(observed),
      box = { x: 200, y: 20, size: 400 }
    const got = restoreWindow([input], 'right', box, image)!
    expect(got.wrist.x).toBeCloseTo(0.38)
    expect(got.wrist.y).toBeCloseTo(0.28)
    expect(restoreWindow([input, input], 'right', box, image)).toBeUndefined()
    expect(restoreWindow([input], 'right', { ...box, x: -500 }, image)).toBeUndefined()
    expect(input[16]).toEqual(observed.wrist)
  })
})
const wristAt = (x: number) => ({ ...arm(), wrist: pixel(x, 100) })

describe('回転した映像での腕の復元', () => {
  it.each([
    { width: 800, height: 400, turn: 1, dx: 80, dy: 60 },
    { width: 400, height: 800, turn: -1, dx: -80, dy: -60 },
  ])('$width × $height で画面中心を軸にした回転をピクセル単位で戻す', (frame) => {
    // The wrist began 60 px right and 80 px above centre, before a quarter turn.
    const { width, height, turn, dx, dy } = frame
    const centre = { x: 0.5, y: 0.5, visibility: 1 }
    const wrist = { x: 0.5 + dx / width, y: 0.5 + dy / height, visibility: 0.78 }
    const p = pose({ shoulder: centre, elbow: centre, hip: centre, wrist })
    const restored = restoreArm([p], 'right', (turn * Math.PI) / 2, frame)
    expect(restored?.shoulder).toEqual(centre)
    expect(restored?.wrist.visibility).toBe(0.78)
    expect(restored!.wrist.x * width).toBeCloseTo(width / 2 + 60)
    expect(restored!.wrist.y * height).toBeCloseTo(height / 2 - 80)
  })

  it('複数人・未検出・不完全な骨格を採用しない', () => {
    for (const people of [[], [pose(), pose(arm(600))], [pose().slice(0, 32)]]) {
      expect(restoreArm(people, 'right', 0, image)).toBeUndefined()
    }
  })

  it('復元前後どちらかで画面外の手首や数値が不正な手首を採用しない', () => {
    for (const wrist of [pixel(900, 250), pixel(500, -10), pixel(500, 250, NaN)]) {
      const p = pose({ ...arm(), wrist })
      expect(restoreArm([p], 'right', Math.PI / 2, image)).toBeUndefined()
    }
  })
})

describe('同じ選手の腕の照合', () => {
  it.each([12, 14, 16, 24])('元の点 %i が隠れていれば反対側や別の検出で補わない', (joint) => {
    const p = pose()
    p[joint].visibility = 0.2
    expect(restoreArm([p], 'left', 0, image)).toBeDefined()
    expect(restoreArm([p], 'right', 0, image)).toBeUndefined()
    expect(refineArm(p, 'right', image, views(), views())).toBeUndefined()
  })

  it('左右とも肩のずれを取り除き、利き腕の肘と手首だけを更新する', () => {
    const p = pose()
    const before = structuredClone(p)
    for (const hand of ['right', 'left'] as const) {
      // Both models see a shoulder shift (10 px across, 5 down) and 15 px more reach.
      const right = hand === 'right'
      const observed = views({
        shoulder: pixel(right ? 360 : 640, 205),
        elbow: pixel(right ? 475 : 525, 205, 0.8),
        wrist: pixel(right ? 475 : 525, 105, 1),
        hip: pixel(right ? 360 : 640, 405),
      })
      const expected = structuredClone(before)
      expected[right ? 14 : 13] = pixel(right ? 465 : 535, 200, 0.8)
      expected[right ? 16 : 15] = pixel(right ? 465 : 535, 100)
      expect(refineArm(p, hand, image, observed, observed)).toEqual(expected)
      expect(p).toEqual(before)
    }
  })

  it('位置ずれの許容範囲は選手の体幹長に比例する', () => {
    const shifted = (length: number, dx: number) => {
      const next = views(arm(350 + dx, length))
      return refineArm(pose(arm(350, length)), 'right', image, next, next)
    }
    expect(shifted(100, 30)).toBeDefined()
    expect(shifted(50, 15)).toBeDefined()
    expect(shifted(50, 30)).toBeUndefined()
  })

  it('肩に合わせると肘が元の位置から離れすぎる場合は補正しない', () => {
    // Each detection is only 30 px away, but registration would move the elbow 60 px.
    const shifted = views({ ...arm(380), shoulder: pixel(320, 200) })
    expect(refineArm(pose(), 'right', image, shifted, shifted)).toBeUndefined()
  })

  it('短すぎる前腕の投影では両モデルが一致しても採用しない', () => {
    const short = { ...arm(), wrist: pixel(450, 195) }
    expect(refineArm(pose(short), 'right', image, views(short), views(short))).toBeUndefined()
  })

  it('各モデルで回転なしの検出を含めて過半数の一致を求める', () => {
    const a = arm()
    const other = { ...a, hip: pixel(650, 400) }
    const majority = [a, undefined, a, other, a]
    expect(refineArm(pose(), 'right', image, majority, majority)).toBeDefined()
    for (const missing of [
      [undefined, a, a, a, a],
      [a, a, other, other, undefined],
    ]) {
      expect(refineArm(pose(), 'right', image, missing, views())).toBeUndefined()
      expect(refineArm(pose(), 'right', image, views(), missing)).toBeUndefined()
    }
  })

  it('外れ値を含むモデルも個別に中央値を取り、両モデルを均等に反映する', () => {
    const noisy = [420, 460, 430, 460, 460].map(wristAt)
    const clean = views(wristAt(450))
    const result = refineArm(pose(), 'right', image, noisy, clean)
    expect(result?.[16]).toEqual(pixel(455, 100))
    expect(result).toEqual(refineArm(pose(), 'right', image, clean, noisy))
  })

  it('各モデル単独では妥当でもピクセル上の肘角度の差が大きければ保留する', () => {
    // ±20 px over a 100 px forearm gives a 22.6° difference (11.4° before scaling).
    const a = views(wristAt(430))
    const b = views(wristAt(470))
    expect(refineArm(pose(), 'right', image, a, a)).toBeDefined()
    expect(refineArm(pose(), 'right', image, b, b)).toBeDefined()
    expect(refineArm(pose(), 'right', image, a, b)).toBeUndefined()
  })

  it('座標の中央値が一致しても実際の3方向が支持しなければ保留する', () => {
    // Split estimates can manufacture a central wrist that no view measured.
    // Missing detections never reduce the required majority of five.
    const split = [wristAt(417), wristAt(483), wristAt(419), wristAt(481), undefined]
    const noisy = [450, 412, 414, 486, 488].map(wristAt)
    const equal = views()
    for (const group of [split, noisy]) {
      expect(refineArm(pose(), 'right', image, equal, group)).toBeUndefined()
      expect(refineArm(pose(), 'right', image, group, equal)).toBeUndefined()
    }
    expect(refineArm(pose(), 'right', image, noisy, split)).toBeUndefined()
    const supported = [450, 452, 448, 412, 488].map(wristAt)
    expect(refineArm(pose(), 'right', image, supported, equal)).toBeDefined()
  })

  it('基準フレームの前後で補正を対称に弱め、範囲外の指定を拒む', () => {
    const a = views(wristAt(470))
    const at = (offset: number) => refineArm(pose(), 'right', image, a, a, offset)
    expect(at(0)?.[16]).toEqual(pixel(470, 100))
    expect(at(-1)).toEqual(at(1))
    expect(at(-2)).toEqual(at(2))
    expect(at(1)![16].x).toBeLessThan(at(0)![16].x)
    expect(at(2)![16].x).toBeLessThan(at(1)![16].x)
    expect(at(2)![16].x).toBeGreaterThan(pose()[16].x)
    for (const offset of [-3, 0.5, 3, NaN]) expect(at(offset)).toBeUndefined()
  })

  it('時間方向に補正を弱めた後の角度も両モデルと照合する', () => {
    const p = pose({ ...arm(), wrist: pixel(450, 140) })
    const a = views({ ...arm(), wrist: pixel(480, 140) })
    expect(refineArm(p, 'right', image, a, a, 0)).toBeDefined()
    expect(refineArm(p, 'right', image, a, a, 2)).toBeUndefined()
  })
})
