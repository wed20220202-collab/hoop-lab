# 配布素材と根拠

## 検出モデルとライブラリ

- [Google AI EdgeのPose Landmarker](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) と [Web向け実装資料](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker/web_js) に沿って実装しました。
- [Pose Landmarker Lite float16 v1 の元ファイル](https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task)を無改変で収録しました。SHA-256は `59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a` です。WASMはnpmで取得した `@mediapipe/tasks-vision` 1.5.0 のvision系4ファイルを同一サイトから配信します。
- [MediaPipe開発者のライセンスに関する回答](https://github.com/google-ai-edge/mediapipe/issues/6355)は別記がないソースとモデルについてApache 2.0を示しています。配布物に[LICENSE](MediaPipe-LICENSE.txt)と[NOTICE](MediaPipe-NOTICE.txt)を同梱します。特定ファイルについて別途個別の許諾を取得したものではありません。SDKの通信制限は[プライバシー資料](../PRIVACY.md)にも記載しました。
- Noto Sans JP と Barlow Condensed は Fontsource のOFL版です。オリジナルのボールマークとアイコンは `public/icons` にあります。ビルド時に各ライブラリのライセンスを `public/licenses.txt` に収録します。アプリの設定から開けます。

## 練習・学習

- [日本バスケットボール協会の競技規則](https://www.japanbasketball.jp/referee/rule/)と[2026年版](https://www.japanbasketball.jp/files/referee/rule/2026rule.pdf)の一般5人制に基づき、問題ごとに根拠の条番号を表示します。学年別の大会規定や[改定の適用時期](https://www.japanbasketball.jp/referee-news/89357)を開催者にも確認してください。
- 戦術・判断の指導では [FIBA WABC Level 1](https://assets.fiba.basketball/image/upload/documents-corporate-wabc-coaching-level-manuals-level-1-eng.pdf)、ポジションは[B.LEAGUEの解説](https://www.bleague.jp/basketball_rule/?tab=2)を参照しました。戦術の選択肢は条件に応じた推奨例です。U15以下ではマンツーマンの規定に注意してください。
- フォーム分析の方法、実装上の区切りと限界は[分析ロジック](../ANALYSIS_LOGIC.md)にまとめています。球の軌道・成功率・競技能力に関する採点基準を設けていません。
