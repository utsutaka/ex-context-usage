let input = '';
process.stdin.on('data', chunk => input += chunk);
process.stdin.on('end', () => {
    let data;
    try { data = JSON.parse(input); } catch {
        process.stdout.write('? context\n');
        process.exit(0);
    }

    const ctx = data.context_window || {};
    const windowSize = ctx.context_window_size || 200000;
    const totalK = Math.round(windowSize / 1000);
    const modelRaw = (data.model && data.model.display_name) || '';
    const model = modelRaw.replace(/^Claude\s+/i, '');
    const modelSuffix = model ? ` | ${model}` : '';

    // resets_at (Unix epoch秒) までの残り時間を表示用にフォーマットする
    const fmtRemain = (resetsAt, unit) => {
        if (typeof resetsAt !== 'number') return null;
        const diffSec = Math.max(0, resetsAt - Date.now() / 1000);
        if (unit === 'hm') {
            const h = Math.floor(diffSec / 3600);
            const m = Math.round((diffSec % 3600) / 60);
            return h > 0 ? `${h}h${m}m` : `${m}m`;
        }
        const d = Math.round(diffSec / 86400);
        return d >= 1 ? `${d}d` : `${Math.round(diffSec / 3600)}h`;
    };

    // rate_limits はClaude.ai Pro/Maxサブスクライバーのみ、最初のAPI応答後にのみ出現する
    const rl = data.rate_limits || {};
    const fiveH = rl.five_hour?.used_percentage;
    const week  = rl.seven_day?.used_percentage;
    const rlParts = [];
    if (fiveH != null) {
        const remain = fmtRemain(rl.five_hour?.resets_at, 'hm');
        rlParts.push(`5h:${Math.round(fiveH)}%${remain ? `(残${remain})` : ''}`);
    }
    if (week != null) {
        const remain = fmtRemain(rl.seven_day?.resets_at, 'd');
        rlParts.push(`7d:${Math.round(week)}%${remain ? `(残${remain})` : ''}`);
    }
    const rlSuffix = rlParts.length ? ` | ${rlParts.join(' ')}` : '';

    if (!ctx.current_usage) {
        process.stdout.write(`-- / ${totalK}K (--)${modelSuffix}${rlSuffix}\n`);
        process.exit(0);
    }

    const pct    = Math.round(ctx.used_percentage || 0);
    const usedK  = Math.round((ctx.total_input_tokens || 0) / 1000);
    const icon   = pct >= 90 ? '🔴' : pct >= 70 ? '🟡' : '🟢';
    const GREEN  = '\x1b[32m', YELLOW = '\x1b[33m', RED = '\x1b[31m', RESET = '\x1b[0m';
    const color  = pct >= 90 ? RED : pct >= 70 ? YELLOW : GREEN;

    process.stdout.write(`${icon} ${color}${usedK}K / ${totalK}K (${pct}%)${RESET}${modelSuffix}${rlSuffix}\n`);
    process.exit(0);
});
