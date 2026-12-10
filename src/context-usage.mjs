// Claude Code の statusline: コンテキスト使用量と満杯までの予測時間、モデル名と effort、利用枠 (なければ推定コスト) を 1 行で表示する
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const GREEN = '\x1b[32m';
const YELLOW = '\x1b[33m';
const RED = '\x1b[31m';
const RESET = '\x1b[0m';

// 履歴の保存先。OS の一時フォルダは C ドライブになり得るので、script と同じ場所に置く
const STATE_DIR = join(import.meta.dirname, '.statusline-state');
const SAMPLE_WINDOW_SEC = 30 * 60;      // 増え方は直近 30 分で測る
const MIN_SPAN_SEC = 5 * 60;            // 5 分に満たない間は予測しない
const RESET_DROP_RATIO = 0.9;           // 1 割を超える減少は圧縮などとみなし、測り直す
const STATE_KEEP_SEC = 7 * 24 * 60 * 60;

const logError = (message, error) => console.error(`statusline: ${message}: ${error.message}`);

// 秒数を「3h20m」「45m」の形にする。先に総分数へ丸めるので「60m」は出ない
const formatHm = sec => {
    const totalMin = Math.round(sec / 60);
    const h = Math.floor(totalMin / 60);
    const m = totalMin % 60;
    return h > 0 ? `${h}h${m}m` : `${m}m`;
};

const readSamples = file => {
    try {
        const samples = JSON.parse(readFileSync(file, 'utf8'));
        return Array.isArray(samples)
            ? samples.filter(s => Number.isFinite(s?.t) && Number.isFinite(s?.tokens))
            : [];
    } catch (error) {
        if (error.code !== 'ENOENT') logError('履歴を読めないため測り直します', error);
        return null;
    }
};

// 古いセッションの履歴を削除する。対象は保存先フォルダ内の、このscriptが作る形式のファイルのみ
const removeOldStates = nowSec => {
    for (const name of readdirSync(STATE_DIR)) {
        if (!/\.(json|tmp)$/.test(name)) continue;
        const path = join(STATE_DIR, name);
        try {
            if (nowSec - statSync(path).mtimeMs / 1000 > STATE_KEEP_SEC) rmSync(path);
        } catch (error) {
            logError('古い履歴を削除できません', error);
        }
    }
};

// 履歴を更新して返す。途中で中断されても壊れないように、一時ファイルに書いてから置き換える
const updateSamples = (sessionId, tokens, nowSec) => {
    const file = join(STATE_DIR, `${sessionId}.json`);
    const stored = readSamples(file);
    let samples = (stored ?? []).filter(s => nowSec - s.t <= SAMPLE_WINDOW_SEC);
    const last = samples.at(-1);
    if (last && tokens < last.tokens * RESET_DROP_RATIO) samples = [];
    if (samples.at(-1)?.tokens !== tokens) samples.push({ t: nowSec, tokens });

    mkdirSync(STATE_DIR, { recursive: true });
    if (stored === null) removeOldStates(nowSec);
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(samples), 'utf8');
    renameSync(tmp, file);
    return samples;
};

// 直近の増え方が続くと仮定して、コンテキストの上限に達するまでの時間を予測する
const estimateFull = (sessionId, tokens, windowSize) => {
    // ファイル名に使うので、想定外の文字を含む ID は扱わない
    if (typeof sessionId !== 'string' || !/^[\w-]+$/.test(sessionId)) return '--';
    try {
        const nowSec = Date.now() / 1000;
        const base = updateSamples(sessionId, tokens, nowSec)[0];
        const span = nowSec - base.t;
        const growth = tokens - base.tokens;
        if (span < MIN_SPAN_SEC || growth <= 0) return '--';
        const leftSec = Math.max(0, windowSize - tokens) / (growth / span);
        return leftSec >= 100 * 3600 ? '>99h' : `~${formatHm(leftSec)}`;
    } catch (error) {
        logError('予測時間を計算できません', error);
        return '--';
    }
};

const formatContext = data => {
    const ctx = data.context_window || {};
    const windowSize = ctx.context_window_size || 200000;
    const totalK = Math.round(windowSize / 1000);
    const tokens = ctx.total_input_tokens;
    // 最初の応答の前と /compact の直後は、null または 0 になる
    if (!ctx.current_usage || !(tokens > 0)) return `-- / ${totalK}K (--)`;

    const pct = Math.round(ctx.used_percentage || 0);
    const [icon, color] = pct >= 90 ? ['🔴', RED] : pct >= 70 ? ['🟡', YELLOW] : ['🟢', GREEN];
    const left = estimateFull(data.session_id, tokens, windowSize);
    return `${icon} ${color}${Math.round(tokens / 1000)}K / ${totalK}K (${pct}%/${left})${RESET}`;
};

const formatModel = data => {
    const name = String(data.model?.display_name ?? '').replace(/^Claude\s+/i, '');
    const effort = data.effort?.level;      // 対応していないモデルでは渡らない
    return name && effort ? `${name}/${effort}` : name;
};

// 利用枠の使用率と、reset までの残り時間 (表記は従来どおり)
const formatLimits = limits => {
    const nowSec = Date.now() / 1000;
    const fmtDay = sec => {
        const d = Math.round(sec / 86400);
        return d >= 1 ? `${d}d` : `${Math.round(sec / 3600)}h`;
    };
    return [['5h', limits?.five_hour, formatHm], ['7d', limits?.seven_day, fmtDay]]
        .filter(([, limit]) => limit?.used_percentage != null)
        .map(([label, limit, format]) => {
            const remain = typeof limit.resets_at === 'number'
                ? `(残${format(Math.max(0, limit.resets_at - nowSec))})`
                : '';
            return `${label}:${Math.round(limit.used_percentage)}%${remain}`;
        })
        .join(' ');
};

// 利用枠がない場合 (従量制など) に表示するセッションの推定コスト。値がないか 0 のときは表示しない
const formatCost = data => {
    const usd = data.cost?.total_cost_usd;
    return Number.isFinite(usd) && usd > 0 ? `$${usd.toFixed(2)}` : '';
};

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => input += chunk);
process.stdin.on('error', error => {
    logError('標準入力の読み取りに失敗しました', error);
    console.log('? context');
});
process.stdin.on('end', () => {
    try {
        const data = JSON.parse(input);
        const line = [formatContext(data), formatModel(data), formatLimits(data.rate_limits) || formatCost(data)];
        console.log(line.filter(Boolean).join(' | '));
    } catch (error) {
        logError('表示を組み立てられません', error);
        console.log('? context');
    }
});
