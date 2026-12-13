# 感覚マップ（横川・向洋）

横川（広島市西区）と向洋（府中町・広島市南区）の音・人混み・まぶしさ・においを、時間と場所で見る地図です。

## ページ（GitHub Pages）

| ページ | 中身 |
| --- | --- |
| `app.html` | いちばん新しいアプリ。地図・イベント・記録・その他。`?demo=1` で作り物のデータ、`?style=roads` で道路の色分け、`?area=mukainada` で向洋から開く |
| `about.html` | 使い方とこの企画のまとめ |
| `index.html` | 最初の記録ページ |
| `admin.html` | 承認画面（管理者だけ） |
| `view.html` / `map.html` | 最初の一覧と地図 |
| `mock.html` | 見た目の試作（v2） |

## ファイル

- `sensory-core.js`：集計、色、デモデータ、道路の色分けなど、画面に依らない計算
- `events.json`：イベントの一覧。公開されている案内から手で集めたもの。`sources` に出どころを書く
- `config.js`：Supabase の接続先（公開してよい鍵だけ）
- `manifest.webmanifest`・`sw.js`・`icons/`：スマホのホーム画面に置くための設定
- `supabase/`：データベースの設定の記録

## データ

Supabase の `public.submissions`。送られた記録は「承認待ち」で入り、承認されたものだけが地図に出ます。位置は約50mのマスの中心に丸めて保存します。
