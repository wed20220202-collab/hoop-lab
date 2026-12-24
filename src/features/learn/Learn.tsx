import { ArrowLeft, ArrowRight, BookOpen, ChevronRight, Gamepad2, Waypoints } from 'lucide-react'
import { Link, Route, Routes } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import type { ReactNode } from 'react'
import { db } from '../../database'
import { latestResults, questions } from './questions'
import Games from './Games'
import Quiz from './Quiz'
import Tactics from './Tactics'
import './learn.css'

function PlaySketch() {
  return (
    <svg viewBox="0 0 360 228" aria-hidden className="hliq-sketch">
      <g stroke="#3a4456" fill="none" strokeWidth="1.4" transform="rotate(-14 180 114)">
        <path d="M-35 11H342V293H-35Z" />
        <path d="M10 11V71A143 143 0 0 0 296 71V11M99 11V132H207V11M132 36H174M153 36V42" />
        <circle cx="153" cy="50" r="8" />
        <circle cx="153" cy="132" r="40" />
      </g>
      <g fill="none" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path d="M105 171L242 132" strokeDasharray="8 8" stroke="#ff702b" />
        <path d="M229 128L242 132 233 143" stroke="#ff702b" />
        <path d="M266 103Q254 50 160 72L173 61M160 72L177 78" stroke="#c6ff39" />
        <circle cx="265" cy="128" r="16" stroke="#fff" />
        <circle cx="87" cy="175" r="16" stroke="#fff" />
        <path d="M119 103l20 20m0-20-20 20M214 79l20 20m0-20-20 20" stroke="#ff641f" strokeWidth="6" />
        <circle cx="113" cy="184" r="9" fill="#ff641f" stroke="#111725" strokeWidth="1" />
        <path
          d="M105 187L121 181M110 176L116 192M105 181Q113 181 116 176M110 192Q112 186 121 187"
          stroke="#471f16"
          strokeWidth="1.2"
        />
      </g>
    </svg>
  )
}
function Hub() {
  const records = useLiveQuery(() => db.quizResults.toArray(), []) ?? []
  const done = latestResults(records)
  const review = Array.from(done.values()).filter((row) => !row.correct).length
  return (
    <>
      <Link to="/learn/quiz" className="card hliq-hero">
        <div>
          <p className="eyebrow">BASKETBALL IQ</p>
          <h2>バスケIQクイズ</h2>
          <p>
            ルールから実戦の判断まで
            <br />
            8分野・全{questions.length}問
          </p>
          <span className="btn primary">
            {done.size ? 'クイズを続ける' : 'クイズを始める'}
            <ArrowRight size={17} />
          </span>
        </div>
        <PlaySketch />
      </Link>
      <div className="card hliq-summary">
        <BookOpen color="var(--orange)" size={21} />
        <b>学習状況</b>
        <progress aria-label="回答数" value={done.size} max={questions.length} />
        <span>
          回答済み <b>{done.size}</b> / {questions.length} 問
        </span>
        <span>
          要復習 <b>{review}</b> 問
        </span>
      </div>
      <div className="hliq-pair">
        <Link className="card hliq-destination" to="/learn/games">
          <Gamepad2 size={28} color="var(--lime)" />
          <h2>ミニゲーム</h2>
          <p className="muted">反応・記憶・パス判断・ドリブルの4種目</p>
          <ChevronRight className="muted" size={20} />
        </Link>
        <Link className="card hliq-destination" to="/learn/tactics">
          <Waypoints size={26} color="var(--blue)" />
          <h2>戦術ボード</h2>
          <p className="muted">6つの戦術例を再生して、チームの動きを描こう</p>
          <ChevronRight className="muted" size={20} />
        </Link>
      </div>
    </>
  )
}

function Page({ title, label, children }: { title: string; label?: string; children: ReactNode }) {
  return (
    <div className="hliq-learn stack">
      <header className="hliq-between">
        <div>
          <p className="eyebrow">LEARN{label && ' / ' + label}</p>
          <h1>{title}</h1>
        </div>
        {label && (
          <Link to="/learn" className="hliq-back">
            <ArrowLeft size={17} />
            学習一覧
          </Link>
        )}
      </header>
      {children}
    </div>
  )
}
export default function Learn() {
  return (
    <Routes>
      <Route
        path="quiz"
        element={
          <Page title="バスケIQクイズ" label="QUIZ">
            <Quiz />
          </Page>
        }
      />
      <Route
        path="games"
        element={
          <Page title="ミニゲーム" label="GAMES">
            <Games />
          </Page>
        }
      />
      <Route
        path="tactics"
        element={
          <Page title="戦術ボード" label="TACTICS">
            <Tactics />
          </Page>
        }
      />
      <Route
        path="*"
        element={
          <Page title="バスケIQ">
            <Hub />
          </Page>
        }
      />
    </Routes>
  )
}
