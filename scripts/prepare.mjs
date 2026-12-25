import { mkdir, readdir, copyFile, readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
await mkdir('public/wasm', { recursive: true })
const source = 'node_modules/@mediapipe/tasks-vision/wasm/'
for (const file of await readdir(source))
  if (file.startsWith('vision_wasm')) await copyFile(source + file, 'public/wasm/' + file)
const models = {
  lite: '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a',
  full: '5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1',
}
for (const [variant, expected] of Object.entries(models)) {
  const file = `public/models/pose_landmarker_${variant}.task`
  let model
  let downloaded = false
  try {
    model = await readFile(file)
  } catch (error) {
    if (variant !== 'full' || error.code !== 'ENOENT') throw error
    // Build time only. The web app reads the verified copy from its own origin.
    const url =
      'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task'
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(90000) })
        if (!res.ok) throw Error('モデル取得エラー HTTP ' + res.status)
        model = new Uint8Array(await res.arrayBuffer())
        downloaded = true
        break
      } catch (cause) {
        if (attempt === 3) throw cause
        await new Promise((resolve) => setTimeout(resolve, 1000 * attempt))
      }
    }
  }
  if (createHash('sha256').update(model).digest('hex') !== expected)
    throw Error(`モデルのファイルが一致しません（${file}）`)
  if (downloaded) await writeFile(file, model, { flag: 'wx' })
}
await import('./licenses.mjs')
