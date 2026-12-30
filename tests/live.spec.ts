import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

test('ライブ分析は録画なしで角度を更新し、検出が途切れたときに前の値を消す', async ({
  page,
  context,
  baseURL,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Windows WebKit では Canvas の captureStream が未対応')
  const blocked: string[] = []
  await context.route('**/*', (route) => {
    const req = route.request()
    if (req.method() === 'GET' && new URL(req.url()).origin === new URL(baseURL!).origin)
      return route.continue()
    blocked.push(req.url())
    return route.abort()
  })
  await page.addInitScript(() => {
    // Capture real video frames from a canvas without requesting camera or microphone access.
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async ({ video, audio }: MediaStreamConstraints) => {
          const { ideal } = (video as MediaTrackConstraints).facingMode as ConstrainDOMStringParameters
          if (audio !== false || typeof ideal !== 'string') throw new Error('Unexpected camera request')
          const data = document.documentElement.dataset
          data.liveFacing = ideal
          if (ideal === 'user') data.livePose = 'empty'
          const canvas = document.createElement('canvas')
          canvas.width = canvas.height = 320
          const ctx = canvas.getContext('2d')!
          const stream = canvas.captureStream(15)
          const timer = window.setInterval(() => {
            if (!stream.active) {
              clearInterval(timer)
              data.liveStopped = ideal
              return
            }
            ctx.fillStyle = ctx.fillStyle === '#111111' ? '#222222' : '#111111'
            ctx.fillRect(0, 0, 320, 320)
          }, 65)
          return stream
        },
      },
    })
    // Only the worker's landmark output is synthetic. The normal angle math and UI still run.
    class PoseWorker {
      onmessage?: (event: MessageEvent) => void
      postMessage({ image }: { image: ImageBitmap }) {
        image.close()
        const state = document.documentElement.dataset.livePose
        if (state === 'stall') return
        const p = Array.from({ length: 33 }, () => ({ x: 0, y: 0, visibility: 0 }))
        const put = (i: number, x: number, y: number) => (p[i] = { x, y, visibility: 1 })
        for (const side of [0, 1]) {
          const x = side ? 0.5 : 0.35
          put(11 + side, x, 0.3)
          put(23 + side, x, 0.55)
          put(25 + side, x + 0.05, 0.72)
          put(27 + side, x, 0.92)
        }
        put(13, 0.25, 0.4)
        put(15, 0.25, 0.55)
        put(14, 0.7, 0.3)
        if (state === 'extended') put(16, 0.8, 0.2)
        else put(16, 0.7, 0.1)
        const poses = state === 'empty' ? [] : state === 'crowd' ? [p, p] : [p]
        this.onmessage?.(new MessageEvent('message', { data: { poses } }))
      }
      terminate() {
        this.onmessage = undefined
      }
    }
    Object.defineProperty(window, 'Worker', { value: PoseWorker })
  })
  await page.goto('./#/scan')
  await page.getByText('スキップ', { exact: true }).click()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const root = page.locator('html')
  const pose = (state: string) => root.evaluate((el, s) => el.setAttribute('data-live-pose', s), state)
  const values = page.locator('.ps-live-value')
  const elbow = page.getByRole('button', { name: /^右肘 / })
  const trend = page.locator('.ps-live-trend polyline')
  const clear = async (reason: string) => {
    await expect(page.getByText(reason)).toBeVisible()
    await expect(page.locator('.ps-live .ps-live-metric').first()).toBeVisible()
    await expect(values.filter({ hasText: /\d/ })).toHaveCount(0)
    await expect(trend).toHaveCount(0)
  }
  await button('シュートフォーム').click()
  await button('右手').click()
  await button('真横').click()
  await button('ライブ分析').click()
  await expect(root).toHaveAttribute('data-live-facing', 'environment')
  await expect(elbow).toHaveAccessibleName('右肘 90°')
  await page.getByRole('button', { name: /^右膝 / }).click()
  await expect(page.locator('.ps-live-trend')).toContainText('右膝')
  await elbow.click()
  await expect(elbow).toHaveAttribute('aria-pressed', 'true')
  await expect(trend).toHaveCount(1)
  await pose('extended')
  await expect(elbow).toHaveAccessibleName('右肘 135°')
  await pose('crowd')
  await clear('複数の人を検出')
  await pose('one')
  await expect(elbow).toHaveAccessibleName('右肘 90°')
  await button('前面・背面カメラ切替').click()
  await expect(root).toHaveAttribute('data-live-facing', 'user')
  await expect(root).toHaveAttribute('data-live-stopped', 'environment')
  await clear('全身を検出できません')
  await pose('extended')
  await expect(elbow).toHaveAccessibleName('右肘 135°')
  // Even without another worker response the last measurement must expire.
  await pose('stall')
  await expect(values.filter({ hasText: /\d/ })).toHaveCount(0)
  await button('カメラを閉じる').click()
  await expect(root).toHaveAttribute('data-live-stopped', 'user')
  await expect(button('ライブ分析')).toBeVisible()
  await expect(page.locator('.ps-live')).toHaveCount(0)
  await expect(page.locator('.ps-history')).toHaveCount(0)
  expect(blocked).toEqual([])
})
