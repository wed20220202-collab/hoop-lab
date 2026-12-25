# 外部AIコーチの設定（任意）

フォーム分析、比較、ローカルアドバイスに外部サービスは不要です。外部AIを使用しない場合は環境変数を設定せず、利用設定をオフのままにします。

## 管理者の準備

1. [Groqの公式ガイド](https://console.groq.com/docs/quickstart)と[モデル情報](https://console.groq.com/docs/model/openai/gpt-oss-20b)を確認します。実装時点でモデルID `openai/gpt-oss-20b` を確認しました。アカウントごとの利用可否は管理画面で確認します。
2. [Groq Console](https://console.groq.com/keys) で専用のAPIキーを作成します。共有PCではキーを保存しないでください。
3. Cloudflareにサインインし、Workers Freeで運用できることを確認します。`worker/wrangler.jsonc` の `ALLOWED_ORIGINS` は公開元 `https://wed20220202-collab.github.io` に限定しています。別のサイトに設置するときはパスと末尾スラッシュを除いた公開元に変更してください。開発時は `npm run worker` がlocalhostと127.0.0.1の5173番を一時的に指定します。
4. アプリのルートで次を実行します。初回はSecretがないため、Workerは503で応答します。最後のコマンドで表示される入力プロンプトにキーを貼ります。[WorkersのSecretの公式手順](https://developers.cloudflare.com/workers/configuration/secrets/)

```sh
npm ci
npx wrangler login
npx wrangler deploy --dry-run --config worker/wrangler.jsonc
npm run deploy:worker
npx wrangler secret put GROQ_API_KEY --config worker/wrangler.jsonc
```

5. GitHubリポジトリの Settings → Secrets and variables → Actions → Variables に `VITE_API_BASE_URL` を追加します。値は `https://hoop-lab-coach.YOUR_SUBDOMAIN.workers.dev` のようなURLのみです。Actions → Deploy HOOP LAB → Run workflow から再ビルドします。フロントエンドにキーを入れる設定はありません。
6. 端末の設定で送信内容を確認し、同意した場合のみ外部AIを有効にします。分析結果 → 外部AIコーチ → 送信データを確認 → 数値を送信してアドバイスを受ける、の順に操作します。結果は「AIコーチのコメント · Groq」として区別されます。

## ローカルでWorkerを試す

`worker/.dev.vars.example` を同じフォルダーの `.dev.vars` にコピーし、必要なら開発用の鍵を設定します。これはGitの対象外です。`npm run worker` と `npm run dev` は別々のターミナルで実行します。ルートの `.env.example` を `.env.local` としてコピーし、`VITE_API_BASE_URL=http://127.0.0.1:8787` に設定してからViteを再起動します。Wranglerが異なるポートを出した場合はその値に合わせます。鍵を設定した実送信にはGroqの通信枠を消費します。

## 送信・検証と利用枠

- `POST /api/coach` は許可したOriginとJSONのみ受け付けます。最大4,096バイトで、Content-Lengthのないリクエストも読み取り時に制限します。URLクエリと未知の入力キーを拒否します。
- 端末で角度・左右差・前回差を計算します。WorkerはZodでモード・利き手・計測値・差分・信頼度と任意の比較確認フラグを検査し、端末と共通の `src/coachFacts.ts` で判定を再現します。差分から逆算した前回値も範囲を検査します。自由文、識別子、画像、座標を受け取るフィールドはありません。
- Groqに渡す情報はモード、測定項目名、計算に基づく判定や増減を表す言葉、解説と練習の候補です。計測値・差分・信頼度の数値をモデルに渡しません。AIは今回の判定に対応する解説を選んで映像の見返し方を補足し、モード別の候補から練習を選んで取り組み方を提案します。回数と時間は各メニューで固定しています。
- GPT-OSS 20Bと120BにはGroqの[厳密なJSONスキーマ出力](https://console.groq.com/docs/structured-outputs)を指定します。それ以外のモデルではJSON Objectモードを使います。Workerは候補外の回答や余分な項目を拒否します。AIが書く「どこを見るか」「何を確認できるか」「練習時の声かけ」を個別に検査し、数値や向きの断定などを検出した箇所だけ、用意済みの語句に置き換えます。自然言語の誤りをすべて検出できるわけではありません。結果の要約と計測欄はプログラムが作成します。Workerとブラウザで応答を再検証します。
- 配信時はWorkerを先に更新し、続いてPagesを更新します。判定方式を変更するときは `coachVersion` も更新します。過去の計測履歴を消さずに、旧方式の回答の再利用を防ぎます。
- 同一入力に対する検証済みの回答は端末にキャッシュします。Workerは同一インスタンス内で、モデル・許可元・検証済み入力のハッシュと回答を最大64件、再利用期限5分で扱います。失敗はキャッシュしません。永続DBを使いません。
- ブラウザーは送信ボタン1回につき1回だけ通信します。Workerは[Groqのエラー分類](https://console.groq.com/docs/errors)を参考に、通信例外、上流の408・500・502・503・504、壊れた応答や回答の欠落・途中終了・候補違反に対し、同じモデルと判定結果で最大1回だけ再試行します。通常250〜449ミリ秒待ち、上流からより長い `Retry-After` が指定された場合はその時間を尊重します。待機後の残り時間が3秒以下なら再送しません。Workerの応答待ちは再試行を含めて16秒、端末は約19.5秒です。400は上流でのJSON生成・検証の失敗と識別できた場合のみ再試行します。失敗本文は最大16 KiBまで判定のために読み、ログや次の入力には残しません。生成時の400、候補違反、不正なJSON、途中終了、空の回答があった場合、再試行では解説と練習を英字記号で選ばせます。Workerは記号の組を検証し、今回の候補に戻してから通常の検証を行います。この場合だけ補足文は選んだ解説に対応する定型文です。原因不明の400、入力ミス、401・403・429、明示的な回答拒否は再試行しません。上流への各試行を全体の利用枠に数えます。
- 解説と練習の選択、全フィールドの型と構造は必ず検証します。補足文だけが空欄・長文・不適切な表現なら、その欄に種目や話題に合わせた定型文を使います。再送は不要です。最後まで有効な回答が届かなければ、計測結果と端末内の助言を残します。
- Origin制限は認証ではありません。[Cloudflareのレート制限](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)を別に使用し、接続元IPごとに毎分3回、拠点全体の上流リクエストは毎分8回に設定しました。IPは制限判定にのみ使います。学校の共有回線では複数人で枠を使います。制限は拠点ごとの概算で、世界全体の厳密な上限にはなりません。一般公開で悪用が続く場合は、Workerを無効化するか、学校の認証やTurnstileを追加してください。これらは同梱していません。
- 無料枠内で運営するには、[Groqの利用制限](https://console.groq.com/docs/rate-limits)と[Cloudflareの契約](https://developers.cloudflare.com/workers/platform/pricing/)を確認し、無料プランを維持します。アプリ側には有料枠の購入・自動課金・別モデルへの切り替え処理がありません。有料アカウントの費用はプロバイダー側で管理してください。
- APIを停止する場合はWorkerのSecretを削除するか、Groqで鍵を失効させます。GitHubのURL変数も削除して再デプロイします。モデル変更時は `GROQ_MODEL` を編集してWorkerだけを再デプロイし、JSON応答・無料枠・返答の品質を再確認します。

## 502発生時の切り分け

画面の診断コードと発生日時を確認します。画像や個人の計測データを共有する必要はありません。例えば `502 / provider_503 / abcdef12` は、Workerが502を返し、直前の上流応答が503だったことを示します。末尾はリクエストごとに生成する照合用の短いIDです。

| 分類 | 意味 |
| --- | --- |
| `provider_*`、`network` | 上流のHTTPステータス、接続例外 |
| `invalid_envelope`、`invalid_json` | APIの応答全体を読めない、またはモデルが返したJSONを解析できない |
| `invalid_choice`、`empty_output`、`truncated`、`refusal` | 型・選択肢の不一致、空の回答、途中終了、回答拒否 |
| `quota`、`rate_check`、`missing_config` | Workerの利用上限、制限判定の失敗、設定不足 |
| `invalid_input`、`deadline`、`worker_failed` | 入力不正、時間切れ・通信中断、Worker内の処理エラー |

応答ヘッダーの `X-Coach-Attempts` は実際の上流試行回数、`X-Coach-Cache` はWorkerキャッシュの使用有無、`X-Coach-Retry` は再試行の契機、`X-Coach-Error` は最終エラーです。サーバー側に障害調査用のリクエスト本文や回答本文を保存しません。Workerの診断出力はID、ステータス、分類と試行回数だけです。[Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) の保存は無効のままです。

ドリブルで発生した旧版の502は発生段階を識別できませんでした。`npm test -- tests/coachResilience.test.ts` で同じテスト入力を使い、補足文の異常、通信障害、利用制限、再試行、失敗後の復旧を外部送信なしで再検証できます。


比較時の `comparisonUncertain` は、どちらかの検出の目安が0.8未満、または真横の肩と腰もしくは腕の照合が不成立のときに true になります。比較のない入力にこの印は付けられません。検出誤差を考慮して保留した角度の変化は、増減に置き換えず、保留の判定だけをGroqに渡します。数値と符号は端末の比較表とWorkerの回答に残ります。

真横のシュート系動画で沈み込みを特定できなかった場合、`dipUnresolved` を true にし、代表コマで測れた肘・膝・体幹の角度に絞ります。前回差や時系列の項目は受け付けません。Workerは代表コマであることを明記し、練習の選択だけにGroqを使います。古いブラウザーからの入力は引き続き受け付けるため、Workerを先に反映してください。

Groqが429とともに有効な待ち時間を返した場合、Workerは `Retry-After` に残り秒数を設定します。端末は再送の目安を表示し、その画面での待機が終わるとボタンを有効にします。自動では再送しません。待ち時間が分からない場合は時刻を推測せず、時間を空けるよう案内します。

比較する骨格に再確認が必要なとき、または今回の検出の目安が0.80未満のとき、説明は骨格の確認と再撮影を優先します。検出の目安は角度の精度ではありません。シュートとフリースローの時間差・伸展量などは抽出されたコマ内の推定として示し、ボールの離れる瞬間を断定しません。
