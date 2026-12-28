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
  // Duplicate the local recording so both panes have exactly the same time range.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('HoopLab')
        open.onerror = () => reject(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('formAnalyses', 'readwrite')
          const store = tx.objectStore('formAnalyses')
          const read = store.getAll()
          read.onsuccess = () => {
            const [current] = read.result
            store.add({ ...current, id: 'previous', at: current.at - 1000 })
          }
          tx.oncomplete = () => resolve()
          tx.onabort = () => reject(tx.error)
          db.close()
        }
      }),
  )
  await page.reload()
  await page.locator('.ps-history>a').first().click()
  await button('左右並列').click()
  const videos = page.locator('.ps-pane video')
  await expect(videos).toHaveCount(2)
  const positions = () =>
    videos.evaluateAll((nodes: HTMLVideoElement[]) =>
      nodes.map((v) => (v.readyState >= 2 && !v.seeking ? v.currentTime : -1)),
    )
  await page.getByLabel('再生位置').press('Home')
  await expect.poll(positions).toEqual([0, 0])
  await button('1コマ進む').click()
  await expect.poll(positions).toEqual([expect.closeTo(1 / 30, 4), expect.closeTo(1 / 30, 4)])
  await button('元動画').click()
  await button('再生').click()
  await expect
    .poll(() => page.locator('main video').evaluate((el: HTMLVideoElement) => el.currentTime))
    .toBeGreaterThan(0.05)
  expect(external).toEqual([])
})
