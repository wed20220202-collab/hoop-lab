import { readFile, writeFile, readdir } from 'node:fs/promises'
const packages = JSON.parse(await readFile('package-lock.json', 'utf8')).packages
let out =
  'HOOP LAB · Third-party notices\nHOOP LAB modifies the MediaPipe Tasks Vision module at build time to block network requests other than same-origin GETs. The models and WASM binaries are unchanged.\n'
for (const variant of ['Lite', 'Full']) {
  const model = 'pose_landmarker_' + variant.toLowerCase()
  out += `\nMediaPipe Pose Landmarker ${variant} float16 v1 (Google), unchanged\n`
  out += `https://storage.googleapis.com/mediapipe-models/pose_landmarker/${model}/float16/1/${model}.task\n`
  out += 'Apache License 2.0 (see @mediapipe/tasks-vision below)\n'
}
for (const [dir, pkg] of Object.entries(packages)) {
  if (!dir || (pkg.dev && !/node_modules\/(workbox-|@babel\/runtime)/.test(dir))) continue
  const files = await readdir(dir).catch(() => [])
  const docs = files.filter((f) => /^(license|notice|copyright|ofl)([-.].*)?$/i.test(f))
  out += '\n\n' + dir.split('node_modules/').at(-1) + ' ' + pkg.version + ' · ' + pkg.license + '\n'
  for (const name of docs) out += '\n' + (await readFile(dir + '/' + name, 'utf8').catch(() => ''))
}
await writeFile('public/licenses.txt', out)
