# セットアップと検証

## 環境

Node.js 24 LTS を推奨します。ローカル検証には22.18.0とnpm 10.9.3も使用しました。PixelやiPhoneへの開発ツールの導入は不要です。PCの開発サーバーまたはGitHub PagesにWebブラウザからアクセスします。

```sh
npm ci
npm run dev
```

`npm ci` はロックファイルに従ってライブラリを取得し、`scripts/prepare.mjs` を実行します。Pose用WASMをパッケージから `public/wasm` に複製し、同梱したモデルのチェックサムを照合して、公開用のライセンス一覧を生成します。スクリプト実行を無効化した環境では、依存関係を確認してから `node scripts/prepare.mjs` を実行します。

APIなしなら環境変数ファイルは不要です。開発時の IndexedDB はホスト・ポートごとに分かれます。`localhost` と `127.0.0.1`、本番URLの保存領域も異なります。必要に応じて設定からJSONで移行してください。

## 本番と同じ条件で試す

```sh
npm run typecheck
npm test
npm run build
npm run preview
```

[ローカルプレビュー](http://localhost:42768/hoop-lab/) を開きます。開発サーバーではService Workerを登録しません。プレビューまたは公開版で、設定 → オフラインの準備状況を確認 → 準備完了後に機内モードで再読込してください。初回は通信が必要です。ブラウザの容量管理により保存内容が消える可能性があります。

## ブラウザテスト

```sh
npx playwright install chromium webkit
npm run e2e
```

テストはビルド済みの `dist` を使います。必要に応じてテストがプレビューサーバーを自動起動します。別のサービスで42768番を使用している場合は先に終了してください。失敗時に `test-results` に記録されるトレースは公開しないでください。LinuxのCIでは `npx playwright install --with-deps chromium` を使用します。

- `npm test` では Vitest と fake-indexeddb を使用します。Workersへのリクエストはローカルで構築し、上流の回答を模擬します。実際のキーは不要です。
- E2Eは新しいブラウザコンテキストを使います。画像テストは `tests/defense.jpg` を実際に推論します。録画テストは画像を繰り返し描画した映像ストリームを使い、物理カメラを使用しません。
- WebKitはiOS Safariの参考検証です。機種による権限、メモリ、発熱、動画コーデック、ホーム画面への追加は実機で確認してください。

## 構成と保守

React・TypeScript・Viteを用い、Tailwind CSS、Lucide、Motion、Rechartsを組み合わせています。React RouterのHashRouterで画面を切り替え、Zustandは通知と時刻などのUI状態、DexieはIndexedDBの永続データに使用します。PWAはvite-plugin-pwaとWorkboxで構成しています。

- `src/database` に型、マイグレーション、XP、バックアップがあります。スキーマ変更時には新しいバージョンと移行処理を追加してください。復元は事前検証後、全テーブルを一つのトランザクションで置き換えます。
- `src/features` の pose、training、learn に分析・練習・学習のロジックと画面を分離しました。
- `src/coachSchema.ts` はWorkerとブラウザで共通です。秘密鍵を読む処理は `worker/src/index.ts` 内だけにあります。
- `scripts/icons.mjs` はオリジナルのSVGからアイコンを作成します。SVG変更後は `node scripts/icons.mjs` でPNGを更新します。
- Workboxの依存するglobは `overrides` で修正版に固定しています。更新時は `npm audit`、型検査、全テスト、ビルド、オフライン検証を再実行してください。MediaPipeの更新時は [PRIVACY.md](PRIVACY.md) の通信制限も確認します。


