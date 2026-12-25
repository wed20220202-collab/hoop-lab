import { expect, test } from '@playwright/test'

test.use({ serviceWorkers: 'block' })

test('外部AIは同意と送信操作が必要。上限時も端末内の助言を表示', async ({ page, context, baseURL }) => {
  const posts: unknown[] = []
  const headers = {
    'Access-Control-Allow-Origin': new URL(baseURL!).origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  }
  // Never contact an external service during this test, even in a production build.
  await context.route('**/*', (route) => {
    const req = route.request()
    const url = new URL(req.url())
    if (url.pathname === '/api/coach') {
      if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
      if (req.method() === 'POST') {
        posts.push(req.postDataJSON())
        if (posts.length === 1)
          return route.fulfill({ status: 429, headers, json: { error: 'local_advice' } })
        if (posts.length === 3)
          return route.fulfill({
            status: 429,
            headers: {
              ...headers,
              'Access-Control-Expose-Headers': 'X-Coach-Error, Retry-After',
              'X-Coach-Error': 'provider_429',
              'Retry-After': '2',
            },
            json: { error: 'local_advice' },
          })
        return route.fulfill({
          status: 502,
          headers: {
            ...headers,
            'Access-Control-Expose-Headers': 'X-Coach-Error, X-Coach-Request-Id',
            'X-Coach-Error': 'provider_503',
            'X-Coach-Request-Id': 'abcdef12',
          },
          json: { error: 'local_advice' },
        })
      }
    }
    return url.origin === headers['Access-Control-Allow-Origin'] && req.method() === 'GET'
      ? route.continue()
      : route.abort()
  })
  await page.goto('./#/settings')
  await page.getByText('スキップ', { exact: true }).click()
  const consent = page.getByRole('checkbox', { name: /外部AIを有効にする/ })
  await expect(consent).not.toBeChecked()
  const configured = page.getByText(/^接続先/)
  if (process.env.VITE_API_BASE_URL) {
    await expect(configured).toContainText(process.env.VITE_API_BASE_URL.replace(/\/+$/, ''))
  }
  test.skip(!(await configured.isVisible()), '外部AI未設定のビルド')
  await page.goto('./#/scan')
  await page.getByRole('button', { name: 'ディフェンス姿勢' }).click()
  await page.locator('input[type=file]').setInputFiles('tests/defense.jpg')
  await page.getByText('分析を開始', { exact: true }).click()
  const send = page.getByRole('button', { name: '数値を送信してアドバイスを受ける' })
  await expect(page.getByText('外部AIはオフ', { exact: false })).toBeVisible({ timeout: 32000 })
  const calculated = page.locator('.coach-facts')
  await expect(calculated).toContainText('鉛直')
  await expect(calculated).toContainText('水平')
  await expect(calculated).toContainText('左右差')
  const before = await calculated.innerText()
  await expect(send).toHaveCount(0)
  await page.getByText('AI利用設定').click()
  await consent.click()
  await expect(consent).toBeChecked()
  await page.goto('./#/profile')
  await page.locator('#history a').first().click()
  await page.getByText('送信データを確認').click()
  expect(posts).toHaveLength(0)
  await send.click()
  await expect(page.getByText(/利用上限に達しました/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'ローカルアドバイス' })).toBeVisible()
  await expect(send).toBeEnabled()
  expect(await calculated.innerText()).toBe(before)
  expect(posts).toHaveLength(1)
  expect(posts[0]).toEqual({
    mode: 'defense',
    hand: expect.stringMatching(/^(left|right)$/),
    confidence: expect.any(Number),
    metrics: {
      leftKnee: expect.any(Number),
      rightKnee: expect.any(Number),
      trunk: expect.any(Number),
      shoulder: expect.any(Number),
    },
    differences: {},
  })
  await send.click()
  await expect(page.getByText(/診断コード 502 \/ provider_503 \/ abcdef12/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'ローカルアドバイス' })).toBeVisible()
  await expect(send).toBeEnabled()
  expect(await calculated.innerText()).toBe(before)
  expect(posts).toHaveLength(2)
  await send.click()
  await expect(page.getByText(/再送の目安は.*自動では送信しません/)).toBeVisible()
  await expect(send).toBeDisabled()
  await expect(send).toBeEnabled({ timeout: 6000 })
  await expect(page.getByText(/再送の目安は/)).toHaveCount(0)
  expect(posts).toHaveLength(3)
  expect(await calculated.innerText()).toBe(before)
})
