# GitHub Pagesへの公開

## 初回の準備

1. [GitHub](https://github.com/signup) でアカウントを作成し、[Git](https://git-scm.com/downloads) を用意します。GitHubで公開リポジトリ `hoop-lab` を新規作成します。READMEの自動追加はオフにし、空の状態にします。
2. リポジトリの Settings → Pages → Build and deployment → Source を **GitHub Actions** に設定します。空のリポジトリで選べないときは、下記の初回プッシュ後に設定してから Actions で再実行してください。[GitHub公式手順](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
3. ZIPを展開し、`package.json` のあるフォルダーで実行します。下の YOUR_NAME は自分のGitHubユーザー名に置き換えます。

```sh
git init -b main
git add .
git status --short
```

鍵、実際の生徒の映像やJSONが含まれないこと、`.github/workflows/deploy.yml`、`.env.example`、`public/models/pose_landmarker_lite.task` が含まれることを確認します。

`npm ci` 時に `public/models/pose_landmarker_full.task` がなければ、`scripts/prepare.mjs` が Google の配布元から Full float16 v1 を取得します。ビルド時に両モデルの SHA-256 を確認し、一致しない場合は公開を中止します。配布先では両方を同じオリジンから読み込みます。ネットワークが制限された環境では検証済みの Full ファイルを同じパスに事前配置できます。

```sh
git commit -m "Publish HOOP LAB"
git remote add origin https://github.com/YOUR_NAME/hoop-lab.git
git push -u origin main
```

GitHubへのサインインが必要な場合は、Gitの案内に従います。GitHub Desktopを使う場合も同じフォルダーをリポジトリのルートにします。コンパイル済みのdistやnode_modulesのアップロードは不要です。

## 公開確認と更新

[カスタムワークフロー](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) はmainの更新と手動実行に対応します。依存関係の取得、型検査、単体テスト、Viteビルド、ChromiumでのE2E、distの転送、Pagesへのデプロイを行います。失敗した場合はActionsのログで最初のエラーを確認してください。

- `https://YOUR_NAME.github.io/hoop-lab/` で初回登録が開くことを確認します。
- `https://YOUR_NAME.github.io/hoop-lab/#/scan` で再読み込みします。モデル・WASM・アイコン・マニフェストも `/hoop-lab/` 以下から読み込みます。
- 設定からオフラインの準備完了を確認し、再読み込みと画像分析を試します。
- 別名で公開するときは `vite.config.ts` の `base`、テストのベースURLと期待値、ドキュメントのURLを変更します。Workerの許可元はパスなしです。
- 更新時はローカルでテストしてコミットし、`git push` します。利用者は練習・撮影中の記録を保存してから画面の「更新」を押します。問題があれば正常なコミットに戻す変更をmainへ反映します。

## 運用上の注意

GitHub Pagesに置いたファイルは公開されます。生徒の情報をリポジトリに追加しないでください。同じ `ユーザー名.github.io` の別プロジェクトは同一オリジンを共有します。学校向けには管理者本人が管理する専用の公開元を推奨します。公開前に所属組織のデータ取扱方針を確認してください。

外部AIは別デプロイです。Pages公開だけならGitHub Actionsの変数やSecretは不要です。AIを追加するときだけ [AI_SETUP.md](AI_SETUP.md) に進みます。
