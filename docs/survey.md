# まち歩き調査モード

学校行事のまち歩き調査（約3時間、5〜10人、全員スマホ）のための仕組み。

## ページ

| ページ | 使う人 | すること |
|---|---|---|
| `survey.html` | 参加者 | 当日コードで参加、チームを作る・入る、調査モード（写真・音声・位置）、ここ注意、音合わせ、送信 |
| `survey-admin.html` | 係（管理者アカウント） | 調査の日を作る（地図で範囲を囲む）、参加QR、チームに道を分ける、進み具合、音合わせ用のピンクノイズ、設定、受付を閉じる |
| `survey-setup.html` | 準備する人 | Cloudflare（R2 と Worker）の設定手順 |
| `survey-setup-google.html` | 準備する人 | Googleドライブ（Apps Script）の設定手順。カード登録なし |
| `worker/survey-upload.js` | Cloudflare | 当日コードを持つ人の写真・音声だけを R2 に保存 |
| `survey-core.js` | 共通 | 道の切り分け、チーム分け、歩いた道の判定、写真と音の点検、点数 |
| `supabase/survey.sql` | Supabase | survey_days / survey_teams / survey_tracks / survey_calib と、参加者が使う関数 |

## 当日の流れ

1. 係が `survey-admin.html` で調査の日を作る。範囲の道は OpenStreetMap から約10mずつの区間に切って保存。
2. 係の画面の QR を参加者が読む → `survey.html?d=当日コード` が開く。
3. 1人目が「新しいチームを作る」→ チームの QR を仲間が読んで入る。1人のチームでもよい。
4. 係が「チームに道を分ける」→ まだ歩いていない道の長さがほぼ同じになるように分ける。遅れて来た人は空いたチームに入るか、係が分け直す。
5. 参加者は「調査モード」を押して歩く。担当の道は色付き、歩いた道は灰色。30秒ごとに他のチームの歩いた線も届く。
6. 終わったら学校の Wi-Fi で「送信など」→「送信」。

## 端末に保存するもの（IndexedDB `ysm-survey`）

- `photos`：約5mごとの写真（長辺1600px、JPEG）と位置・速さ・点検結果
- `audio`：連続録音を1分ごとに区切ったもの（同じ `run` を `seq` 順につなぐと1本になる）
- `track`：位置の記録（1分ごとに保存）
- `events`：開始・停止・静かにの20秒・ここ注意・音合わせなど

落ちても、ページを開き直すと「続きから記録する」で再開できる。

## R2 に置かれる形

```
<調査日のid>/<チームのコード>/<端末の番号>/photos/000001_20270201T013000.jpg
<調査日のid>/<チームのコード>/<端末の番号>/audio/<run>_0000.webm（iPhone は .m4a）
<調査日のid>/<チームのコード>/<端末の番号>/manifest.json
```

### manifest.json（`schema: "ysm-survey/1"`）

- `day`, `team`, `device`, `ua`, `screen`, `settings`（その日の設定値）, `calibration`（音合わせの補正）
- `counters`, `score`
- `photos[]`：`file, t, kind(auto|caution), lat, lng, acc, kmh, head, w, h, quality{mean,std,sharp,shake,issues[],ok}, post{faces,plates,labels}`
- `audio[]`：`file, run, seq, t1, mime, post{speechRemoved}`
- `track[]` と `trackCols`：`[t, lat, lng, acc, kmh, ok, alt]`
- `events[]`：`quiet` には `verdict{voiceFrac, voice, clip, wind, frames, ok}` が入る
- `walkedPieces`：この端末で初めて歩いた道の区間番号（survey_days.roads の添字）

`post` の中は今は `null`。あとで顔・ナンバーのぼかし、会話の削除、段差の分類などをしたときに書き込む場所。

## 設定（係の画面で変えられる。仮の値）

| 名前 | 初めの値 | 意味 |
|---|---|---|
| photoEveryM | 5 | 何mごとに写真を撮るか |
| photoWidth | 1600 | 写真の長辺（Googleドライブの空きに収めるため小さめ） |
| orientation | portrait | スマホの向き（portrait 縦 / landscape 横） |
| speedMaxKmh | 7 | これより速いと点数なし・色も消えない |
| gpsMaxAccM | 25 | 位置の誤差がこれより大きい点は使わない |
| quietEveryMin / quietMinMoveM / quietSec / quietRetryMin | 5 / 100 / 20 / 1 | 静かにの合図（5分ごと、100m以上動いたら、20秒、声が入ったら1分後にもう一度） |
| saveEveryMin | 1 | 端末に保存する間隔 |
| syncEverySec | 30 | 歩いた線をやり取りする間隔 |
| sharpMin / darkMax / brightMin / blockedStd / shakeMax | 60 / 35 / 225 / 9 / 4 | 写真の点検（ぼけ・暗い・明るい・ふさがれ・揺れ） |
| voiceFrac / clipFrac / windFrac | 0.15 / 0.002 / 0.65 | 音の点検（声・音割れ・風やこすれ）。音の大きさでは減点しない |
| points.newMeter / cleanPhoto / cleanQuiet / caution | 1 / 2 / 30 / 5 | 点数 |

## 音合わせ

出発前に全員のスマホを並べ、係の画面からピンクノイズを小・中・大で20秒ずつ流す。参加者は「音合わせ」で3回測り、Apple Watch のノイズの値を入れて保存。差（補正値）は端末ごとに `survey_calib` と manifest に入る。スマホは周波数の重み付けなし、Apple Watch は A 特性なので、補正値は目安。

## 制限

- iPhone は振動できないので、静かにの合図は画面だけ。
- Wake Lock が使えない古い端末では、画面の自動ロックを手で切ってもらう。
- 後処理（顔・ナンバーのぼかし、会話の削除、段差の分類、区間ごとの音のまとめ）はまだ作っていない。
