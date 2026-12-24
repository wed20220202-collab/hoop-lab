import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, CheckCircle2, CloudOff, Database, LoaderCircle } from 'lucide-react'
export default function Offline() {
  const [ready, setReady] = useState(false)
  const supported = import.meta.env.PROD && 'serviceWorker' in navigator
  useEffect(() => {
    if (!supported) return
    let dead = false
    navigator.serviceWorker.ready
      .then(() => {
        if (!dead) setReady(true)
      })
      .catch(() => {})
    return () => {
      dead = true
    }
  }, [supported])
  return (
    <div className="stack prefs">
      <div>
        <p className="eyebrow">Offline</p>
        <h1>オフラインで使う</h1>
      </div>
      <section className="card stack">
        <h2 className="headline">
          <Database />
          必要なファイルの保存
        </h2>
        <p className="row">
          {ready ? <CheckCircle2 color="var(--success)" /> : supported ? <LoaderCircle /> : <CloudOff />}
          {ready
            ? 'この端末でオフライン利用の準備ができました。'
            : supported
              ? '準備中です。初回は通信できる場所でこのままお待ちください。'
              : '公開版またはプレビューを対応ブラウザで開いてください。'}
        </p>
        <p>
          フォーム分析用のモデルを含む約41
          MBのファイルをブラウザが保存します。容量が不足した場合は、通信できる場所で再度開いてください。
        </p>
        <p>
          スマートフォンではブラウザの共有メニューやアプリのインストール機能からホーム画面に追加できます。ホーム画面から開いた後にも保存状況を確認してください。
        </p>
      </section>
      <section className="card stack">
        <h2>通信なしで使える機能</h2>
        <p>
          外部AIと出典サイトの閲覧には通信が必要です。オフラインでも計測結果に基づくローカルアドバイスを表示します。
        </p>
        {[
          ['scan', 'フォーム分析'],
          ['training', '練習メニューとタイマー'],
          ['shots', 'シュートマップ'],
          ['learn', 'クイズ・ゲーム・戦術ボード'],
          ['profile', '成長記録'],
        ].map(([path, title]) => (
          <Link key={path} className="btn secondary" to={'/' + path}>
            {title}
            <ArrowRight size={17} />
          </Link>
        ))}
      </section>
    </div>
  )
}
