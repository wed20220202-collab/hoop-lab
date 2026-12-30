# HOOP LAB　|　SPORT × TECH

**バスケを科学する。**　練習の記録、映像からのフォーム分析、戦術の学習ができる日本語のWebアプリです。アカウントや外部AIの契約がなくても利用できます。

[公開版を開く](https://wed20220202-collab.github.io/hoop-lab/) ・ [外部AIコーチの設定](https://wed20220202-collab.github.io/hoop-lab/#/settings)

公開版でAIの助言を受けたい場合は、設定で送信内容を確認して「数値の送信に同意し、外部AIを有効にする」にチェックを入れます。フォーム分析後に「数値を送信してアドバイスを受ける」を押したときだけ送信します。利用者がAPIキーを入力する必要はありません。

## 最初の5分

1. ZIPを展開し、`package.json` と `src` がある `hoop-lab` フォルダーを開きます。
2. [Node.js のダウンロード](https://nodejs.org/en/download)から Node.js 24 LTS をインストールします。Windowsなら新しいターミナルをこのフォルダーで開き、次を1行ずつ実行します。

```sh
node --version
npm ci
npm run dev
```

3. ターミナルに出たURLを開きます。通常は [http://localhost:5173/hoop-lab/](http://localhost:5173/hoop-lab/) です。ターミナルは起動したままにします。終わるときは Ctrl+C を押します。
4. 登録をスキップするかニックネームを設定します。SCAN → ディフェンス姿勢 → 画像・動画を選ぶ → `tests/defense.jpg` → 分析を開始、の順で試せます。これは架空の成人選手のテスト画像です。端末で骨格を検出し、結果は通常の練習履歴として保存されます。試した後は設定で個別に消せます。テストだけに使う場合は、別のブラウザプロフィールでお試しください。
5. 自分の映像で撮り直し、表示項目をタップして拡大しましょう。動画の分析区間は最長30秒です。元動画の保存は任意です。機種変更前に設定からJSONを保存してください。

## コートでの使い方

| 開く場所 | できること |
| --- | --- |
| HOME | 今日の練習、週の回数、直近7日間、分析結果、ミッション、休養日と体調確認 |
| TRAINING | 7分野38種の練習、人数・用具・時間から選ぶメニュー、図解、タイマー、途中終了・休憩 |
| シュートマップ | 場所をタップして成功と失敗を入力。直前の取消、練習・試合別集計、ヒートマップ |
| SCAN | シュート、フリースロー、守備、ドリブル、ジャンプの5モード。ライブ分析、カメラ撮影、画像、動画、骨格表示、比較 |
| LEARN | 8分野56問、復習、4つのミニゲーム、6つの戦術例と描画・再生・PNG保存 |
| PROFILE・設定 | 分野別の練習時間、実績、分析の履歴、日・週・月グラフ、テーマ、バックアップと削除 |

「SCAN」で種目、利き手、撮影方向を選び、「ライブ分析」を押してカメラを許可すると、その場で骨格と数値が表示されます。項目をタップすると直近5秒の変化を確認できます。ライブ表示だけでは録画や履歴の保存は行いません。動作全体を確認するには「録画開始」から撮影し、停止後に「分析を開始」を押してください。

角度はカメラから見た2次元の値です。撮影の向きと利き手を揃えて前回と比べてください。シュート結果はコート図に自分で入力します。フォームから成功・失敗やボールの軌道を推測する機能はありません。レベルやゲームの成績で選手の実力を評価することもできません。

## 公開する

1. [GitHub](https://github.com/signup) に登録し、空の公開リポジトリ `hoop-lab` を作成します。生徒のファイル、バックアップ、秘密鍵を入れないでください。
2. GitHub の Settings → Pages → Source で **GitHub Actions** を選びます。`.github/workflows/deploy.yml` を含むソース一式をリポジトリ直下に入れ、main にプッシュします。方法は [DEPLOY.md](DEPLOY.md) にあります。
3. Actions の完了後、`https://ユーザー名.github.io/hoop-lab/` を開きます。ホーム画面に追加し、設定でオフライン準備状況を確認します。ソースを更新してmainに再度プッシュすると自動で公開し直します。利用者はアプリの更新通知から反映できます。

## 必要な場合だけ外部AIを追加する

1. [Groq Console の API Keys](https://console.groq.com/keys) からキーを作成し、[Cloudflare](https://dash.cloudflare.com/) に登録します。
2. `worker/wrangler.jsonc` の `ALLOWED_ORIGINS` に公開元のオリジンを設定します。`npx wrangler login`、`npm run deploy:worker`、`npx wrangler secret put GROQ_API_KEY --config worker/wrangler.jsonc` の順に実行し、最後の入力欄で秘密鍵を登録します。
3. GitHub Actions のリポジトリ変数 `VITE_API_BASE_URL` に Worker の HTTPS URL だけを入れ、再デプロイします。端末ごとに外部AIの利用を有効にし、計測結果から送信したときだけ接続します。詳細は [AI_SETUP.md](AI_SETUP.md) にあります。

[Groqの利用制限](https://console.groq.com/docs/rate-limits)、[Cloudflareの料金](https://developers.cloudflare.com/workers/platform/pricing/)、GitHub の Billing と Actions の利用状況を管理者が確認してください。課金のない運用を続ける場合は各サービスで無料プランを維持します。アプリは有料プランへ変更しません。有料契約済みのアカウントの料金を停止する機能はありません。

## よくある問題

| 症状 | 確認すること |
| --- | --- |
| 起動しない | Node.jsの版、カレントフォルダー、`npm ci` の完了を確認。Windowsでスクリプトの実行が制限されるなら `npm.cmd ci`、`npm.cmd run dev` を使用 |
| カメラが開かない | HTTPS または localhost、ブラウザ権限を確認。別端末のLAN内HTTPではファイル選択を利用 |
| 関節が出ない | 1人だけを足先まで明るく撮り、方向を合わせる。WebGLに対応する最新ブラウザで試す |
| 動画を読めない | ブラウザが再生できる形式に変換。MP4でも映像コーデックにより非対応 |
| 公開後に白い画面になる | リポジトリ名、`/hoop-lab/`、Actionsログ、古いキャッシュを確認。消去前にJSONを保存 |
| 外部AIが使えない | オプトイン、Worker URL、許可Origin、Secret、利用上限を確認。ローカル計測は継続可能 |

## 資料

- [セットアップとテスト](SETUP.md) ・ [公開と更新](DEPLOY.md) ・ [AI連携](AI_SETUP.md)
- [保存とプライバシー](PRIVACY.md) ・ [分析の根拠と制約](ANALYSIS_LOGIC.md)
- [実装状況と検証結果](TASKS.md) ・ [画像の制作記録](docs/ART.md) ・ [依存素材と出典](docs/SOURCES.md)

