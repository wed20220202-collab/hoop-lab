import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
async function ready(page: Page) {
  await page.goto('./')
  await page.getByText('スキップ').click()
  await expect(page.getByText('今日の練習を始める')).toBeVisible()
}
const route = async (page: Page, name: string) => {
  await page.goto('./#/' + name)
  await expect(page.locator('main h1').first()).toBeVisible()
}
async function fit(p: Page) {
  await p.evaluate(() => document.fonts.ready)
  await expect
    .poll(() => p.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(1)
}
async function restoreBackup(p: Page, raw: Buffer) {
  // Download can finish before the UI unlocks. Use the same button as a user.
  const [chooser] = await Promise.all([
    p.waitForEvent('filechooser'),
    p.getByRole('button', { name: 'JSONから復元', exact: true }).click(),
  ])
  await chooser.setFiles({ name: 'backup.json', mimeType: 'application/json', buffer: raw })
}
test('登録・再読み込み・テーマ・レベル・JSON書出しと復元', async ({ page: p }) => {
  await p.goto('./')
  await p.getByPlaceholder('例：ハル').fill('テスト選手')
  await p.locator('select').nth(0).selectOption('高校1年')
  await p.locator('select').nth(1).selectOption('1〜2年')
  await p.getByRole('button', { name: '次へ' }).click()
  await p.getByText('PG', { exact: true }).click()
  await p.getByText('左手', { exact: true }).click()
  await p.getByRole('button', { name: '次へ' }).click()
  await p.getByText('15分', { exact: true }).click()
  await p.getByRole('button', { name: 'はじめる' }).click()
  await p.getByText('休養日を記録').click()
  await expect(p.getByText('休養を記録済み')).toBeVisible()
  await p.reload()
  await expect(p.locator('h1')).toContainText('テスト選手')
  await route(p, 'profile')
  await expect(p.getByText(/PG ・ 左利き/)).toBeVisible()
  await route(p, 'settings')
  await p.getByRole('button', { name: 'ライト' }).click()
  await expect(p.locator('html')).toHaveAttribute('data-theme', 'light')
  const downloading = p.waitForEvent('download')
  await p.getByText('JSONを書き出す').click()
  const download = await downloading
  const raw = await readFile(await download.path())
  expect(JSON.parse(raw.toString()).data.missions.length).toBeGreaterThan(0)
  p.on('dialog', (d) => d.accept())
  await p.getByText('全データを削除').click()
  await p.getByText('スキップ').click()
  await route(p, 'settings')
  await restoreBackup(p, raw)
  await expect(p.getByRole('heading', { name: 'テスト選手' })).toBeVisible()
})
test('権限拒否・非搭載・無効な動画を処理', async ({ page: p }) => {
  await p.addInitScript(() => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          throw new DOMException('denied', 'NotAllowedError')
        },
      },
    })
  })
  await ready(p)
  await route(p, 'scan')
  await p.getByText('カメラで撮影').click()
  await expect(p.getByRole('alert')).toContainText('許可')
  await p.evaluate(() =>
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined }),
  )
  await p.getByText('カメラで撮影').click()
  await expect(p.getByRole('alert')).toContainText('カメラを利用できません')
  await p
    .locator('input[type=file]')
    .setInputFiles({ name: 'broken.mp4', mimeType: 'video/mp4', buffer: Buffer.from('invalid video') })
  await expect(p.getByRole('alert')).toContainText('動画を開けません', { timeout: 16000 })
})
test('サブパス・オフラインで実画像を分析、再読込、JSONを復元', async ({
  page: p,
  context,
  browserName,
}) => {
  const outgoing: string[] = []
  context.on('request', (r) => {
    if (r.method() !== 'GET' || r.url().startsWith('https://')) outgoing.push(r.url())
  })
  await ready(p)
  const manifest = await (await p.request.get('./manifest.webmanifest')).json()
  expect(manifest.scope).toBe('/hoop-lab/')
  expect(manifest.start_url).toBe(manifest.scope)
  if (browserName === 'chromium') {
    await p.evaluate(async () => {
      await navigator.serviceWorker.ready
    })
    await p.waitForFunction(() => navigator.serviceWorker.controller !== null)
    await context.setOffline(true)
    await p.reload()
    await expect(p.getByText(/オフライン・/)).toBeVisible()
  }
  await route(p, 'scan')
  await p.getByRole('button', { name: 'ディフェンス姿勢' }).click()
  await p.locator('input[type=file]').setInputFiles('tests/defense.jpg')
  await p.getByText('分析を開始').click()
  await expect(p.getByRole('heading', { name: '分析結果' })).toBeVisible({ timeout: 32000 })
  await expect(p.locator('main')).toContainText('左膝')
  await expect(p.locator('main')).toContainText('右膝')
  await expect(p.locator('main canvas').first()).toBeVisible()
  await fit(p)
  await route(p, 'profile')
  await p.locator('#history a').first().click()
  await p.reload()
  await expect(p.locator('main')).toContainText('元の映像は保存されていません')
  await route(p, 'settings')
  const downloading = p.waitForEvent('download')
  await p.getByText('JSONを書き出す').click()
  const raw = await readFile(await (await downloading).path())
  const record = JSON.parse(raw.toString()).data.formAnalyses[0]
  expect(record.metrics.leftKnee).toBeGreaterThan(0)
  expect(record.metrics.leftKnee).toBeLessThanOrEqual(180)
  expect(record.detail.frames[0].p.length).toBe(33)
  expect(record.detail.frames[0].p[0].visibility).toBe(0)
  expect(record.video).toBeUndefined()
  p.on('dialog', (d) => d.accept())
  await restoreBackup(p, raw)
  await expect(p.locator('#history a').first()).toBeVisible()
  expect(outgoing).toEqual([])
  if (browserName === 'chromium') {
    for (const url of [
      'offline',
      'training',
      'shots',
      'learn',
      'learn/quiz',
      'learn/tactics',
      'learn/games',
    ]) {
      await p.goto('./#/' + url)
      await p.reload()
      await expect(p.locator('main')).toBeVisible()
      await expect(p.locator('main')).not.toContainText('読み込み中')
    }
  }
})
test('全5サイズ・主要画面で横スクロールなし', async ({ page: p }) => {
  test.setTimeout(120000)
  const errors: string[] = []
  p.on('pageerror', (e) => errors.push(e.message))
  for (const [width, height] of [
    [375, 667],
    [390, 844],
    [430, 932],
    [768, 1024],
    [1440, 900],
  ]) {
    await p.setViewportSize({ width, height })
    if (width === 375) {
      await p.goto('./')
      await p.getByText('スキップ').waitFor()
      await fit(p)
      await p.getByText('スキップ').click()
    }
    for (const path of ['', 'profile', 'settings', 'scan', 'training', 'learn', 'shots']) {
      await route(p, path)
      await p.waitForTimeout(200)
      await fit(p)
    }
  }
  expect(errors).toEqual([])
})
