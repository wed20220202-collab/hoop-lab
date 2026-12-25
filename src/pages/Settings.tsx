import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  ChevronRight,
  Database,
  Download,
  Moon,
  Settings,
  Sun,
  Trash2,
  Upload,
  UserRound,
  ShieldCheck,
  HardDrive,
} from 'lucide-react'
import { Registration } from '../components/Registration'
import { endpoint } from '../components/Coach'
import { coachVersion } from '../coachFacts'
import {
  db,
  defaults,
  duration,
  fmtDate,
  storageError,
  toast,
  type Entry,
  type Settings as Prefs,
} from '../database'
import { csv, download, makeBackup, parseBackup, restore, wipe } from '../database/transfer'
import { modes } from '../features/pose/math'
import './profile.css'
const tables = {
  trainingSessions: '練習',
  formAnalyses: 'フォーム分析',
  shotRecords: 'シュート',
  quizResults: 'クイズ',
  reactionRecords: '反応時間',
  gameResults: 'ゲーム',
  tactics: '戦術',
  aiFeedback: 'AI回答',
}
type TableKey = keyof typeof tables
function recordText(table: TableKey, row: any): string {
  switch (table) {
    case 'trainingSessions':
      return row.name + ' ・ ' + duration(row.seconds)
    case 'formAnalyses':
      return modes[row.mode as keyof typeof modes] + (row.video ? '（動画あり）' : '')
    case 'shotRecords':
      return row.type + ' ・ ' + row.area + ' ・ ' + (row.made ? '成功' : '失敗')
    case 'quizResults':
      return row.category + ' ・ ' + (row.correct ? '正解' : '不正解')
    case 'gameResults':
    case 'reactionRecords':
      return (
        row.game + ' ・ ' + row.level + ' ・ ' + row.score + (table === 'reactionRecords' ? ' ms' : '')
      )
    case 'tactics':
      return row.name
    case 'aiFeedback':
      return row.key?.startsWith(coachVersion)
        ? row.feedback.nextGoal
        : '旧版のAI回答（現在は使用しません）'
  }
}
function Records() {
  const [table, choose] = useState<TableKey>('trainingSessions'),
    [limit, more] = useState(10)
  const items = useLiveQuery(
    () =>
      db
        .table<Entry>(table)
        .orderBy('at')
        .reverse()
        .limit(limit + 1)
        .toArray(),
    [table, limit],
  )
  async function remove(id: string) {
    if (
      !window.confirm(
        'この記録を削除しますか？ 関連する保存動画とAI回答も削除します。XPと実績は残ります。',
      )
    )
      return
    try {
      await db.transaction('rw', [db.table(table), db.aiFeedback], async () => {
        await db.table(table).delete(id)
        if (table === 'formAnalyses') await db.aiFeedback.delete(id)
      })
      toast('記録を削除しました')
    } catch (e) {
      storageError(e)
    }
  }
  return (
    <section className="card stack">
      <h2>個別の履歴を管理</h2>
      <select
        aria-label="履歴の種類"
        value={table}
        onChange={(e) => {
          choose(e.target.value as TableKey)
          more(10)
        }}
      >
        {Object.entries(tables).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <div>
        {!items?.length && <p>記録はありません。</p>}
        {items?.slice(0, limit).map((row) => (
          <div className="data-entry" key={row.id}>
            <div>
              <b>{recordText(table, row)}</b>
              <small>{fmtDate(row.at)}</small>
            </div>
            <button className="danger" aria-label="この記録を削除" onClick={() => remove(row.id)}>
              <Trash2 size={19} />
            </button>
          </div>
        ))}
      </div>
      {items && items.length > limit && (
        <button className="btn" onClick={() => more(limit + 20)}>
          さらに表示
        </button>
      )}
    </section>
  )
}
export default function SettingsPage() {
  const settings = useLiveQuery(async () => (await db.settings.get('app')) ?? defaults)
  const profile = useLiveQuery(() => db.profiles.get('me'))
  const videos = useLiveQuery(() => db.formAnalyses.filter((x) => !!x.video).count())
  const [editing, edit] = useState(false),
    [busy, lock] = useState(false)
  const [space, size] = useState<number>()
  const select = useRef<HTMLInputElement>(null)
  const nav = useNavigate(),
    { hash } = useLocation()
  useEffect(() => {
    if (hash === '#data' && settings) document.getElementById('data')?.scrollIntoView()
  }, [hash, !!settings, !!profile])
  useEffect(() => {
    navigator.storage
      ?.estimate?.()
      .then((x) => size(x.usage))
      .catch(() => {})
  }, [videos, busy])
  if (!settings || !profile) return null
  async function update(p: Partial<Prefs>) {
    try {
      await db.settings.put({ ...defaults, ...settings, ...p })
    } catch (e) {
      storageError(e)
    }
  }
  async function action(run: () => Promise<void>) {
    if (busy) return
    lock(true)
    try {
      await run()
    } catch (e) {
      storageError(e)
    } finally {
      lock(false)
    }
  }
  async function load(file: File) {
    if (file.size > 100 * 1024 * 1024) {
      toast('100MB以下のJSONを選択してください。')
      return
    }
    let data: ReturnType<typeof parseBackup>
    try {
      data = parseBackup(await file.text())
    } catch {
      toast('このバックアップは形式が異なるか、破損しています。')
      return
    }
    if (
      !confirm(
        '「' +
          data.profiles[0].nickname +
          '」のバックアップで端末内の全データを置き換えますか？ 現在の保存動画や実行中の練習も消えます。AI設定はオフに戻ります。',
      )
    )
      return
    await restore(data)
    toast('復元しました')
    nav('/profile')
  }
  async function removeVideos() {
    if (!confirm('保存した動画をすべて削除しますか？ 骨格の数値と分析結果は残ります。')) return
    await db.formAnalyses.toCollection().modify((x) => {
      delete x.video
    })
    toast('保存動画を削除しました')
  }
  async function erase() {
    if (
      !confirm(
        'この端末のHOOP LABのすべての記録、プロフィール、動画、設定を削除しますか？ この操作は取り消せません。',
      )
    )
      return
    await wipe()
    nav('/', { replace: true })
    toast('端末内の記録を削除しました')
  }
  if (editing)
    return (
      <div className="stack prefs">
        <h1>プロフィール編集</h1>
        <Registration profile={profile} onDone={() => edit(false)} />
      </div>
    )
  return (
    <div className="stack prefs">
      <div className="row justify-between">
        <div>
          <p className="eyebrow">Settings</p>
          <h1>設定</h1>
        </div>
        <button className="btn" onClick={() => nav('/profile')}>
          <ArrowLeft size={17} />
          プロフィール
        </button>
      </div>
      <section className="card stack">
        <h2 className="headline">
          <Settings />
          プロフィールと表示
        </h2>
        <button
          className="btn justify-between"
          onClick={() => {
            edit(true)
            window.scrollTo(0, 0)
          }}
        >
          <UserRound size={19} />
          プロフィールを編集
          <ChevronRight size={18} />
        </button>
        <div className="row justify-between">
          表示テーマ
          <div className="seg">
            <button
              className="inline-flex gap-1 items-center"
              onClick={() => update({ theme: 'dark' })}
              aria-pressed={settings.theme === 'dark'}
            >
              <Moon size={16} />
              ダーク
            </button>
            <button
              className="inline-flex gap-1 items-center"
              onClick={() => update({ theme: 'light' })}
              aria-pressed={settings.theme === 'light'}
            >
              <Sun size={16} />
              ライト
            </button>
          </div>
        </div>
      </section>
      <section className="card stack">
        <h2 className="headline">
          <ShieldCheck />
          外部AIコーチ
        </h2>
        <p>
          角度と前回との差は端末で計算します。分析結果で送信ボタンを押すと、分析モード・利き手・角度やタイミングの数値・検出信頼度・前回との差をCloudflareに送信します。
          比較する骨格に不確かな点がある場合は、そのことを示す印も送信します。
        </p>
        <p>
          Cloudflare上のプログラムが計測値から判定した結果をGroqに渡します。AIが結果の見方を説明し、練習メニューを提案します。画像、動画、骨格座標、ニックネームは送りません。
        </p>
        <p>
          通信時にCloudflareがIPアドレスを扱います。生成AIには誤りがあり得ます。学校や保護者のルールを確認して利用してください。
        </p>
        <label className="prefCheck">
          <input
            type="checkbox"
            checked={settings.ai}
            onChange={(e) => update({ ai: e.target.checked })}
          />
          数値の送信に同意し、外部AIを有効にする
        </label>
        <p>
          {endpoint
            ? '接続先　' + endpoint
            : 'API未設定のため、現在はローカルアドバイスのみ利用できます。'}
        </p>
      </section>
      <section className="card stack" id="data">
        <h2 className="headline">
          <Database />
          バックアップと復元
        </h2>
        <p>
          練習記録と分析結果はこのブラウザに保存されます。データの消去や機種変更に備えて、JSONを安全な場所に保管してください。
        </p>
        <p>
          JSONはプロフィール・骨格座標・履歴を含みます。保存動画と進行中のタイマーは含みません。CSVは練習・分析・シュートの集計用です。
        </p>
        <div className="row">
          {(['json', 'csv'] as const).map((format) => (
            <button
              key={format}
              disabled={busy}
              className="btn secondary"
              onClick={() =>
                action(async () => download(await (format === 'json' ? makeBackup() : csv()), format))
              }
            >
              <Download size={17} />
              {format.toUpperCase()}を書き出す
            </button>
          ))}
        </div>
        <input
          ref={select}
          hidden
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void action(() => load(f))
          }}
        />
        <button className="btn" disabled={busy} onClick={() => select.current?.click()}>
          <Upload size={17} />
          JSONから復元
        </button>
      </section>
      <Records />
      <section className="card stack">
        <h2 className="headline">
          <HardDrive />
          保存領域
        </h2>
        <p>
          保存動画 {videos ?? 0}件　
          {space != null && 'サイトの使用量 約' + (space / 1048576).toFixed(1) + ' MB'}
        </p>
        <button className="btn" disabled={!videos || busy} onClick={() => action(removeVideos)}>
          保存動画だけを削除
        </button>
        <button className="btn danger" disabled={busy} onClick={() => action(erase)}>
          <Trash2 size={17} />
          全データを削除
        </button>
        <button className="btn" onClick={() => nav('/offline')}>
          オフラインの準備状況を確認
        </button>
        <a href={import.meta.env.BASE_URL + 'licenses.txt'} className="underline muted text-sm">
          オープンソースライセンス
        </a>
      </section>
    </div>
  )
}
