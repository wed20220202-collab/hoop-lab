import { z } from 'zod'
import { metricDelta } from './features/pose/math'
const angle = z.number().min(0).max(180).optional()
const stats = z.strictObject({
  elbow: angle,
  knee: angle,
  leftKnee: angle,
  rightKnee: angle,
  trunk: angle,
  shoulder: z.number().min(0).max(90).optional(),
  setupKnee: angle,
  setupElbow: angle,
  extension: angle,
  timing: z.number().min(-60000).max(60000).optional(),
  hold: z.number().min(0).max(120).optional(),
  spread: angle,
})
export type MetricKey = keyof typeof stats.shape
export const allowedMetrics = Object.keys(stats.shape) as MetricKey[]
export const inputSchema = z
  .strictObject({
    mode: z.enum(['shot', 'free', 'defense', 'dribble', 'jump']),
    hand: z.enum(['left', 'right']),
    metrics: stats.refine((x) => Object.keys(x).length > 0),
    confidence: z.number().min(0).max(1),
    // Older clients omit the flag. Never accept arbitrary text or prior records.
    comparisonUncertain: z.literal(true).optional(),
    dipUnresolved: z.literal(true).optional(),
    differences: z.partialRecord(stats.keyof(), z.number().min(-120000).max(120000)),
  })
  .refine(({ mode, metrics, differences, comparisonUncertain, dipUnresolved }) => {
    if (dipUnresolved) {
      if (mode !== 'shot' && mode !== 'free') return false
      if (Object.keys(differences).length > 0 || comparisonUncertain) return false
      if (Object.keys(metrics).some((key) => !['elbow', 'knee', 'trunk'].includes(key))) return false
    }
    if (comparisonUncertain && !allowedMetrics.some((k) => differences[k] !== undefined)) return false
    for (const key of allowedMetrics) {
      const now = metrics[key],
        delta = differences[key]
      if (now !== undefined && now !== metricDelta(now, 0)) return false
      if (delta === undefined) continue
      if (now === undefined || delta !== metricDelta(delta, 0)) return false
      // Validate the reconstructed baseline in the correct unit and physical range.
      if (!stats.shape[key].safeParse(metricDelta(now, delta)).success) return false
    }
    return true
  })
export type CoachInput = z.infer<typeof inputSchema>
const line = z.string().trim().min(1).max(380)
export const feedbackSchema = z.strictObject({
  summary: line,
  strengths: z.array(line).max(3),
  improvements: z
    .array(
      z.strictObject({
        bodyPart: line,
        observation: line,
        reason: line,
        action: line,
        priority: z.number().int().min(1).max(3),
      }),
    )
    .max(3),
  recommendedDrills: z
    .array(z.strictObject({ name: line, description: line, repetitions: line, duration: line }))
    .max(3),
  nextGoal: line,
  encouragement: line,
})
export type Feedback = z.infer<typeof feedbackSchema>
