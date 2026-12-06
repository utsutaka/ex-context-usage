# AGENTS.md

このファイルは、このリポジトリで作業する AI エージェント向けの案内です。

## 概要

Claude Code のステータスライン用スクリプト。本体は `src/context-usage.mjs` の 1 ファイルで、stdin からセッション情報の JSON を受け取り、stdout に 1 行を出力する。

利用側では `settings.json` に次の形式で登録する。

```json
{
    "statusLine": {
        "type": "command",
        "command": "node <このリポジトリの絶対パス>/src/context-usage.mjs"
    }
}
```

## コマンド

Node.js 20.11 以降が必要 (`import.meta.dirname` を使う)。依存パッケージ、`package.json`、ビルド、lint、自動テストはない。動作確認は、確認したい分岐の JSON を stdin に流して行う (Git Bash、リポジトリ直下で実行)。

```bash
# 構文チェック
node --check src/context-usage.mjs

# 全項目あり (session_id があるので src/.statusline-state に履歴ができる)
now=$(date +%s)
echo "{\"session_id\":\"test-1\",\"effort\":{\"level\":\"high\"},\"model\":{\"display_name\":\"Claude Opus\"},\"context_window\":{\"context_window_size\":200000,\"used_percentage\":75,\"total_input_tokens\":150000,\"current_usage\":{}},\"rate_limits\":{\"five_hour\":{\"used_percentage\":30,\"resets_at\":$((now+7200))},\"seven_day\":{\"used_percentage\":50,\"resets_at\":$((now+259200))}}}" | node src/context-usage.mjs

# 予測時間の表示: 10 分前の履歴を置いてから、上のコマンドをもう一度実行する (~50m になる)
echo "[{\"t\":$((now-600)),\"tokens\":140000}]" > src/.statusline-state/test-1.json

# current_usage なし (最初の API 応答前)
echo '{}' | node src/context-usage.mjs

# JSON として解釈できない入力
echo 'x' | node src/context-usage.mjs
```

## 出力の構成

`<コンテキスト使用量> | <モデル名>/<effort> | <レート制限>` の順に並ぶ。モデル名とレート制限は、データがなければ区切りごと省略する。effort がなければモデル名だけを表示する。

- コンテキスト使用量は `<使用量>K / <上限>K (<使用率>%/<満杯までの予測時間>)` の形式。使用率 70% 以上で黄、90% 以上で赤になる (絵文字と ANSI カラーの両方を切り替える)。
- `current_usage` がないか、`total_input_tokens` が 0 のときは `-- / <上限>K (--)` を出力する。
- JSON の解析や表示の組み立てに失敗したら `? context` を出力する。
- 入力が欠けていても、stdout には 1 行を出力して終了コード 0 で終わる方針。エラーの内容は stderr に `statusline:` を付けて記録する。

## 満杯までの予測時間

- 直近 30 分の履歴でいちばん古い記録からの増加速度が続くと仮定して計算する。表示は `~50m` や `~3h20m` の形式で、100 時間以上は `>99h` になる。
- 次の場合は `--` を表示する: 計測が 5 分に満たない、使用量が増えていない、`session_id` がないか英数字・`_`・`-` 以外を含む、履歴の読み書きに失敗した。
- 使用量が 1 割を超えて減ったときは、圧縮などとみなして測り直す。
- 履歴は `src/.statusline-state/<session_id>.json` に保存する (git の管理対象外)。7 日を過ぎた履歴は、新しいセッションの履歴を作るときに削除する。

## 入力 JSON の注意点

仕様は https://code.claude.com/docs/en/statusline を参照する。

- `rate_limits` は claude.ai のサブスクリプション利用者などに限り、セッション最初の API 応答後に現れる。`five_hour` と `seven_day` はそれぞれ単独で欠けることがある。
- `resets_at` は Unix epoch の秒 (ミリ秒ではない)。
- `effort` は、effort に対応していないモデルでは渡されない。
- `current_usage` は最初の API 応答前は `null`。`/compact` の直後は `null` か、全項目が 0 のオブジェクトになる。
- `total_input_tokens` と `used_percentage` は入力側のトークン (キャッシュの作成と読み込みを含む) が対象で、出力トークンは含まない。
