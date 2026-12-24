import { describe, expect, it } from 'vitest'
import { drills, categories } from '../src/features/training/data'
import {
  advance,
  begin,
  clock,
  lengths,
  makePlan,
  pause,
  restMs,
  timeOnDrill,
} from '../src/features/training/planner'
import {
  areaFor,
  compareDays,
  freeThrow,
  guessType,
  pct,
  periodStart,
  shotStats,
  zoneStats,
} from '../src/features/training/shooting'

describe('練習カタログとメニュー生成', () => {
  it('各種目に手順・図・注意点があり、全カテゴリから選べる', () => {
    expect(drills.length).toBeGreaterThanOrEqual(30)
    expect(new Set(drills.map((d) => d.id)).size).toBe(drills.length)
    expect(new Set(drills.map((d) => d.category))).toEqual(new Set(categories))
    for (const drill of drills) {
      expect(drill.steps.length).toBeGreaterThanOrEqual(3)
      expect(
        [drill.caution, drill.mistake, drill.tip, drill.purpose, drill.diagram.label].every(Boolean),
      ).toBe(true)
      expect(drill.diagram.pass || drill.diagram.run).toBeTruthy()
    }
  })

  it('全600条件で時間・人数・道具を満たす', () => {
    for (const minutes of lengths)
      for (const players of [1, 2, 3, 4, 5, 6])
        for (const hoop of [true, false])
          for (const ball of [true, false])
            for (let offset = 0; offset < 5; offset++) {
              const plan = makePlan({ minutes, players, hoop, ball, focus: '' }, offset)
              expect(plan.reduce((n, d) => n + d.minutes, 0)).toBe(minutes)
              expect(
                plan.every((d) => d.players <= players && (hoop || !d.hoop) && (ball || !d.ball)),
              ).toBe(true)
              expect(new Set(plan).size).toBe(plan.length)
            }
  })
  it('実施できる重点カテゴリを先頭に配置する', () => {
    for (const focus of categories) {
      expect(makePlan({ minutes: 30, players: 6, hoop: true, ball: true, focus })[0]?.category).toBe(
        focus,
      )
    }
  })
})

describe('練習の実施時間', () => {
  const drill = drills[0]!
  it('一時停止中・休憩中の時間を含めない', () => {
    const start = begin([drill, drill], 'test', 10_000)
    const paused = pause(start, drill, 23_000)
    expect(timeOnDrill(paused, drill, 300_000)).toEqual(13_000)
    const resumed = { ...paused, started: 301_000 }
    const next = advance(resumed, drill, 588_000)
    expect(next.index).toBe(1)
    expect(next.spent).toEqual([300_000, 0])
    expect(next.restUntil).toBe(588_000 + restMs)
    expect(advance(next, drill, 588_000 + restMs).restUntil).toBe(null)
    expect(timeOnDrill(next, drill, 999_999)).toEqual(0)
  })
  it('再読み込みで超過してもタイマー終了時に停止し、休憩を延長しない', () => {
    const old = begin([drill, drill], 'old', 80)
    const next = advance(old, drill, 900_080)
    expect(next.spent).toEqual([300_000, 0])
    expect(next.restUntil).toBe(null)
    expect(next.started).toBe(null)
  })
  it('次の練習へ進むときは実施時間だけを残す', () => {
    const next = advance(begin([drill, drill], 'skip', 8_000), drill, 8_521, true)
    expect(next.spent).toEqual([521, 0])
    expect(next.index).toBe(1)
    expect(clock(51_500)).toBe('00:52')
    expect(clock(300_000)).toBe('05:00')
  })
})

describe('シュート位置と成功率', () => {
  it('領域内の左右と3ポイントラインを判定し、フリースローを独立して扱う', () => {
    expect(areaFor({ x: 0.04, y: 0.1 })).toBe('左コーナー3')
    expect(areaFor({ x: 0.96, y: 0.1 })).toBe('右コーナー3')
    expect(areaFor({ x: 0.5, y: 166.5 / 280 })).toBe('正面ミドル')
    expect(areaFor({ x: 0.5, y: 167 / 280 })).toBe('正面3')
    expect(areaFor({ x: 0.75, y: 0.9 })).toBe('右ウイング3')
    expect(areaFor(freeThrow, guessType(freeThrow))).toBe('フリースロー')
    expect(guessType({ x: 0.5, y: 0.12 })).toBe('レイアップ')
  })
  it('0本は未計測とし、少数試投・同率のエリアを得意苦手の判定から除く', () => {
    expect(pct(shotStats([]).rate)).toBe('未計測')
    expect(pct(shotStats([{ made: true }, { made: false }, { made: false }]).rate)).toBe('33.3%')
    const shots = (area: string, made: number, n = 5) =>
      Array.from({ length: n }, (_, i) => ({ area, made: i < made }))
    const same = [...shots('右ミドル', 3), ...shots('左ミドル', 3), ...shots('ゴール下', 2, 2)]
    expect(zoneStats(same).best).toBeNull()
    expect(zoneStats(same).worst).toBeNull()
    const different = [...shots('右ミドル', 3), ...shots('左ミドル', 4), ...shots('ゴール下', 2, 2)]
    expect(zoneStats(different).best?.area).toBe('左ミドル')
    expect(zoneStats(different).worst?.area).toBe('右ミドル')
  })
  it('月境界・年境界をまたいで月曜始まりの週を集計する', () => {
    const sunday = new Date(2023, 0, 1, 17, 32)
    expect(periodStart('今週', sunday)).toBe(+new Date(2022, 11, 26))
    expect(periodStart('今月', sunday)).toBe(+new Date(2023, 0, 1))
    expect(periodStart('今週', new Date(2023, 0, 2))).toBe(+new Date(2023, 0, 2))
  })
  it('単発の成功・失敗ではなく直近2日分の記録を比較する', () => {
    const days = compareDays([
      { at: +new Date(2025, 4, 1), made: false },
      { at: +new Date(2025, 4, 9, 2), made: false },
      { at: +new Date(2025, 4, 9, 18), made: true },
      { at: +new Date(2025, 3, 27), made: true },
    ])
    expect(days.change).toBe(50)
    expect(days.current?.attempts).toBe(2)
    expect(days.prior?.attempts).toBe(1)
    expect(compareDays([]).change).toBeNull()
  })
})
