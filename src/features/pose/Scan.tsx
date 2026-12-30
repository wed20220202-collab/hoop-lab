import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowUpFromLine,
  Camera,
  ChevronRight,
  CircleAlert,
  Crosshair,
  Hand as Palm,
  History,
  ImagePlus,
  LockKeyhole,
  Radio,
  ScanLine,
  Shield,
  Target,
} from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, fmtDate, type Analysis } from '../../database'
import { labelOf, modes, shoot, type Direction, type Hand, type Mode } from './math'
import { inputFile, type Source } from './media'
import CameraView from './Camera'
import Review from './Review'
import Results from './Results'
import './pose.css'

const types = [
  ['shot', 'シュート', Target],
  ['free', 'フリー', Crosshair],
  ['defense', '守備', Shield],
  ['dribble', 'ドリブル', Palm],
  ['jump', 'ジャンプ', ArrowUpFromLine],
] as const
const suggested = (m: Mode): Direction => (m === 'defense' ? 'front' : 'side')
const notes = {
  shot: '構えから腕を伸ばした後まで、1本ずつ撮影します。',
  free: '構えから打ち終わりまで、足元と利き腕を映します。',
  defense: '足先が見えるように、左右に動くスペースも映します。',
  dribble: '手首が体に隠れないように、一定の位置から撮影します。',
  jump: '構えから着地まで、頭上と足元に余白をとります。',
}

// Original schematic guide, never used as an analysis input.
function Guide({ front }: { front: boolean }) {
  const pts = front
    ? [
        [88, 52],
        [130, 52],
        [62, 76],
        [157, 76],
        [32, 66],
        [188, 66],
        [96, 100],
        [124, 100],
        [72, 127],
        [148, 127],
        [56, 166],
        [164, 166],
      ]
    : [
        [91, 65],
        [111, 68],
        [122, 46],
        [140, 64],
        [119, 19],
        [146, 32],
        [82, 111],
        [96, 116],
        [113, 138],
        [132, 134],
        [84, 168],
        [113, 168],
      ]
  return (
    <svg className="ps-guide" aria-hidden="true" viewBox="0 0 220 190" fill="none">
      <path d="M10 34V12H32M188 12h22v22M10 156v22h22m156 0h22v-22" stroke="#67768c" strokeWidth="1.5" />
      <path d="M110 5v176M14 92h192" stroke="#577794" strokeDasharray="3 6" />
      <ellipse cx="110" cy="171" rx="82" ry="10" stroke="#556376" />
      {!front && (
        <g stroke="#0d1119" strokeWidth="1.6">
          <circle cx="134" cy="19" r="13" fill="#ff641f" />
          <path d="M121 19h26M134 6v26m-8-23q11 10 0 20m16-20q-11 10 0 20" />
        </g>
      )}
      <g fill="#354052" stroke="#53637a" strokeWidth="1.5">
        <circle cx={front ? 110 : 97} cy={front ? 32 : 42} r="12" />
        <path
          d={
            front
              ? 'M87 49Q110 42 133 49L127 87L135 105L116 113L109 104L103 113L84 106L93 87Z'
              : 'M88 57L116 63 103 101 115 115 99 132 72 113 80 97Z'
          }
        />
      </g>
      {[
        [0, 2],
        [1, 3],
        [2, 4],
        [3, 5],
        [0, 1],
        [0, 6],
        [1, 7],
        [6, 7],
        [6, 8],
        [7, 9],
        [8, 10],
        [9, 11],
      ].map(([a, b]) => (
        <line
          key={a + '-' + b}
          x1={pts[a][0]}
          y1={pts[a][1]}
          x2={pts[b][0]}
          y2={pts[b][1]}
          stroke={a % 2 ? '#c6ff39' : '#a8b8cc'}
          strokeWidth={a % 2 ? 3 : 2}
        />
      ))}
      {pts.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={3.6} fill={i % 2 ? '#ff7c43' : '#f8fafc'} stroke="#10151d" />
      ))}
    </svg>
  )
}
function formats() {
  const v = document.createElement('video')
  return [
    ['MP4', 'video/mp4'],
    ['MOV', 'video/quicktime'],
    ['WebM', 'video/webm'],
  ]
    .filter(([, mime]) => v.canPlayType(mime))
    .map(([name]) => name)
    .join(' / ')
}

