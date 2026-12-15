#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const A = require('../src/engine');
const C = A.C;

const WEAPONS = ['shell', 'laser', 'chain', 'homing', 'scatter', 'frag', 'shrapnel'];
const SKILLS = ['laser', 'chain', 'homing', 'scatter', 'frag'];
const WEAPON_LABEL = {
    shell: '普通弹',
    laser: '激光',
    chain: '连环激光',
    homing: '追踪弹',
    scatter: '霰弹',
    frag: '爆裂弹直击',
    shrapnel: '爆裂破片',
    unknown: '未知'
};

function bucketOf(cols, rows) {
    const cells = cols * rows;
    return cells <= 30 ? 'small' : cells <= 53 ? 'medium' : 'large';
}

function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1, len2 = dx * dx + dy * dy;
    if (!len2) return Math.hypot(px - x1, py - y1);
    const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
}

function inferHitWeapon(hit, events, prevBullets, curBullets) {
    const beam = events.find(e => e.type === 'laser' && e.owner === hit.owner);
    if (beam) return beam.chain ? 'chain' : 'laser';
    const dt = 1 / C.hz;
    const survived = new Set(curBullets);
    let bestType = null, bestDist = Infinity;
    for (const b of prevBullets) {
        if (b.owner !== hit.owner) continue;
        // Prefer bullets that vanished on this tick; still allow multi-hit fallback.
        const vanishedPenalty = survived.has(b.ref) ? 40 : 0;
        const d = distToSegment(hit.x, hit.y, b.x, b.y, b.x + b.vx * dt, b.y + b.vy * dt) + vanishedPenalty;
        if (d < bestDist) {
            bestDist = d;
            bestType = b.type;
        }
    }
    if (bestType) return bestType;
    const fired = events.find(e => e.type === 'fire' && e.owner === hit.owner);
    return fired ? fired.weapon : 'shell';
}

