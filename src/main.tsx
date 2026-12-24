import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { useLiveQuery } from 'dexie-react-hooks'
import { HashRouter, Routes, Route, Link, NavLink, useLocation, Navigate } from 'react-router-dom'
import { MotionConfig, motion } from 'motion/react'
import {
  House,
  Dumbbell,
  ScanLine,
  Brain,
  UserRound,
  Settings,
  Target,
  Medal,
  WifiOff,
  CalendarDays,
  RefreshCw,
  ChevronRight,
  ShieldCheck,
} from 'lucide-react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { db, defaults, useUI, storageError, type Profile } from './database'
import { Brand, Registration } from './components/Registration'
const Offline = lazy(() => import('./pages/Offline'))
const Home = lazy(() => import('./pages/Home'))
import './styles.css'
import './shell.css'

const pages = import.meta.glob<{ default: React.ComponentType }>([
  './pages/Profile.tsx',
  './pages/Settings.tsx',
  './features/learn/Learn.tsx',
  './features/pose/Scan.tsx',
  './features/training/Training.tsx',
  './features/training/ShotMap.tsx',
])
const page = (name: string) => lazy(() => pages['./' + name + '.tsx']())
const Training = page('features/training/Training'),
  ShotMap = page('features/training/ShotMap'),
  Learn = page('features/learn/Learn'),
  Scan = page('features/pose/Scan'),
  ProfilePage = page('pages/Profile'),
  SettingsPage = page('pages/Settings')
const nav = [
  ['/', 'HOME', 'ホーム', House],
  ['/training', 'TRAINING', '練習メニュー', Dumbbell],
  ['/scan', 'SCAN', 'フォーム分析', ScanLine],
  ['/learn', 'LEARN', '学習・ゲーム', Brain],
  ['/profile', 'PROFILE', 'プロフィール', UserRound],
  ['/shots', 'SHOT MAP', 'シュートマップ', Target],
] as const
const Loading = () => (
  <div className="loading" role="status">
    <Brand />
    <span>読み込み中…</span>
  </div>
)
function Frame({ profile }: { profile: Profile }) {
  const { pathname } = useLocation()
  const now = useUI((s) => s.now)
  const title =
    pathname === '/offline'
      ? 'オフライン利用'
      : (nav.find((n) => n[0] === pathname || pathname.startsWith(n[0] + '/'))?.[2] ?? '設定')
  useEffect(() => {
    window.scrollTo(0, 0)
    document.title = title + ' | HOOP LAB'
  }, [pathname, title])
  return (
    <>
      <aside className="rail">
        <Link to="/" className="rail-brand">
          <Brand />
        </Link>
        <nav>
          {nav.map(([path, en, ja, Icon]) => (
            <NavLink to={path} end={path === '/'} key={path}>
              <span>
                <Icon size={22} />
              </span>
              <b>{en}</b>
              <small>{ja}</small>
            </NavLink>
          ))}
        </nav>
        <div className="rail-end">
          <Link to="/settings" className="row">
            <Settings size={20} />
            設定
          </Link>
          <small>
            <ShieldCheck size={15} />
            この端末に保存
          </small>
        </div>
      </aside>
      <header className="top-bar">
        <div>
          <Link to="/" className="phone-brand">
            <Brand />
          </Link>
          <span className="desktop-name">{title}</span>
          <div className="row">
            <span className="date">
              <CalendarDays size={17} />
              {new Intl.DateTimeFormat('ja-JP', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
                weekday: 'short',
              }).format(now)}
            </span>
            <Link aria-label="シュートマップ" to="/shots" className="shot-shortcut">
              <Target size={20} />
            </Link>
            <Link to="/settings" aria-label="設定">
              <Settings size={21} />
            </Link>
            <Link className="me" to="/profile">
              <i>
                <UserRound size={20} />
              </i>
              <span>{profile.nickname}</span>
              <ChevronRight size={15} />
            </Link>
          </div>
        </div>
      </header>
      <main className="content">
        <motion.div
          key={pathname.split('/')[1]}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
        >
          <Suspense fallback={<Loading />}>
            <Routes>
              <Route path="/offline" element={<Offline />} />
              <Route index element={<Home profile={profile} />} />
              <Route path="/training" element={<Training />} />
              <Route path="/scan" element={<Scan />} />
              <Route path="/shots" element={<ShotMap />} />
              <Route path="/learn/*" element={<Learn />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </motion.div>
      </main>
    </>
  )
}
function Updates() {
  const [online, setOnline] = useState(navigator.onLine)
  const {
    needRefresh: [refresh, show],
    updateServiceWorker,
  } = useRegisterSW()
  useEffect(() => {
    const status = () => setOnline(navigator.onLine)
    window.addEventListener('online', status)
    window.addEventListener('offline', status)
    return () => {
      window.removeEventListener('online', status)
      window.removeEventListener('offline', status)
    }
  }, [])
  return refresh ? (
    <div className="update-card card stack">
      <p>新しいバージョンがあります。記録を保存してから更新してください。</p>
      <div className="row">
        <button className="btn secondary" onClick={() => show(false)}>
          あとで
        </button>
        <button className="btn primary" onClick={() => updateServiceWorker(true)}>
          <RefreshCw size={16} />
          更新
        </button>
      </div>
    </div>
  ) : !online ? (
    <div className="offline" role="status">
      <WifiOff size={16} />
      オフライン・端末内で動作中
    </div>
  ) : null
}
function App() {
  const user = useLiveQuery(async () => ({
    profile: await db.profiles.get('me'),
    settings: (await db.settings.get('app')) ?? defaults,
  }))
  const message = useUI((s) => s.message),
    level = useUI((s) => s.level)
  useEffect(() => {
    document.documentElement.dataset.theme = user?.settings.theme ?? 'dark'
  }, [user])
  useEffect(() => {
    const refresh = () => useUI.setState({ now: Date.now() })
    const id = setInterval(refresh, 15000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return (
    <>
      <Updates />
      {!user ? <Loading /> : user.profile ? <Frame profile={user.profile} /> : <Registration />}
      {message && (
        <div className="app-toast" role="status">
          {message}
        </div>
      )}
      {level > 0 && (
        <div className="lv-up">
          <motion.div className="card stack" initial={{ scale: 0.8 }} animate={{ scale: 1 }}>
            <Medal size={64} />
            <h2>LEVEL UP</h2>
            <p>レベル {level} に到達しました！</p>
            <button className="btn primary" onClick={() => useUI.setState({ level: 0 })}>
              続ける
            </button>
          </motion.div>
        </div>
      )}
    </>
  )
}
class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? (
      <section className="loading">
        <Brand />
        <h2>画面を開けませんでした</h2>
        <p>通信環境とブラウザの保存設定を確認してから再読み込みしてください。</p>
        <button
          className="btn primary"
          onClick={() => {
            location.hash = '/'
            location.reload()
          }}
        >
          ホームを再読み込み
        </button>
      </section>
    ) : (
      this.props.children
    )
  }
}
window.addEventListener('unhandledrejection', (e) => {
  if (/Dexie|Quota|IndexedDB|Transaction|ConstraintError/i.test(String(e.reason))) storageError(e.reason)
})
createRoot(document.getElementById('root')!).render(
  <Boundary>
    <MotionConfig reducedMotion="user">
      <HashRouter>
        <App />
      </HashRouter>
    </MotionConfig>
  </Boundary>,
)
