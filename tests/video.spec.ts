import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'

// No hardware permission, external services, or stored student footage.
// The stream repeats a single permitted test image. Real MediaRecorder,
// video decoding, Pose Landmarker inference and the normal UI are exercised.
test('撮影、録画停止、時系列の推論、保存した映像の再生', async ({ page, browserName }) => {
  test.setTimeout(90000)
  test.skip(browserName !== 'chromium', 'Windows WebKit では Canvas の captureStream が未対応')
  const external: string[] = []
  page.context().on('request', (r) => {
    if (r.url().startsWith('https://') || r.method() === 'POST') external.push(r.url())
  })
  const jpg = (await readFile('tests/defense.jpg')).toString('base64')
  await page.addInitScript((src) => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          const img = new Image()
          img.src = 'data:image/jpeg;base64,' + src
          await img.decode()
          const canvas = document.createElement('canvas')
          canvas.width = 480
          canvas.height = 640
          const stream = canvas.captureStream(15)
          const ctx = canvas.getContext('2d')!
          const timer = setInterval(() => {
            if (!stream.active) {
              clearInterval(timer)
              document.documentElement.dataset.streamStopped = 'yes'
            } else ctx.drawImage(img, 0, 0, 480, 640)
          }, 65)
          return stream
        },
      },
    })
  }, jpg)
  await page.goto('./#/scan')
  await page.getByText('スキップ').click()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await button('ディフェンス姿勢').click()
  await button('カメラで撮影').click()
  await expect(page.getByText('1人を検出', { exact: true })).toBeVisible({ timeout: 25000 })
  await button('録画開始').click()
  await expect(button('録画停止')).toBeVisible()
  // Collect enough distinct timestamps to calculate time-dependent values.
  await expect(page.getByText(/REC\s+[1-9]\d* 秒/)).toBeVisible()
  await button('録画停止').click()
  await expect(page.locator('html')).toHaveAttribute('data-stream-stopped', 'yes')
  await expect(page.locator('input[type=checkbox]')).not.toBeChecked()
  await page.locator('input[type=checkbox]').check()
  await button('1コマ進む').click()
  await page.getByLabel('再生速度').selectOption('0.25')
  await button('分析を開始').click()
  await expect(page.getByText('腰の上下幅', { exact: true })).toBeVisible({ timeout: 35000 })
  await expect(page.getByText('体幹角度のばらつき')).toBeVisible()
  await page.reload()
  await page.locator('.ps-history>a').first().click()
  await button('元動画').click()
  await button('再生').click()
  await expect
    .poll(() => page.locator('main video').evaluate((el: HTMLVideoElement) => el.currentTime))
    .toBeGreaterThan(0.05)
  expect(external).toEqual([])
})
