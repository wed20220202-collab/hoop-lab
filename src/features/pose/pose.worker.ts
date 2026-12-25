import { createEngine } from './engine'

// One dedicated worker per capture, one transferred bitmap at a time.
let engine: Awaited<ReturnType<typeof createEngine>> | undefined
self.onmessage = async ({ data }) => {
  const { image, time, base, video, full } = data as {
    image: ImageBitmap
    time: number
    base: string
    video: boolean
    full: boolean
  }
  try {
    engine ??= await createEngine(base, video, true, full)
    self.postMessage({ poses: engine.detect(image, time) })
  } catch {
    self.postMessage({ error: true })
  } finally {
    image.close()
  }
}
