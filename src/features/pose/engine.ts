import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import { redact } from './math'

export async function createEngine(base: string, video: boolean, moduleWorker: boolean, full = false) {
  const files = await FilesetResolver.forVisionTasks(base + 'wasm', moduleWorker)
  const model = await PoseLandmarker.createFromOptions(files, {
    baseOptions: {
      modelAssetPath:
        base + (full ? 'models/pose_landmarker_full.task' : 'models/pose_landmarker_lite.task'),
      delegate: 'CPU',
    },
    runningMode: video ? 'VIDEO' : 'IMAGE',
    numPoses: 2,
    minPoseDetectionConfidence: 0.5,
    minPosePresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
    outputSegmentationMasks: false,
  })
  return {
    detect(input: HTMLCanvasElement | ImageBitmap, time: number) {
      const output = video ? model.detectForVideo(input, time) : model.detect(input)
      try {
        return output.landmarks.map(redact)
      } finally {
        output.close()
      }
    },
    close() {
      model.close()
    },
  }
}
