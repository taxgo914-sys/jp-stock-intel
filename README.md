# JP Stock Intel Free v7.1

## v7.1 変更点（stockcheck_all.pyとの比較にもとづく改善）
- イベント型シグナルを追加: 25日線上抜け（3日以内）／52週高値更新／出来高急増（20日平均の2倍以上）。ランキングにバッジ表示し、「シグナル数」「出来高倍率」「52週高値に近い順」「前日比」で並べ替え可能。
- 出来高倍率の基準を「当日を含む20日平均」から「当日を除く直前20日平均」に修正（当日の急増が平均に混ざって倍率が小さく出る問題の解消）。
- 薄商い（20日平均出来高5万株未満）の警告と除外フィルタ（初期ON）を追加。
- 株式分割・権利落ち等で価格が未調整と思われる銘柄（直近60日に日次±40%以上）に警告を付け、異常検知の誤検出から除外。
- 分析レポートCSVにシグナル列（signals, signal_count, ma25_dev_pct, near_high_pct, thin_volume, split_suspect）を追加。
- stockcheck_all.py（v2）が、このアプリのフォルダ同期にそのまま読み込めるCSV（stocks.csv / prices_*.csv）を出力します。

---
# （以下はv7.0の説明）
# JP Stock Intel Free v7.0

## v7.0 分析モデル比較ラボ
- 既存の総合スコアに加え、トレンド重視・モメンタム重視・財務/安定性重視・合意（中央値）モデルを追加。
- 各モデルは利用可能な指標だけを使い、欠損値をゼロとして扱わない。必要データが不足するモデルは記録しない。
- 条件を満たす銘柄をモデル別に上位最大20銘柄、モデルスコア65点以上、信頼度35%以上、カバー率25%以上で日付ごとに記録。
- シグナル日より後の株価だけで5・20営業日後リターンを評価。将来日付のCSVを取り込むと結果を更新。
- モデル記録のCSV出力、JSONバックアップ/復元に対応。既存のv6.0バックアップも読み込み可能（modelLedgerがなければ空として扱う）。
- IndexedDB名・VERSION・既存ストアは維持。既存データを保持する設計。

## 評価上の注意
- これは機械学習AIではなく、指標の重みを変えたルールベースの比較実験です。合意モデルは利用可能なモデルスコアの中央値です。
- モデルごとに対象銘柄数・対象期間が異なるため、勝率や平均リターンだけで優劣を断定できません。サンプル数が少ない場合は参考値です。
- 5/20営業日後の成績はv7.0導入後の前向き追跡であり、過去のスコアを再現したバックテストではありません。
- 配当・税金・手数料・スリッページ・市場ベンチマーク・上場廃止銘柄・生存者バイアスは調整していません。
- 無料・APIキー不要・サーバーなし。アプリ終了中の自動取得・Push通知は不可。実機iPhone/Androidテストは別途必要です。

## 起動
HTTPS対応の静的ホスティング、またはlocalhostで `index.html` を開いてください。Service Workerは `file://` では動作しません。

## v7.2 Yahoo Finance browser importer
- Added a browser-side daily-price importer using Yahoo Finance's chart endpoint (no API key / no Python runtime).
- Supports all registered securities, watchlist/portfolio securities, or manually entered codes; 1mo–5y history.
- Stores OHLCV and adjusted close in the existing IndexedDB `prices` store and refreshes analysis.
- Yahoo Finance chart access is unofficial and may be blocked by CORS, rate limits, network conditions, or provider changes. Keep the app open during imports. This is not a guaranteed background updater or real-time feed.
- Japanese 4-digit codes are mapped to Yahoo symbols with `.T`.


## v7.3 CORS compatibility patch
- Fixes browser-side Yahoo chart requests for static hosting by routing through `https://proxy.cors.dev/` because Yahoo's chart endpoint does not send browser CORS headers.
- This is a third-party, unofficial relay, not a Yahoo or OpenAI service. Availability and limits are not guaranteed; ticker and query parameters are visible to the relay. Do not send personal or confidential data.
- Re-upload all files to the GitHub Pages repository to deploy; clear/reload the PWA if the old service-worker cache persists.
