import { mkdir, readdir, copyFile, readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
await mkdir('public/wasm', { recursive: true })
const source = 'node_modules/@mediapipe/tasks-vision/wasm/'
for (const file of await readdir(source))
  if (file.startsWith('vision_wasm')) await copyFile(source + file, 'public/wasm/' + file)
const model = await readFile('public/models/pose_landmarker_lite.task')
if (
  createHash('sha256').update(model).digest('hex') !==
  '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a'
)
  throw Error('モデルを確認してください')
await import('./licenses.mjs')
