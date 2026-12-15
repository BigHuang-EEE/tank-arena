'use strict';
const vm = require('node:vm'), fs = require('node:fs'), A = require('./engine');
function loadBot(file, seed, id) {
    const source = fs.readFileSync(file, 'utf8');
    if (Buffer.byteLength(source) > 128 * 1024)
        throw Error('Bot exceeds 128 KiB');
    const context = vm.createContext(Object.create(null), { codeGeneration: { strings: false, wasm: false } });
    const run = (code, ms = 50) => vm.runInContext(code, context, { timeout: ms });
    run(`let _r=${seed >>> 0}; Math.random=()=>{_r=(_r+0x6D2B79F5)>>>0;let t=_r;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296}; Date=undefined;`, 100);
    run(source, 500);
    run(`var __bot=createBot({seed:${seed >>> 0},playerId:${id}});if(!__bot||typeof __bot.step!=='function')throw Error('Missing step');`, 500);
    let faults = 0;
    return { get faults() {
            return faults;
        }, step(o) {
            try {
                if (faults >= 5)
                    return {};
                let out = run(`JSON.stringify(__bot.step(${JSON.stringify(o)}))`, 50);
                return A.clean(JSON.parse(out || '{}'));
            }
            catch (e) {
                faults++;
                return {};
            }
        } };
}
function match(files, { seed = 1, maxTicks = A.C.maxTicks, maxActiveShells = 0, maxAmmo = 0, record = false, names = files.map(f => require('path').basename(f, '.js')) } = {}) {
    const state = A.create({ seed, players: names, maxTicks, maxActiveShells, maxAmmo }), bots = files.map((f, i) => loadBot(f, (seed ^ Math.imul(i + 1, 0x9E3779B9)) >>> 0, i));
    let actions = [], frames = [];
    while (!state.done) {
        if (state.tick % A.C.decisionEvery === 0) {
            actions = bots.map((b, i) => state.tanks[i].alive ? b.step(A.observe(state, i)) : {});
            if (record)
                frames.push(actions.map(A.clean));
        }
        A.step(state, actions);
    }
    const rules = {
        ...(maxActiveShells ? { maxActiveShells } : {}),
        ...(maxAmmo ? { maxAmmo } : {})
    };
    return { seed, winner: state.winner, reason: state.reason, ticks: state.tick, ...rules, players: state.tanks.map((t, i) => ({
            name: t.name,
            hp: t.hp,
            ...(maxAmmo ? { ammo: t.ammo } : {}),
            score: t.score,
            kills: t.kills,
            shots: t.shots,
            hits: t.hits,
            faults: bots[i].faults
        })), ...(record ? { replay: { version: A.VERSION, seed, maxTicks, ...rules, players: names, frames } } : {}) };
}
module.exports = { loadBot, match };
