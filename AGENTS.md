# AGENTS.md

このファイルは、このリポジトリで作業する AI エージェント向けの技術資料です。利用者向けの説明 (表示の読み方、設定方法) は `README.md` にあります。表示の形式や条件を変えたら、`README.md` も更新してください。

## 技術構成

- Claude Code のステータスライン用スクリプトで、本体は `src/context-usage.mjs` の 1 ファイル。
- Node.js の ES Modules。20.11 以降が必要 (`import.meta.dirname` を使う)。
- 使うのは `node:fs` と `node:path` だけで、依存パッケージと `package.json` はない。
- UTF-8、インデントはスペース 4 つ、リポジトリ内の改行コードは LF (`.gitattributes`)。コメントとログは日本語。

## 処理の流れ

stdin を最後まで読み、JSON を解析して 3 つの部分を作り、空でないものを ` | ` でつないで 1 行を出力する。

| 関数 | 役割 |
|---|---|
| `formatContext` | 使用量、上限、使用率、予測時間。使用率で絵文字と ANSI カラーを切り替える |
| `formatModel` | モデル名 (先頭の `Claude ` は除く) と effort |
| `formatLimits` | 5 時間と 7 日の利用枠 |
| `formatCost` | 利用枠がない場合に表示するセッションの推定コスト |
| `estimateFull` | 満杯までの予測時間。`session_id` を検査し、例外はここで `--` にする |
| `updateSamples` | 履歴の読み込み、間引き、追記、保存 |
| `readSamples` | 履歴の読み込み。ファイルがないか読めなければ `null` |
| `removeOldStates` | 古い履歴の削除 |
| `formatHm` | 秒数を `3h20m` や `45m` にする。総分数に丸めてから分けるので `60m` は出ない |

## 出力の仕様

`<コンテキスト> | <モデル名>/<effort> | <利用枠 または 推定コスト>`

- コンテキストは `<使用量>K / <上限>K (<使用率>%/<予測>)`。上限の既定値は 200000。
- 色は整数に丸めた使用率で決める。70 以上は黄、90 以上は赤、それ未満は緑。
- `current_usage` がないか `total_input_tokens` が 0 以下なら `-- / <上限>K (--)`。このとき履歴は更新しない。
- 7 日枠の残り時間は日数に丸め、0 日になる場合は時間で表す。
- 表示できる利用枠が 1 つもない場合は、推定コストを `$1.23` の形 (小数第 2 位まで) で表示する。値が数値でないか 0 以下なら、何も表示しない。
- 推定コストは入力の値をそのまま使う。このスクリプトは単価を持たず、料金の取得や計算もしない。
- JSON の解析や組み立てに失敗したら `? context`。

## 予測時間の計算

定数はファイルの先頭にある。

| 定数 | 値 | 意味 |
|---|---|---|
| `SAMPLE_WINDOW_SEC` | 30 分 | これより古い記録は捨てる |
| `MIN_SPAN_SEC` | 5 分 | 計測期間がこれ未満なら予測しない |
| `RESET_DROP_RATIO` | 0.9 | 直前の記録の 9 割を下回ったら、履歴を捨てて測り直す |
| `STATE_KEEP_SEC` | 7 日 | 更新がこれより古い履歴ファイルは削除する |

1. 30 分以内の記録だけを残し、大きく減っていれば空にする。
2. トークン数が直前の記録と違うときだけ追記する。
3. 残った最も古い記録を基準に、増加速度 = 増加量 / 経過秒数 を求める。
4. 残り時間 = (上限 - 現在値) / 増加速度。
5. 経過が 5 分未満か増加量が 0 以下なら `--`、100 時間以上なら `>99h`、それ以外は `~<時間>`。

## 履歴ファイル

- 場所は `src/.statusline-state/<session_id>.json` (git の管理対象外)。
- 形式は `[{"t": <Unix epoch の秒>, "tokens": <トークン数>}]`。
- 古いファイルの削除は、`readSamples` が `null` を返したとき (主に新しいセッション) だけ行う。

## 設計上の制約

- stdout に出力するのは表示用の 1 行だけにする。エラーは stderr に `statusline:` を付けて記録する。
- 入力が欠けていたり壊れていたりしても、1 行を出力して終了コード 0 で終わる。
- 予測時間の計算に失敗しても、残りの部分は表示する。
- 履歴は OS の一時フォルダではなくスクリプトと同じ場所に置く (一時フォルダは C ドライブになり得る)。
- 履歴は一時ファイルに書いてから置き換える。削除する対象は保存先フォルダ内の `.json` と `.tmp` に限る。
- `session_id` はファイル名に使うので、英数字・`_`・`-` 以外を含むものは扱わない。

## 入力 JSON

仕様は https://code.claude.com/docs/en/statusline を参照する。

| 項目 | 注意点 |
|---|---|
| `session_id` | 履歴ファイルの名前に使う |
| `model.display_name` | モデル名の表示に使う |
| `effort.level` | effort に対応していないモデルでは渡されない |
| `context_window.context_window_size` | 上限のトークン数 |
| `context_window.total_input_tokens` | 入力側のトークン数 (キャッシュの作成と読み込みを含み、出力は含まない) |
| `context_window.used_percentage` | 同じく入力側を対象にした使用率 |
| `context_window.current_usage` | 最初の API 応答前は `null`。`/compact` の直後は `null` か全項目が 0 |
| `rate_limits` | claude.ai のサブスクリプション利用者などに限り、最初の API 応答後に現れる。`five_hour` と `seven_day` は単独で欠けることがある |
| `rate_limits.*.resets_at` | Unix epoch の秒 (ミリ秒ではない) |
| `cost.total_cost_usd` | Claude Code が手元で計算したセッションの推定コスト (USD)。実際の請求額とは異なる場合がある。`/clear` で 0 に戻る |

## 動作確認

ビルド、lint、自動テストはない。確認したい分岐の JSON を stdin に流す (Git Bash、リポジトリ直下で実行)。

```bash
# 構文チェック
node --check src/context-usage.mjs

# 全項目あり
now=$(date +%s)
run() {
    echo "{\"session_id\":\"test-1\",\"effort\":{\"level\":\"high\"},\"model\":{\"display_name\":\"Claude Opus\"},\"context_window\":{\"context_window_size\":200000,\"used_percentage\":75,\"total_input_tokens\":150000,\"current_usage\":{}},\"rate_limits\":{\"five_hour\":{\"used_percentage\":30,\"resets_at\":$((now+7200))},\"seven_day\":{\"used_percentage\":50,\"resets_at\":$((now+259200))}}}" | node src/context-usage.mjs
}
run

# 予測時間の表示: 10 分前の履歴に置き換えて再実行する (~50m になる)
echo "[{\"t\":$((now-600)),\"tokens\":140000}]" > src/.statusline-state/test-1.json
run

# 確認用の履歴を削除する (フォルダごと消すと実際の履歴も消える)
rm src/.statusline-state/test-1.json

# 利用枠なし (従量制など): 末尾に $1.23 が表示される
echo '{"model":{"display_name":"Claude Opus"},"cost":{"total_cost_usd":1.2345}}' | node src/context-usage.mjs

# current_usage なし (最初の API 応答前)
echo '{}' | node src/context-usage.mjs

# JSON として解釈できない入力
echo 'x' | node src/context-usage.mjs
```
