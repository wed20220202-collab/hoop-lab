import { z } from 'zod'
const angle = z.number().min(0).max(180).optional()
const stats = z.strictObject({
  elbow: angle,
  knee: angle,
  leftKnee: angle,
  rightKnee: angle,
  trunk: angle,
  shoulder: angle,
  setupKnee: angle,
  setupElbow: angle,
  extension: angle,
  timing: z.number().min(-60000).max(60000).optional(),
  hold: z.number().min(0).max(120).optional(),
  spread: angle,
})
export const allowedMetrics = Object.keys(stats.shape)
export const inputSchema = z.strictObject({
  mode: z.enum(['shot', 'free', 'defense', 'dribble', 'jump']),
  hand: z.enum(['left', 'right']),
  metrics: stats.refine((x) => Object.keys(x).length > 0),
  confidence: z.number().min(0).max(1),
  differences: z.partialRecord(stats.keyof(), z.number().min(-120000).max(120000)),
})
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
