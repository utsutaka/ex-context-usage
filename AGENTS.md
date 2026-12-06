# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 概要

Claude Code のステータスライン用スクリプト。本体は `context-usage.mjs` の 1 ファイルで、stdin からセッション情報の JSON を受け取り、stdout に 1 行を出力する。

利用側では `settings.json` に次の形式で登録する。

```json
{
    "statusLine": {
        "type": "command",
        "command": "node <このリポジトリの絶対パス>/context-usage.mjs"
    }
}
```

## コマンド

依存パッケージ、`package.json`、ビルド、lint、自動テストはない。動作確認は、確認したい分岐の JSON を stdin に流して行う (Git Bash)。

```bash
# 構文チェック
node --check context-usage.mjs

# 全項目あり
now=$(date +%s)
echo "{\"model\":{\"display_name\":\"Claude Opus\"},\"context_window\":{\"context_window_size\":200000,\"used_percentage\":75,\"total_input_tokens\":150000,\"current_usage\":{}},\"rate_limits\":{\"five_hour\":{\"used_percentage\":30,\"resets_at\":$((now+7200))},\"seven_day\":{\"used_percentage\":50,\"resets_at\":$((now+259200))}}}" | node context-usage.mjs

# current_usage なし (最初の API 応答前)
echo '{}' | node context-usage.mjs

# JSON として解釈できない入力
echo 'x' | node context-usage.mjs
```

## 出力の構成

`<コンテキスト使用量> | <モデル名> | <レート制限>` の順に並ぶ。モデル名とレート制限は、データがなければ区切りごと省略する。

- コンテキスト使用量は、使用率 70% 以上で黄、90% 以上で赤になる (絵文字と ANSI カラーの両方を切り替える)。
- `current_usage` がなければ `-- / <上限>K (--)`、JSON の解析に失敗したら `? context` を出力する。
- 入力が欠けていても、エラーを表示せず 1 行を出力して終了コード 0 で終わる方針。

## 入力 JSON の注意点

仕様は https://code.claude.com/docs/en/statusline を参照する。

- `rate_limits` は claude.ai のサブスクリプション利用者などに限り、セッション最初の API 応答後に現れる。`five_hour` と `seven_day` はそれぞれ単独で欠けることがある。
- `resets_at` は Unix epoch の秒 (ミリ秒ではない)。
- `current_usage` は最初の API 応答前は `null`。`/compact` の直後は `null` か、全項目が 0 のオブジェクトになる。
- `total_input_tokens` と `used_percentage` は入力側のトークン (キャッシュの作成と読み込みを含む) が対象で、出力トークンは含まない。
