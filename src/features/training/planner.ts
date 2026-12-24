import { drills, type Category, type Drill } from './data'

export const lengths = [5, 10, 15, 30, 60] as const

export type PlanOptions = {
  minutes: (typeof lengths)[number]
  players: number
  hoop: boolean
  ball: boolean
  focus: Category | ''
}

export function makePlan(options: PlanOptions, offset = 0): Drill[] {
  const eligible = drills.filter(
    (d) => d.players <= options.players && (!d.ball || options.ball) && (!d.hoop || options.hoop),
  )
  const plan: Drill[] = []
  let left: number = options.minutes

  // Every combination has solo, no-equipment five-minute drills to fill a final slot.
  while (left > 0) {
    const choices = eligible.filter((d) => d.minutes <= left)
    const score = (item: Drill) => {
      const repeat = plan.filter((d) => d.id === item.id).length
      const categoryCount = plan.filter((d) => d.category === item.category).length
      const match = options.focus === item.category ? 14 : 0
      const group = item.players === options.players ? 4 : item.players > 1 ? 2 : 0
      const gear = Number(item.ball) * 2 + Number(item.hoop)
      const alternate = plan.at(-1)?.category === item.category ? 5 : 0
      return match + group + gear - repeat * 50 - categoryCount * 2 - alternate
    }
    const ordered = choices.sort((a, b) => score(b) - score(a))
    const top = ordered.filter((d) => score(d) === score(ordered[0]!))
    const pick = top[offset % top.length]
    if (!pick) throw new Error('条件を満たす練習がありません。')
    plan.push(pick)
    left -= pick.minutes
  }
  return plan
}

export type Timer = {
  id: string
  ids: string[]
  index: number
  /** Measured time before the current interval, in milliseconds. */
  spent: number[]
  started: number | null
  restUntil: number | null
}

export const restMs = 30_000

export function begin(plan: Drill[], id: string, now: number): Timer {
  return {
    id,
    ids: plan.map((d) => d.id),
    index: 0,
    spent: plan.map(() => 0),
    started: now,
    restUntil: null,
  }
}

export function timeOnDrill(timer: Timer, drill: Drill, now: number) {
  const delta = timer.started === null ? 0 : Math.max(0, now - timer.started)
  return Math.min(drill.minutes * 60_000, (timer.spent[timer.index] ?? 0) + delta)
}

export function pause(timer: Timer, drill: Drill, now: number): Timer {
  const spent = timer.spent.slice()
  spent[timer.index] = timeOnDrill(timer, drill, now)
  return { ...timer, spent, started: null, restUntil: null }
}

/** An elapsed rest never starts the next drill unattended. */
export function advance(timer: Timer, drill: Drill, now: number, skip = false): Timer {
  if (timer.restUntil !== null && !skip)
    return now < timer.restUntil ? timer : { ...timer, restUntil: null }
  const current = timeOnDrill(timer, drill, now)
  if (!skip && current < drill.minutes * 60_000) return timer
  const index = timer.index + 1
  const endedAt =
    now - Math.max(0, now - (timer.started ?? now) + (timer.spent[timer.index] ?? 0) - current)
  const takeRest = !skip && index < timer.ids.length && endedAt + restMs > now
  return { ...pause(timer, drill, now), index, restUntil: takeRest ? endedAt + restMs : null }
}

export function clock(ms: number) {
  const seconds = Math.ceil(ms / 1_000)
  return [Math.floor(seconds / 60), seconds % 60].map((v) => String(v).padStart(2, '0')).join(':')
}
