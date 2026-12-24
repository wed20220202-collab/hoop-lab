import { useState, type FormEvent } from 'react'
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Check,
  LockKeyhole,
  UserRound,
  ChevronDown,
  Clock3,
} from 'lucide-react'
import { db, guest, type Profile, storageError } from '../database'
import { motion } from 'motion/react'
import { categories } from '../features/training/categories'
export function Brand() {
  return (
    <div className="brand">
      <img src={import.meta.env.BASE_URL + 'icons/logo.svg'} alt="" />
      <span>
        HOOP <b>LAB</b>
      </span>
    </div>
  )
}
export const goals = [
  '3ポイント成功率を上げたい',
  'フリースローを安定させたい',
  'ディフェンスを強化したい',
  'ドリブルを上達させたい',
  '試合での判断力を高めたい',
]
export function Registration({ profile, onDone }: { profile?: Profile; onDone?: () => void }) {
  const [data, set] = useState(profile || { ...guest, nickname: '' })
  const [step, go] = useState(0)
  function patch(p: Partial<Profile>) {
    set({ ...data, ...p })
  }
  async function save(value: Profile) {
    try {
      await db.profiles.put(value)
      onDone?.()
      window.scrollTo(0, 0)
    } catch (e) {
      storageError(e)
    }
  }
  function advance(e: FormEvent) {
    e.preventDefault()
    if (!data.nickname.trim()) {
      go(0)
      return
    }
    if (step === 2) void save({ ...data, nickname: data.nickname.trim() })
    else go(step + 1)
  }
  function select(
    field: 'grade' | 'strength' | 'weakness' | 'experience' | 'goal',
    title: string,
    options: readonly string[],
    placeholder = '選択してください',
  ) {
    return (
      <label className="setup-field">
        {title}
        {field === 'grade' && <small>任意</small>}
        <div className="control">
          <select
            className={['', '未設定'].includes(data[field]) ? 'dim' : ''}
            value={data[field]}
            onChange={(e) => patch({ [field]: e.target.value })}
          >
            <option value={field === 'grade' ? '' : '未設定'}>{placeholder}</option>
            {options.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          <ChevronDown size={18} />
        </div>
      </label>
    )
  }
  function choices(field: 'position' | 'hand' | 'minutes', title: string, items: (string | number)[]) {
    return (
      <fieldset className="setup-field">
        <legend>{title}</legend>
        <div className="choices">
          {items.map((x) => (
            <button
              type="button"
              key={x}
              aria-pressed={data[field] === x}
              onClick={() => patch({ [field]: x })}
            >
              {x === 'right' ? '右手' : x === 'left' ? '左手' : x + (typeof x === 'number' ? '分' : '')}
            </button>
          ))}
        </div>
      </fieldset>
    )
  }
  const fields = (
    <form className="registration" onSubmit={advance}>
      <div className="stepper">
        <div className="stepbars">
          {[0, 1, 2].map((i) => (
            <span key={i} className={step >= i ? 'filled' : ''} />
          ))}
        </div>
        <div className="stepnum">
          <b>0{step + 1}</b> / 03
        </div>
      </div>
      <motion.div
        key={step}
        initial={{ opacity: 0, x: 9 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.2 }}
      >
        <h1>{['基本情報を入力', 'プレースタイルを設定', '目標を決めよう'][step]}</h1>
        <p className="muted setup-intro">
          {
            [
              'まずは、あなたのことを教えてください。',
              '自分に近い項目を選んでください。',
              '今いちばん伸ばしたいことは何ですか？',
            ][step]
          }
        </p>
        {step === 0 ? (
          <>
            <label className="setup-field">
              ニックネーム
              <div className="control">
                <UserRound size={19} />
                <input
                  autoComplete="off"
                  maxLength={16}
                  pattern=".*\S.*"
                  required
                  placeholder="例：ハル"
                  value={data.nickname}
                  onChange={(e) => patch({ nickname: e.target.value })}
                />
              </div>
            </label>
            {select('grade', '学年', [
              '中学1年',
              '中学2年',
              '中学3年',
              '高校1年',
              '高校2年',
              '高校3年',
              '大学1年',
              '大学2年',
              '大学3年',
              '大学4年',
              'その他',
            ])}
            {select('experience', 'バスケ経験年数', [
              'これから始める',
              '1年未満',
              '1〜2年',
              '3〜5年',
              '6〜9年',
              '10年以上',
            ])}
          </>
        ) : step === 1 ? (
          <>
            {choices('position', 'ポジション', ['PG', 'SG', 'SF', 'PF', 'C', '未定'])}
            {choices('hand', '利き手', ['right', 'left'])}
            <div className="field-pair">
              {select('strength', '得意分野', categories, '未設定')}
              {select('weakness', '苦手分野', categories, '未設定')}
            </div>
          </>
        ) : (
          <>
            {select('goal', '目標', goals)}
            {choices('minutes', '1日に練習できる時間', [5, 10, 15, 30, 60])}
            <div className="muted row" style={{ marginTop: 20 }}>
              <Clock3 size={18} />
              体調に合わせて、休養日も記録できます。
            </div>
          </>
        )}
      </motion.div>
      <div className="setup-buttons">
        {(step > 0 || profile) && (
          <button
            type="button"
            className="btn secondary"
            onClick={() => (step ? go(step - 1) : onDone?.())}
          >
            <ChevronLeft size={18} />
            戻る
          </button>
        )}
        <button type="submit" className="btn primary">
          {step < 2 ? '次へ' : profile ? '保存する' : 'はじめる'}
          {step < 2 ? <ArrowRight size={20} /> : <Check size={20} />}
        </button>
      </div>
      <p className="secure">
        <LockKeyhole size={14} />
        登録情報はこの端末内にのみ保存されます
      </p>
    </form>
  )
  if (profile) return <section className="card edit-card">{fields}</section>
  return (
    <div className="welcome">
      <div className="cover">
        <div className="cover-photo" />
        <Brand />
        <div className="cover-text">
          <div className="sport">
            <i />
            SPORT <b>×</b> TECH
          </div>
          <h2>
            バスケを科学する<span>。</span>
          </h2>
          <p>一人ひとりのスマホに、専属のAIコーチを。</p>
        </div>
      </div>
      <div className="setup-pane">
        <button className="skip" onClick={() => save(guest)}>
          スキップ
          <ChevronRight size={16} />
        </button>
        {fields}
      </div>
    </div>
  )
}