export default function Scan() {
  const [params, setParams] = useSearchParams()
  const id = params.get('id'),
    compare = params.get('compare')
  const history = useLiveQuery(() => db.formAnalyses.orderBy('at').reverse().toArray())
  const profile = useLiveQuery(() => db.profiles.get('me'))
  const [mode, setMode] = useState<Mode>('shot')
  const [dominant, setDominant] = useState<Hand>()
  const [direction, setDirection] = useState<Direction>('side')
  const [source, setSource] = useState<Source>()
  const [result, setResult] = useState<Analysis>()
  const [mirror, setMirror] = useState(false)
  const [camera, setCamera] = useState<'capture' | 'live'>()
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const hand = dominant ?? profile?.hand ?? 'right'
  const record = id ? history?.find((a) => a.id === id) : result
  const close = useCallback((message?: string) => {
    setCamera(undefined)
    setError(message ?? '')
  }, [])
  const reset = useCallback(() => {
    close()
    setResult(undefined)
    setSource(undefined)
    setMirror(false)
    setParams({}, { replace: true })
  }, [close, setParams])
  useEffect(() => {
    window.scrollTo({ top: 0 })
  }, [camera, source, id, result])
  function accept(item: Source, flip = false) {
    close()
    setSource(item)
    setMirror(flip)
  }
  if (record)
    return (
      <Results
        key={record.id}
        analysis={record}
        history={history ?? []}
        compare={compare}
        media={id ? undefined : source?.blob}
        flipped={!id && mirror}
        onReset={reset}
      />
    )
  if (id)
    return (
      <section className="card stack">
        <h1>分析履歴</h1>
        {history ? (
          <>
            <p>記録が見つかりません。</p>
            <button className="btn primary" onClick={reset}>
              新しい分析
            </button>
          </>
        ) : (
          <p>読み込み中</p>
        )}
      </section>
    )
  return (
    <div className="stack ps-root">
      {camera !== 'live' && (
        <div className="ps-between">
          <div>
            <p className="eyebrow">Form scan</p>
            <h1>フォーム分析</h1>
          </div>
          <span className="ps-lock">
            <LockKeyhole size={14} />
            端末内で処理
          </span>
        </div>
      )}
      {camera || source ? (
        <div className="ps-work stack">
          {camera !== 'live' && (
            <div className="ps-summary">
              {modes[mode]}　・　{labelOf(hand)}利き　・　{direction === 'side' ? '真横' : '正面'}
            </div>
          )}
          {source ? (
            <Review
              source={source}
              mirror={mirror}
              opt={{ mode, hand, direction }}
              onReset={reset}
              onResult={(a, f) => {
                setMirror(f)
                setResult(a)
              }}
            />
          ) : (
            <CameraView
              hand={hand}
              mode={mode}
              direction={direction}
              live={camera === 'live'}
              onSource={accept}
              onClose={close}
            />
          )}
        </div>
      ) : (
        <>
          <div className="ps-modes" role="group" aria-label="分析モード">
            {types.map(([key, text, Icon]) => (
              <button
                type="button"
                key={key}
                aria-pressed={mode === key}
                aria-label={modes[key]}
                onClick={() => {
                  setMode(key)
                  setDirection(suggested(key))
                }}
              >
                <Icon size={21} />
                <span>{text}</span>
              </button>
            ))}
          </div>
          <div className="ps-layout">
            <section className="ps-intro">
              <div>
                <p className="eyebrow">
                  <ScanLine size={17} /> Capture guide
                </p>
                <h2>{modes[mode]}</h2>
                <p>{notes[mode]}</p>
              </div>
              <Guide front={direction === 'front'} />
              <ul>
                <li>全身が入る場所にスマホを固定</li>
                <li>周囲の安全を確認し、自分だけを撮影</li>
                <li>
                  {shoot(mode)
                    ? '利き手側の真横からがおすすめ'
                    : mode === 'defense'
                      ? '足幅を見るなら正面からがおすすめ'
                      : '動きが分かる真横からがおすすめ'}
                </li>
              </ul>
            </section>
            <section className="card stack ps-settings">
              <div className="ps-options">
                <div>
                  <h3>利き手</h3>
                  <div className="choices">
                    {(['right', 'left'] as const).map((k) => (
                      <button
                        type="button"
                        key={k}
                        aria-pressed={hand === k}
                        onClick={() => setDominant(k)}
                      >
                        {labelOf(k)}手
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <h3>撮影方向</h3>
                  <div className="choices">
                    {(['side', 'front'] as const).map((k) => (
                      <button
                        type="button"
                        key={k}
                        aria-pressed={direction === k}
                        onClick={() => setDirection(k)}
                      >
                        {k === 'side' ? '真横' : '正面'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <p className="ps-small">
                {direction === 'front'
                  ? '足幅と肩の高低差を計測。膝の曲がりは正面への投影角です。'
                  : '体幹と膝の曲がりを計測。左右の差や足幅は正面で確認できます。'}
              </p>
              {error && (
                <p className="ps-warning" role="alert">
                  <CircleAlert size={18} />
                  {error}
                </p>
              )}
              <div className="ps-source">
                <button
                  type="button"
                  className="btn primary ps-live-start"
                  aria-label="ライブ分析"
                  onClick={() => {
                    setError('')
                    setCamera('live')
                  }}
                >
                  <Radio size={21} /> ライブ分析
                  <span>録画せずに計測</span>
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => {
                    setError('')
                    setCamera('capture')
                  }}
                >
                  <Camera size={20} />
                  カメラで撮影
                </button>
                <button type="button" className="btn secondary" onClick={() => file.current?.click()}>
                  <ImagePlus size={20} />
                  画像・動画を選ぶ
                </button>
                <input
                  type="file"
                  ref={file}
                  hidden
                  aria-label="画像・動画ファイル"
                  accept="image/*,video/*,.mov,.m4v,.webm"
                  onChange={(e) => {
                    const item = e.target.files?.[0]
                    if (!item) return
                    try {
                      accept(inputFile(item))
                    } catch (err) {
                      setError((err as Error).message)
                    }
                    e.target.value = ''
                  }}
                />
              </div>
              <small className="muted">
                JPEG / PNG ・ {formats() || '端末対応の動画'} など
                <br />
                動画は端末の形式・コーデックにより再生できない場合があります。
              </small>
            </section>
          </div>
          {!!history?.length && (
            <section className="card ps-history">
              <div className="ps-between">
                <h2 className="row">
                  <History size={20} />
                  最近の分析
                </h2>
                <Link className="ps-text" to="/profile#history">
                  すべて見る
                  <ChevronRight size={15} />
                </Link>
              </div>
              {history.slice(0, 4).map((a) => (
                <Link key={a.id} to={'/scan?id=' + encodeURIComponent(a.id)}>
                  <span>{modes[a.mode]}</span>
                  <small>{fmtDate(a.at)}</small>
                  <ChevronRight size={17} />
                </Link>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  )
}
