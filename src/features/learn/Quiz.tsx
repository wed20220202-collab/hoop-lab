import { useLayoutEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  ArrowLeft,
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Check,
  ChevronRight,
  ClipboardList,
  Compass,
  ExternalLink,
  Fingerprint,
  Flag,
  Lightbulb,
  Route,
  RotateCcw,
  Shield,
  Users,
  X,
} from 'lucide-react'
import { award, db, storageError, type QuizResult } from '../../database'
import { type Question, categories, difficulties, latestResults, questions } from './questions'
import { shuffled } from './gameLogic'
import { Ball, Court, Dot } from './Court'

const icons = [BookOpen, Flag, ClipboardList, Route, Shield, Fingerprint, Compass, Users]
type QuizSet = { list: Question[]; name: string; review: boolean }
function Diagram({
  item,
  chosen,
  choose,
}: {
  item: Question
  chosen: number | null
  choose: (i: number) => void
}) {
  const scene = item.situation!
  const { ball, red, blue, targets, type } = scene
  const defend = type === 'defend'
  const [x, y] = ball
  const [tx, ty] = targets[item.correct]
  const [sx, sy] = defend ? red.at(-1)! : ball
  const keep = sx === tx && sy === ty
  return (
    <div>
      <Court label={defend ? '赤い守備の移動先を選択' : '次に攻める青い選手を選択'}>
        {chosen !== null && (
          <line
            x1={sx}
            y1={sy}
            x2={keep ? 160 : tx}
            y2={keep ? 39 : ty}
            stroke="#c6ff39"
            strokeWidth="2.5"
            strokeDasharray="7 5"
          />
        )}
        {blue.map((p, i) => (
          <Dot point={p} key={i} team="blue" />
        ))}
        {red.map((p, i) => (
          <Dot point={p} key={i} team="red" label={defend && i === red.length - 1 ? '自' : ''} />
        ))}
        {!targets.some(([px, py]) => x === px && y === py) && <Dot point={ball} team="blue" />}
        {targets.map((target, i) => (
          <Dot
            point={target}
            key={i}
            size={19}
            label={'ABC'[i]}
            title={item.choices[i]}
            team={chosen !== null && i === item.correct ? 'success' : defend ? 'target' : 'blue'}
            choose={chosen === null ? () => choose(i) : undefined}
          />
        ))}
        <g pointerEvents="none">
          <Ball point={[x + 16, y - 12]} />
        </g>
      </Court>
      <p className="hliq-caption">
        {defend ? '「自」があなた。移動先の文字をタップ' : '青が攻撃、赤い×が守備。選手をタップ'}
      </p>
    </div>
  )
}
function QuizRun({
  set,
  leave,
  retry,
}: {
  set: QuizSet
  leave: () => void
  retry: (next: QuizSet) => void
}) {
  const [answers, setAnswers] = useState<number[]>([])
  const [step, setStep] = useState(0)
  const [saved, setSaved] = useState(false)
  const lock = useRef(false)
  const feedback = useRef<HTMLDivElement>(null)
  const q = set.list[step]
  const chosen = answers[step] ?? null
  useLayoutEffect(() => {
    if (chosen === null || !feedback.current) return
    const rect = feedback.current.getBoundingClientRect()
    const bottom = window.innerHeight - (window.innerWidth < 1024 ? 114 : 24)
    if (rect.bottom > bottom)
      window.scrollBy(0, Math.max(0, Math.min(rect.top - 85, rect.bottom - bottom)))
  }, [chosen])
  const misses = set.list.filter((item, i) => answers[i] !== item.correct)
  const correct = set.list.length - misses.length
  const done = step === set.list.length
  async function choose(i: number) {
    if (lock.current) return
    lock.current = true
    setAnswers((current) => [...current, i])
    const item: QuizResult = {
      id: crypto.randomUUID(),
      questionId: q.id,
      at: Date.now(),
      category: q.category,
      correct: i === q.correct,
      review: set.review,
    }
    try {
      await db.quizResults.add(item)
      await award(item.review ? 'review' : 'quiz')
    } catch (e) {
      storageError(e)
    } finally {
      setSaved(true)
    }
  }
  function next() {
    setStep((n) => n + 1)
    setSaved(false)
    lock.current = false
    window.scrollTo(0, 0)
  }
  if (done)
    return (
      <section className="card hliq-end hliq-quizResult stack">
        <div>
          <p className="eyebrow">SESSION COMPLETE</p>
          <h2>{set.name}</h2>
        </div>
        <div className="hliq-display">
          {correct}
          <small> / {set.list.length}</small>
        </div>
        <p>{misses.length ? '間違えた問題をもう一度解いてみよう。' : '全問クリア！'}</p>
        {misses.length > 0 && (
          <button
            className="btn primary"
            onClick={() => retry({ name: '復習', list: misses, review: true })}
          >
            <RotateCcw size={18} />
            間違えた{misses.length}問を復習する
          </button>
        )}
        <button className={'btn ' + (misses.length ? 'secondary' : 'primary')} onClick={leave}>
          問題一覧に戻る
        </button>
      </section>
    )
  const isHit = chosen === q.correct
  const binary = q.choices[0] === '○'
  return (
    <div className="stack hliq-test">
      <div className="hliq-between">
        <button className="hliq-back" onClick={leave}>
          <ArrowLeft size={17} />
          問題一覧
        </button>
        <strong>
          {set.name}　{step + 1} / {set.list.length}
        </strong>
      </div>
      <progress value={step + 1} max={set.list.length} />
      <article className="card stack">
        <div className="hliq-between">
          <span className="eyebrow">Q{String(step + 1).padStart(2, '0')}</span>
          <span className="hliq-label">
            {q.category} ・ {difficulties[q.level]}
          </span>
        </div>
        <h2 className="hliq-question">{q.ask}</h2>
        <div className={q.situation ? 'hliq-interactive' : 'stack'}>
          {q.situation && <Diagram item={q} chosen={chosen} choose={choose} />}
          <div className="stack">
            <div className={'hliq-choices ' + (binary ? 'hliq-binary' : '')}>
              {q.choices.map((option, i) => {
                const checked = chosen !== null && i === q.correct
                return (
                  <button
                    key={i}
                    className={
                      'hliq-choice ' + (checked ? 'hliq-correct' : chosen === i ? 'hliq-missed' : '')
                    }
                    disabled={chosen !== null}
                    onClick={() => choose(i)}
                  >
                    {!binary && !q.situation && <span>{'ABCD'[i]}</span>}
                    {option}
                    {checked ? <Check size={18} /> : chosen === i ? <X size={18} /> : null}
                  </button>
                )
              })}
            </div>
            {chosen !== null && (
              <div className="stack hliq-explanation" ref={feedback}>
                <div role="status" className="hliq-comment">
                  <strong className="row">
                    {isHit ? (
                      <>
                        <BadgeCheck size={20} />
                        {q.recommended ? 'おすすめの判断！' : '正解！'}
                      </>
                    ) : (
                      <>
                        <Lightbulb size={20} />
                        {q.recommended ? 'おすすめの選択' : '正解'}は「{q.choices[q.correct]}」
                      </>
                    )}
                  </strong>
                  <p>{q.reasons[q.correct]}</p>
                  {!isHit && (
                    <p>
                      <b>今回の選択</b>　{q.reasons[chosen]}
                    </p>
                  )}
                </div>
                {q.choices.length > 2 && (
                  <details className="hliq-history">
                    <summary>ほかの選択肢の解説</summary>
                    {q.reasons.map((reason, i) =>
                      i !== q.correct && i !== chosen ? (
                        <p key={i}>
                          <b>{q.choices[i]}</b>
                          <br />
                          {reason}
                        </p>
                      ) : null,
                    )}
                  </details>
                )}
                <a href={q.url} className="hliq-source" target="_blank" rel="noreferrer">
                  {q.source}
                  <ExternalLink size={15} />
                </a>
                <button className="btn primary" disabled={!saved} onClick={next}>
                  {step === set.list.length - 1 ? '結果を見る' : '次の問題へ'}
                  <ArrowRight size={18} />
                </button>
              </div>
            )}
          </div>
        </div>
      </article>
    </div>
  )
}
export default function Quiz() {
  const history = useLiveQuery(() => db.quizResults.toArray(), []) ?? []
  const latest = latestResults(history)
  const [session, setSession] = useState<QuizSet | null>(null)
  const [key, setKey] = useState(0)
  const wrong = questions.filter((q) => latest.get(q.id)?.correct === false)
  function start(set: QuizSet | null) {
    setKey((n) => n + 1)
    setSession(set)
    window.scrollTo(0, 0)
  }
  function prioritize(list: Question[]) {
    return shuffled(list).sort((a, b) => Number(latest.has(a.id)) - Number(latest.has(b.id)))
  }
  if (session) return <QuizRun key={key} set={session} leave={() => start(null)} retry={start} />
  return (
    <div className="stack">
      <div className="card hliq-quizIntro">
        <div>
          <p className="eyebrow">BASKETBALL IQ</p>
          <h2>まずは5問に挑戦</h2>
          <p className="muted">全{questions.length}問から未回答を優先して出題</p>
        </div>
        <div className="stack">
          <button
            className="btn primary"
            onClick={() =>
              start({ list: prioritize(questions).slice(0, 5), name: 'ミックス', review: false })
            }
          >
            5問スタート
            <ArrowRight size={18} />
          </button>
          <button
            className="btn secondary"
            disabled={!wrong.length}
            onClick={() => start({ list: wrong, name: '復習', review: true })}
          >
            <RotateCcw size={16} />
            間違えた問題を復習（{wrong.length}）
          </button>
        </div>
      </div>
      <div className="hliq-between">
        <h2>分野別に学ぶ</h2>
        <span className="muted">
          回答済み {latest.size} / {questions.length}
        </span>
      </div>
      <div className="hliq-pair">
        {categories.map((category, i) => {
          const list = questions.filter((q) => q.category === category)
          const Icon = icons[i]
          const complete = list.filter((q) => latest.get(q.id)?.correct).length
          return (
            <button
              key={category}
              className="card hliq-category"
              onClick={() => start({ name: category, list, review: false })}
            >
              <Icon size={21} color="var(--orange)" />
              <span>
                <b>{category}</b>
                <progress value={complete} max={list.length} />
              </span>
              <small className="muted">
                {complete} / {list.length} 正解
              </small>
              <ChevronRight size={18} className="muted" />
            </button>
          )
        })}
      </div>
      <p className="muted">
        分野別の正解数は各問の最新回答で集計します。ルールは
        <a
          className="hliq-source"
          href="https://www.japanbasketball.jp/referee/rule/"
          target="_blank"
          rel="noreferrer"
        >
          JBA 2026
        </a>
        の一般5人制を基準とします。大会や年代別の特別規定は別途確認してください。戦術は図や条件に沿った一例です。
      </p>
    </div>
  )
}