function analyzeSeries(input) {
    const rawRounds = Array.isArray(input) ? input
        : input?.type === 'series' && Array.isArray(input.rounds) ? input.rounds
        : input?.frames ? [input] : null;
    if (!rawRounds || !rawRounds.length)
        throw Error('输入文件不包含有效对局数据');

    const stats = new Map();
    const ensure = name => {
        if (!stats.has(name)) {
            stats.set(name, {
                name,
                games: 0, wins: 0, draws: 0, losses: 0,
                kills: 0, deaths: 0, selfKills: 0, earlyDeaths: 0,
                shots: 0, hits: 0, survivalTicks: 0,
                buckets: { small: { g: 0, w: 0 }, medium: { g: 0, w: 0 }, large: { g: 0, w: 0 } },
                pickups: Object.fromEntries(SKILLS.map(k => [k, 0])),
                killsByWeapon: Object.fromEntries(WEAPONS.map(k => [k, 0])),
                deathsByWeapon: Object.fromEntries(WEAPONS.map(k => [k, 0])),
                killedBy: new Map(),
                lossesDetail: []
            });
        }
        return stats.get(name);
    };

    const publicRounds = [];
    const mapDist = { small: 0, medium: 0, large: 0 };
    let totalTicks = 0, totalDraws = 0, skipped = 0;

    for (let idx = 0; idx < rawRounds.length; idx++) {
        const rec = rawRounds[idx];
        if (!Array.isArray(rec.frames) || rec.version !== A.VERSION) {
            skipped++;
            continue;
        }
        const s = A.create({
            seed: rec.seed,
            players: rec.players,
            maxTicks: rec.maxTicks,
            maxActiveShells: rec.maxActiveShells || 0,
            maxAmmo: rec.maxAmmo || 0
        });
        const bucket = bucketOf(s.cols, s.rows);
        mapDist[bucket]++;
        const roundDeaths = [];
        const seatPickups = s.tanks.map(() => []);

        for (let f = 0; f < rec.frames.length && !s.done; f++) {
            const frame = rec.frames[f];
            for (let sub = 0; sub < C.decisionEvery && !s.done; sub++) {
                const prevBullets = s.bullets.map(b => ({ ref: b, x: b.x, y: b.y, vx: b.vx, vy: b.vy, owner: b.owner, type: b.type }));
                A.step(s, frame);

                const hitsByTarget = new Map();
                for (const e of s.events) {
                    if (e.type === 'pickup') {
                        seatPickups[e.target].push(e.skill);
                    } else if (e.type === 'hit') {
                        const weapon = inferHitWeapon(e, s.events, prevBullets, s.bullets);
                        if (!hitsByTarget.has(e.target)) hitsByTarget.set(e.target, []);
                        hitsByTarget.get(e.target).push({ owner: e.owner, weapon });
                    }
                }
                for (const e of s.events) {
                    if (e.type !== 'eliminated') continue;
                    const causes = hitsByTarget.get(e.target) || [];
                    const primary = causes[0] || { owner: null, weapon: 'unknown' };
                    const selfKill = causes.length > 0 && causes.every(c => c.owner === e.target);
                    const killerName = primary.owner === null ? null : s.tanks[primary.owner].name;
                    roundDeaths.push({
                        target: s.tanks[e.target].name,
                        targetSeat: e.target,
                        killer: killerName,
                        weapon: primary.weapon,
                        selfKill,
                        tick: s.tick
                    });
                }
            }
        }

        totalTicks += s.tick;
        if (s.winner === null) totalDraws++;
        const winnerName = s.winner === null ? null : s.tanks[s.winner].name;
        const roundNum = rec.round ?? idx + 1;

        for (const t of s.tanks) {
            const st = ensure(t.name);
            st.games++;
            st.buckets[bucket].g++;
            st.shots += t.shots;
            st.hits += t.hits;
            for (const sk of seatPickups[t.id]) st.pickups[sk] = (st.pickups[sk] || 0) + 1;

            const death = roundDeaths.find(d => d.targetSeat === t.id);
            const survTicks = death ? death.tick : s.tick;
            st.survivalTicks += survTicks;

            if (s.winner === t.id) {
                st.wins++;
                st.buckets[bucket].w++;
            } else if (s.winner === null) {
                st.draws++;
            } else {
                st.losses++;
            }

            if (death) {
                st.deaths++;
                if (death.tick < 10 * C.hz) st.earlyDeaths++;
                st.deathsByWeapon[death.weapon] = (st.deathsByWeapon[death.weapon] || 0) + 1;
                const killerKey = death.killer || '未知';
                st.killedBy.set(killerKey, (st.killedBy.get(killerKey) || 0) + 1);
                if (death.selfKill) {
                    st.selfKills++;
                } else if (death.killer) {
                    const kst = ensure(death.killer);
                    kst.kills++;
                    kst.killsByWeapon[death.weapon] = (kst.killsByWeapon[death.weapon] || 0) + 1;
                }
                st.lossesDetail.push({
                    round: roundNum,
                    seed: s.seed,
                    mapSize: `${s.cols}×${s.rows}`,
                    survivalSec: +(death.tick / C.hz).toFixed(1),
                    selfKill: death.selfKill,
                    killer: death.selfKill ? '自己' : (death.killer || '未知'),
                    weapon: death.weapon,
                    winnerName: winnerName || '平局'
                });
            }
        }

        publicRounds.push({
            round: roundNum,
            version: A.VERSION,
            seed: s.seed,
            maxTicks: s.maxTicks,
            ...(s.maxActiveShells ? { maxActiveShells: s.maxActiveShells } : {}),
            ...(s.maxAmmo ? { maxAmmo: s.maxAmmo } : {}),
            cols: s.cols,
            rows: s.rows,
            width: s.width,
            height: s.height,
            players: [...rec.players],
            winner: s.winner,
            winnerName,
            reason: s.reason,
            ticks: s.tick,
            deaths: roundDeaths,
            frames: rec.frames
        });
    }

    if (!publicRounds.length)
        throw Error('没有可解析的 v6 完整对局');

    const ranking = [...stats.values()].sort((a, b) =>
        b.wins - a.wins || b.kills - a.kills || a.selfKills - b.selfKills || a.name.localeCompare(b.name)
    );
    const names = ranking.map(x => x.name);
    const pct = (a, b) => b ? `${(a * 100 / b).toFixed(1)}%` : '-';
    const avgSec = (totalTicks / publicRounds.length / C.hz).toFixed(1);

    const ruleSets = [...new Set(publicRounds.map(r => {
        const parts = [];
        if (r.maxActiveShells) parts.push(`同场≤${r.maxActiveShells}发`);
        if (r.maxAmmo) parts.push(`携弹上限${r.maxAmmo}发`);
        return parts.join(' / ') || '无弹药限制';
    }))];
    const lines = [];
    lines.push(`# Tank Arena 系列赛复盘战报（共 ${publicRounds.length} 局）`);
    lines.push('');
    lines.push(`- 有效对局：**${publicRounds.length} 局**（平局 ${totalDraws} 局${skipped ? `，跳过不完整/旧版 ${skipped} 局` : ''}）`);
    lines.push(`- 场均时长：**${avgSec} 秒**`);
    lines.push(`- 弹药规则：**${ruleSets.join('；')}**`);
    lines.push(`- 地图尺寸分布：小图（≤30 格）${mapDist.small} 局 / 中图（31–53 格）${mapDist.medium} 局 / 大图（≥54 格）${mapDist.large} 局`);
    lines.push('');

    lines.push('## 1. 总排行榜');
    lines.push('');
    lines.push('| 排名 | 选手 | 场次 | 胜场 | 胜率 | 平局 | 击杀 | 命中率 | 场均存活 | 自杀 (占比) | 10s 内速死 |');
    lines.push('| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    ranking.forEach((p, i) => {
        const avgSurv = `${(p.survivalTicks / p.games / C.hz).toFixed(1)}s`;
        const selfRate = p.deaths ? `${p.selfKills} (${pct(p.selfKills, p.deaths)})` : '0';
        lines.push(`| ${i + 1} | ${p.name} | ${p.games} | ${p.wins} | ${pct(p.wins, p.games)} | ${p.draws} | ${p.kills} | ${pct(p.hits, p.shots)} | ${avgSurv} | ${selfRate} | ${p.earlyDeaths} |`);
    });
    lines.push('');

    lines.push('## 2. 击杀克制矩阵（行 = 击杀者，列 = 阵亡者，对角线 = 自杀）');
    lines.push('');
    lines.push(`| 击杀者 \\ 阵亡者 | ${names.join(' | ')} |`);
    lines.push(`| --- | ${names.map(() => '---:').join(' | ')} |`);
    for (const killer of names) {
        const row = names.map(victim => stats.get(victim).killedBy.get(killer) || 0);
        lines.push(`| ${killer} | ${row.join(' | ')} |`);
    }
    lines.push('');

    lines.push('## 3. 分地图尺寸胜率');
    lines.push('');
    lines.push('| 选手 | 小图胜率 (≤30格) | 中图胜率 (31–53格) | 大图胜率 (≥54格) |');
    lines.push('| --- | ---: | ---: | ---: |');
    for (const p of ranking) {
        const fmt = b => `${b.w}/${b.g} (${pct(b.w, b.g)})`;
        lines.push(`| ${p.name} | ${fmt(p.buckets.small)} | ${fmt(p.buckets.medium)} | ${fmt(p.buckets.large)} |`);
    }
    lines.push('');

    lines.push('## 4. 武器致死与技能球统计');
    lines.push('');
    lines.push('| 选手 | 主要死因（按武器） | 主要击杀武器 | 拾取技能球次数 |');
    lines.push('| --- | --- | --- | --- |');
    for (const p of ranking) {
        const topList = obj => Object.entries(obj)
            .filter(([, v]) => v > 0)
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([k, v]) => `${WEAPON_LABEL[k] || k} ${v}`)
            .join('、') || '无';
        const picked = SKILLS.map(k => p.pickups[k] ? `${WEAPON_LABEL[k]} ${p.pickups[k]}` : '').filter(Boolean).join('、') || '无';
        lines.push(`| ${p.name} | ${topList(p.deathsByWeapon)} | ${topList(p.killsByWeapon)} | ${picked} |`);
    }
    lines.push('');

    lines.push('## 5. 各选手典型败局清单（优先列出自杀与 10 秒内速死，供重放诊断）');
    lines.push('');
    for (const p of ranking) {
        lines.push(`### ${p.name}`);
        const picked = [...p.lossesDetail].sort((a, b) =>
            (b.selfKill - a.selfKill) || (a.survivalSec - b.survivalSec) || (a.round - b.round)
        ).slice(0, 10);
        if (!picked.length) {
            lines.push('- 无阵亡记录。');
        } else {
            for (const d of picked) {
                const tag = d.selfKill ? '【自杀】' : d.survivalSec < 10 ? '【速死】' : '';
                lines.push(`- ${tag}第 ${d.round} 局 | 种子 \`${d.seed}\` | ${d.mapSize} | 存活 ${d.survivalSec}s | 死于 ${d.killer} 的${WEAPON_LABEL[d.weapon] || d.weapon}（本局胜者：${d.winnerName}）`);
            }
        }
        lines.push('');
    }

    const reportMd = lines.join('\n');
    const replayPack = {
        type: 'series',
        version: A.VERSION,
        roundsCount: publicRounds.length,
        rounds: publicRounds
    };
    return { ranking, reportMd, replayPack };
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const inputPath = args.shift();
    if (!inputPath) {
        console.log('Usage: node tools/analyze-series.js <tank-series.json> [--out-dir review] [--prefix round1]');
        process.exit(1);
    }
    let outDir = 'review', prefix = 'round1';
    while (args.length) {
        const flag = args.shift();
        if (flag === '--out-dir') outDir = args.shift();
        else if (flag === '--prefix') prefix = args.shift();
    }
    const raw = JSON.parse(fs.readFileSync(path.resolve(inputPath), 'utf8'));
    const { ranking, reportMd, replayPack } = analyzeSeries(raw);
    const dest = path.resolve(outDir);
    fs.mkdirSync(dest, { recursive: true });
    const reportPath = path.join(dest, `${prefix}-report.md`);
    const replayPath = path.join(dest, `${prefix}-replays.json`);
    fs.writeFileSync(reportPath, reportMd);
    fs.writeFileSync(replayPath, JSON.stringify(replayPack));

    console.table(ranking.map(p => ({
        选手: p.name,
        场次: p.games,
        胜场: p.wins,
        胜率: p.games ? `${(p.wins * 100 / p.games).toFixed(1)}%` : '-',
        击杀: p.kills,
        自杀: p.selfKills,
        '10s速死': p.earlyDeaths,
        场均存活: `${(p.survivalTicks / p.games / C.hz).toFixed(1)}s`
    })));
    console.log(`已生成复盘战报: ${reportPath}`);
    console.log(`已生成公开回放: ${replayPath}`);
}

module.exports = { analyzeSeries };
