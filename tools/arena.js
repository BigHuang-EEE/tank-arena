#!/usr/bin/env node
'use strict';
const fs = require('node:fs'), path = require('node:path'), { match } = require('../src/runner');
const { C, VERSION } = require('../src/engine');
const args = process.argv.slice(2), cmd = args.shift();
const opts = {};
const files = [];
while (args.length) {
    let a = args.shift();
    if (a.startsWith('--'))
        opts[a.slice(2)] = args.shift();
    else
        files.push(path.resolve(a));
}
const base = path.join(__dirname, '../bots');
if (!files.length)
    files.push(path.join(base, 'scout.js'), path.join(base, 'orbit.js'));
const seed = Number(opts.seed || 1), games = Number(opts.games || 6), maxTicks = Math.round(Number(opts.seconds || 90) * C.hz);
const maxActiveShells = Number(opts['max-shells'] || 0), maxAmmo = Number(opts['max-ammo'] || 0);
if (!Number.isSafeInteger(seed) || !Number.isSafeInteger(games) || games < 1 || games > 1000 || !Number.isSafeInteger(maxTicks) || maxTicks < 30 || maxTicks > 18000
    || !Number.isInteger(maxActiveShells) || maxActiveShells < 0 || maxActiveShells > 100
    || !Number.isInteger(maxAmmo) || maxAmmo < 0 || maxAmmo > 1000)
    throw Error('Invalid options');
if (!['match', 'tournament'].includes(cmd)) {
    console.log('node tools/arena.js match bots/scout.js bots/orbit.js --seed 5 [--max-shells 5] [--max-ammo 20] --replay replay.json\nnode tools/arena.js tournament bots/scout.js bots/orbit.js bots/rookie.js --games 10 --seed 100 [--max-shells 5] [--max-ammo 20]');
    process.exit(0);
}
if (files.length < 2 || files.length > 4 && cmd === 'match')
    throw Error('Need 2–4 bots for match; 2+ for tournament');
if (cmd === 'match') {
    const out = match(files, { seed, maxTicks, maxActiveShells, maxAmmo, record: !!opts.replay });
    if (opts.replay) {
        fs.writeFileSync(opts.replay, JSON.stringify(out.replay));
        delete out.replay;
    }
    console.log(JSON.stringify(out, null, 2));
}
else {
    const names = files.map((f, i) => `${path.basename(f, '.js')} [${i + 1}]`), stats = names.map(name => ({
        name,
        wins: 0,
        draws: 0,
        losses: 0,
        points: 0,
        elo: 1500,
        faults: 0
    })), results = [];
    for (let a = 0; a < files.length; a++)
        for (let b = a + 1; b < files.length; b++)
            for (let k = 0; k < games; k++) {
                let ids = k % 2 ? [b, a] : [a, b], s = (seed + Math.floor(k / 2)) >>> 0, r = match(ids.map(i => files[i]), { seed: s, maxTicks, maxActiveShells, maxAmmo, names: ids.map(i => names[i]) });
                let x = stats[ids[0]], y = stats[ids[1]], v = r.winner === null ? .5 : r.winner === 0 ? 1 : 0, expected = 1 / (1 + 10 ** ((y.elo - x.elo) / 400));
                x.elo += 24 * (v - expected);
                y.elo -= 24 * (v - expected);
                for (let [st, p, j] of [[x, v, 0], [y, 1 - v, 1]]) {
                    st.points += p;
                    st.faults += r.players[j].faults;
                    if (p === 1)
                        st.wins++;
                    else if (p === 0)
                        st.losses++;
                    else
                        st.draws++;
                }
                results.push({ ids, ...r });
            }
    const ranking = stats.sort((a, b) => b.points - a.points || b.elo - a.elo).map(x => ({ ...x, elo: Math.round(x.elo) }));
    console.table(ranking);
    if (opts.out)
        fs.writeFileSync(opts.out, JSON.stringify({
            version: VERSION,
            seed,
            games,
            maxTicks,
            ...(maxActiveShells ? { maxActiveShells } : {}),
            ...(maxAmmo ? { maxAmmo } : {}),
            ranking,
            results
        }, null, 2));
}
