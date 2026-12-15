'use strict';
const $ = id => document.getElementById(id), canvas = $('arena'), ctx = canvas.getContext('2d'), A = Arena, C = A.C, colors = ['#16836b', '#8850be', '#287ac7', '#d67824'];
const bots = new Map(Object.entries(BUILTINS));
const keys = new Set();
const fireTaps = new Set();
const singleKeys = { up: ['w', 'arrowup'], down: ['s', 'arrowdown'], left: ['a', 'arrowleft'], right: ['d', 'arrowright'], fire: [' '] };
const dualKeys = [
    { up: ['w'], down: ['s'], left: ['a'], right: ['d'], fire: [' ', 'q'] },
    { up: ['arrowup'], down: ['arrowdown'], left: ['arrowleft'], right: ['arrowright'], fire: ['enter', '/'] }
];
let bindings = [], replayIndex = null;
const roundDelay = 1500, maxReplayFrames = 18000, maxReplayBytes = 8 * 1024 * 1024, maxSeriesBytes = 32 * 1024 * 1024;
let roundsPlayed = 0, wins = [], nextRoundAt = null, lastReplay = null, seriesRounds = [], seriesMode = 'endless', loadedSeries = null;
let mouseDown = false, mouseRight = false, mouseActive = false, mousePos = null, lastMouseClient = null;
let state, controllers = [], actions = [], running = false, started = false, last = 0, acc = 0, frames = [], replay = null, initial = null, logs = [], choices = ['human', 'scout', 'orbit', 'viper'], faults = [];
const mouseSteerEnabled = () => bindings[0] === singleKeys && $('mouseControl')?.checked !== false;
const inSeries = () => !replay && $('mode').value !== 'single';
const champion = () => ($('mode').value === 'first5' && wins.some(n => n >= 5)) || ($('mode').value === 'arena66' && roundsPlayed >= 66);
const arenaWidth = () => state?.width || C.width;
const arenaHeight = () => state?.height || C.height;
let batchRunning = false, batchStop = false;
const label = k => ({ human: '玩家', scout: 'Scout', orbit: 'Orbit', rookie: 'Rookie', viper: 'Viper', codex: 'Codex', antigravity: 'Antigravity', grok: 'Grok' }[k] || k);
function renderSlots() {
    let old = [...document.querySelectorAll('.slot select')].map(x => x.value);
    old.forEach((x, i) => choices[i] = x);
    $('slots').replaceChildren();
    for (let i = 0; i < +$('count').value; i++) {
        let row = document.createElement('div');
        row.className = 'slot';
        let dot = document.createElement('span');
        dot.className = 'dot';
        dot.style.setProperty('--c', colors[i]);
        let sel = document.createElement('select');
        sel.setAttribute('aria-label', `参赛者 ${i + 1}`);
        for (let k of ['human', ...bots.keys()]) {
            let opt = new Option(label(k), k);
            sel.add(opt);
        }
        sel.value = choices[i] || 'scout';
        sel.onchange = () => {
            choices[i] = sel.value;
            resetSeries();
        };
        row.append(dot, sel);
        $('slots').append(row);
    }
}
function selected() {
    return [...document.querySelectorAll('.slot select')].map(x => x.value);
}
function makeBot(k, seed, i, controls) {
    if (k === 'human')
        return { step: o => human(controls, o) };
    let source = bots.get(k);
    if (!source)
        throw Error('Unknown bot');
    const math = Object.create(Math);
    math.random = A.rng(seed);
    const b = new Function('Math', 'Date', `"use strict";\n${source}\nreturn createBot({seed:${seed},playerId:${i}});`)(math, undefined);
    if (!b || typeof b.step !== 'function')
        throw Error('Missing createBot().step()');
    return b;
}
function human(controls, o) {
    const down = names => names.some(key => keys.has(key));
    let turn = down(controls.right) - down(controls.left);
    let throttle = down(controls.up) - down(controls.down);
    if (!turn && !throttle && controls === singleKeys && mouseActive && mousePos && mouseSteerEnabled() && o?.self) {
        const dx = mousePos.x - o.self.x, dy = mousePos.y - o.self.y, d = Math.hypot(dx, dy);
        const err = A.angle(Math.atan2(dy, dx) - o.self.angle);
        const maxTurn = C.turn * C.decisionEvery / C.hz;
        turn = d > 10 ? A.clamp(err / maxTurn, -1, 1) : 0;
        if (mouseRight)
            throttle = -.85;
        else if (d <= 34 || Math.abs(err) > 1.15)
            throttle = 0;
        else
            throttle = A.clamp((d - 34) / 56, .25, 1) * Math.max(.2, Math.cos(err));
    }
    return {
        turn,
        throttle,
        fire: fireTaps.delete(controls) || down(controls.fire) || (controls === singleKeys && mouseDown)
    };
}
const skillNames = { laser: '激光炮', chain: '连环激光炮', homing: '追踪炮弹', scatter: '扇形霰弹', frag: '爆裂弹' };
const skillColors = { laser: '#e34d62', chain: '#9a44d3', homing: '#dd8818', scatter: '#257dc0', frag: '#e35927' };
const effects = createEffects(ctx, A, colors, skillColors);
const interpolation = createInterpolator(A);
const sound = createSound(window);
function freshSeed() {
    let n = new Uint32Array(1);
    crypto.getRandomValues(n);
    $('seed').value = n[0];
}
function syncSeriesLabel() {
    if (!$('saveSeries')) return;
    const n = seriesRounds.length;
    $('saveSeries').textContent = n ? `导出系列赛 (${n})` : '导出系列赛';
}
function ruleSummary(s) {
    const parts = [];
    if (s?.maxActiveShells) parts.push(`同场≤${s.maxActiveShells}`);
    if (s?.maxAmmo) parts.push(`携弹 ${s.maxAmmo}`);
    return parts.join(' · ');
}
function recordSeriesRound(s, names, recFrames, modeName) {
    seriesMode = modeName;
    seriesRounds.push({
        round: seriesRounds.length + 1,
        version: A.VERSION,
        seed: s.seed,
        maxTicks: s.maxTicks,
        ...(s.maxActiveShells ? { maxActiveShells: s.maxActiveShells } : {}),
        ...(s.maxAmmo ? { maxAmmo: s.maxAmmo } : {}),
        cols: s.cols,
        rows: s.rows,
        width: s.width,
        height: s.height,
        players: [...names],
        winner: s.winner,
        winnerName: s.winner === null ? null : s.tanks[s.winner].name,
        reason: s.reason,
        ticks: s.tick,
        frames: recFrames ? recFrames.slice() : null
    });
    syncSeriesLabel();
}
function resetSeries() {
    roundsPlayed = 0;
    wins = selected().map(() => 0);
    seriesRounds = [];
    seriesMode = $('mode').value;
    syncSeriesLabel();
    safeSetup();
}
function configurePlayers(ks) {
    const humanSeats = ks.flatMap((k, i) => k === 'human' ? [i] : []);
    const count = humanSeats.length;
    bindings = count === 1 ? [singleKeys] : count === 2 ? dualKeys : [];
    $('soloKeys').hidden = count !== 1;
    $('duoKeys').hidden = count !== 2;
    $('watchKeys').hidden = count !== 0;
    const names = ks.map(label), controls = [];
    if (!replay) {
        const seats = [...document.querySelectorAll('.slot select')];
        seats.forEach((seat, i) => {
            const player = humanSeats.indexOf(i);
            if (player >= 0) {
                controls[i] = bindings[player];
                if (count === 2) names[i] = `玩家 ${player + 1}`;
            }
            if (seat.options) seat.options[0].text = player >= 0 ? names[i] : '玩家';
        });
    }
    if (count > 2) throw Error('本地最多支持 2 个玩家席位');
    return { names, controls };
}
function setup(rep = null, index = null) {
    nextRoundAt = null;
    running = false;
    started = false;
    acc = 0;
    actions = [];
    frames = [];
    logs = [];
    effects.clear();
    interpolation.clear();
    clearInput();
    replay = rep;
    replayIndex = index;
    if (!rep) {
        loadedSeries = null;
        if ($('seriesRound')) {
            $('seriesRound').hidden = true;
            $('seriesRound').replaceChildren();
        }
    }
    $('replayProgress').hidden = !rep;
    const ks = rep ? [] : selected();
    const players = configurePlayers(ks);
    const names = rep ? rep.players : players.names;
    const seed = rep ? rep.seed : Number($('seed').value) >>> 0;
    const maxTicks = rep ? rep.maxTicks : +$('seconds').value * C.hz;
    const maxActiveShells = rep ? (rep.maxActiveShells || 0) : +($('maxShells')?.value || 0);
    const maxAmmo = rep ? (rep.maxAmmo || 0) : +($('maxAmmo')?.value || 0);
    initial = {
        version: A.VERSION,
        seed,
        maxTicks,
        ...(maxActiveShells ? { maxActiveShells } : {}),
        ...(maxAmmo ? { maxAmmo } : {}),
        players: names
    };
    state = A.create({ seed, players: names, maxTicks, maxActiveShells, maxAmmo });
    controllers = ks.map((k, i) => makeBot(k, (seed ^ Math.imul(i + 1, 0x9E3779B9)) >>> 0, i, players.controls[i]));
    faults = names.map(() => 0);
    $('winner').textContent = '';
    $('status').textContent = '准备开始';
    $('pause').textContent = '暂停';
    $('speed').value = '1';
    $('log').textContent = '';
    draw();
    updateScores();
}
function safeSetup(rep = null, index = null) {
    try {
        setup(rep, index);
        $('step').disabled = false;
        $('save').disabled = false;
        return true;
    }
    catch (e) {
        running = false;
        $('step').disabled = true;
        $('save').disabled = true;
        $('status').textContent = e.message;
        return false;
    }
}
function tick() {
    if (state.done)
        return;
    if (state.tick % C.decisionEvery === 0) {
        if (replay)
            actions = replay.frames[state.tick / C.decisionEvery] || [];
        else {
            actions = controllers.map((b, i) => {
                if (!state.tanks[i].alive || faults[i] >= 5)
                    return {};
                try {
                    return A.clean(b.step(A.observe(state, i)));
                }
                catch (e) {
                    faults[i]++;
                    if (faults[i] === 1)
                        log(`${state.tanks[i].name}: controller error`);
                    return {};
                }
            });
            // Discard an incomplete recording without ending the unlimited match.
            if (frames?.length === maxReplayFrames)
                frames = null;
            frames?.push(actions.map(A.clean));
        }
    }
    interpolation.capture(state);
    A.step(state, actions);
    effects.capture(state, interpolation.previousTanks());
    sound.play(state.events, state.done, state.winner);
    for (let e of state.events) {
        if (e.type === 'pickup')
            log(`${state.tanks[e.target].name} 拾取 ${skillNames[e.skill]}`);
        if (e.type === 'eliminated')
            log(`${state.tanks[e.target].name} 出局`);
    }
    if (state.done) {
        lastReplay = replay || { ...initial, frames };
        if (!replay)
            recordSeriesRound(state, initial.players, frames, $('mode').value);
        if (inSeries()) {
            roundsPlayed++;
            if (state.winner !== null)
                wins[state.winner]++;
            if (running && !champion())
                nextRoundAt = last + roundDelay;
        }
        running = false;
        showResult();
    }
}
function resultText() {
    if (inSeries() && champion() && $('mode').value === 'arena66') {
        const top = Math.max(...wins), leaders = state.tanks.filter(t => wins[t.id] === top);
        return leaders.length === 1 ? `${leaders[0].name} 夺冠（${top}/66 胜）` : `66 局擂台并列第一（${top} 胜）`;
    }
    if (state.winner === null) return '平局';
    const name = state.tanks[state.winner].name;
    return inSeries() && champion() ? `${name} 获胜 · 总冠军` : `${name} 获胜`;
}
function showResult() {
    const result = resultText();
    $('winner').textContent = result;
    $('status').textContent = nextRoundAt !== null ? `${result}，即将开始下一局`
        : inSeries() && champion() ? '系列赛结束（可点击「导出系列赛」保存全量数据）' : '比赛结束';
    log(result);
}
function log(s) {
    logs.push(s);
    $('log').textContent = logs.slice(-8).join('\n');
    $('log').scrollTop = $('log').scrollHeight;
}
function caption(text, x, y) {
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#fff';
    ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y, 100);
    ctx.fillText(text, x, y, 100);
}
function resultCard() {
    const W = arenaWidth(), H = arenaHeight();
    const series = inSeries(), champ = series && champion();
    const width = Math.min(W - 24, series ? Math.max(352, 136 * state.tanks.length) : 292);
    const height = series ? (champ ? 124 : 112) : 68, x = (W - width) / 2;
    const dead = state.tanks.filter(t => !t.alive && Math.abs(t.x - W / 2) < width / 2 + 65);
    const y = [64, 22, (H - height) / 2, H - height - 22]
        .find(top => top >= 12 && top + height <= H - 12 && dead.every(t => t.y < top - 65 || t.y > top + height + 65)) ?? Math.max(16, (H - height) / 2);
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = 'rgba(255,255,252,.96)';
    ctx.strokeStyle = '#343430';
    ctx.lineWidth = 1.25;
    if (ctx.roundRect) {
        ctx.beginPath();
        ctx.roundRect(0, 0, width, height, 8);
        ctx.fill();
        ctx.stroke();
    } else {
        ctx.fillRect(0, 0, width, height);
        ctx.strokeRect(0, 0, width, height);
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 24px system-ui';
    ctx.fillStyle = '#181818';
    ctx.fillText(resultText(), width / 2, 31, width - 36);
    if (series) {
        ctx.fillStyle = '#e5e4dd';
        ctx.fillRect(16, 52, width - 32, 1);
        const cell = (width - 24) / state.tanks.length;
        for (const t of state.tanks) {
            const cx = 12 + cell * (t.id + .5);
            if (t.id > 0) {
                ctx.fillStyle = '#e5e4dd';
                ctx.fillRect(12 + cell * t.id, 60, 1, 34);
            }
            ctx.font = '600 12px system-ui';
            ctx.fillStyle = colors[t.id];
            ctx.fillText(t.name, cx, 67, cell - 16);
            ctx.font = '700 18px ui-monospace, SFMono-Regular, Consolas, monospace';
            ctx.fillStyle = '#181818';
            ctx.fillText(String(wins[t.id]), cx, 87);
        }
        if (champ) {
            ctx.font = '500 11px system-ui';
            ctx.fillStyle = '#5b5b55';
            ctx.fillText('按 R 或点击「开始比赛」开始新系列赛', width / 2, height - 13);
        }
    }
    if (nextRoundAt !== null) {
        ctx.fillStyle = '#deded8';
        ctx.fillRect(16, height - 9, width - 32, 3);
        ctx.fillStyle = '#343430';
        ctx.fillRect(16, height - 9, (width - 32) * A.clamp((nextRoundAt - last) / roundDelay, 0, 1), 3);
    }
    ctx.restore();
}
function drawGrid() {
    const W = arenaWidth(), H = arenaHeight();
    ctx.save();
    ctx.strokeStyle = 'rgba(24,24,27,.035)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = C.cell; x < W; x += C.cell) {
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
    }
    for (let y = C.cell; y < H; y += C.cell) {
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
    }
    ctx.stroke();
    ctx.restore();
}
function drawSpawnBeacons(view) {
    if (replay || !started || view.done || view.tick >= 24) return;
    const ks = selected(), p = view.tick / 24;
    ctx.save();
    for (const t of view.tanks) {
        if (!t.alive || ks[t.id] !== 'human') continue;
        ctx.strokeStyle = colors[t.id];
        ctx.globalAlpha = (1 - p) * .65;
        ctx.lineWidth = 2.5 - p * 1.5;
        ctx.beginPath();
        ctx.arc(t.x, t.y, 19 + p * 22, 0, Math.PI * 2);
        ctx.stroke();
    }
    ctx.restore();
}
function drawMouseReticle(view) {
    if (replay || !running || view.done || !mouseActive || !mousePos || !mouseSteerEnabled()) return;
    const ks = selected(), seat = ks.indexOf('human');
    if (seat < 0 || !view.tanks[seat]?.alive) return;
    const { x, y } = mousePos;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = 'rgba(24,24,27,.45)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, 7, 0, Math.PI * 2);
    ctx.moveTo(-11, 0); ctx.lineTo(-5, 0);
    ctx.moveTo(5, 0); ctx.lineTo(11, 0);
    ctx.moveTo(0, -11); ctx.lineTo(0, -5);
    ctx.moveTo(0, 5); ctx.lineTo(0, 11);
    ctx.stroke();
    ctx.fillStyle = colors[seat];
    ctx.beginPath();
    ctx.arc(0, 0, 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}
function draw(alpha = 1) {
    if (!state) return;
    const W = arenaWidth(), H = arenaHeight();
    canvas.style?.setProperty('--mw', String(W));
    canvas.style?.setProperty('--mh', String(H));
    const dpr = ctx.setTransform ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const width = Math.round(W * dpr), height = Math.round(H * dpr);
    if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
        ctx.setTransform?.(dpr, 0, 0, dpr, 0, 0);
    }
    const view = interpolation.sample(state, alpha);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    effects.shake();
    drawGrid();
    effects.ground(view);
    ctx.fillStyle = '#181818';
    for (const w of view.walls)
        ctx.fillRect(w.x, w.y, w.w, w.h);
    effects.guides(view);
    for (const p of view.pickups) effects.pickup(p);
    for (const b of view.bullets) effects.bullet(b);
    drawSpawnBeacons(view);
    drawMouseReticle(view);
    for (const t of view.tanks) {
        if (!t.alive) continue;
        effects.tank(t);
        ctx.fillStyle = colors[t.id];
        ctx.font = '600 12px system-ui';
        ctx.textAlign = 'center';
        const baseName = t.name.split(' ·')[0];
        caption(typeof t.ammo === 'number' ? `${baseName} · ${t.ammo}` : baseName, Math.min(W - 55, Math.max(55, t.x)), t.y < 44 ? t.y + 32 : t.y - 23);
        if (t.skill) {
            ctx.fillStyle = skillColors[t.skill];
            ctx.font = 'bold 11px system-ui';
            caption(skillNames[t.skill], Math.min(W - 38, Math.max(38, t.x)), t.y > H - 42 ? t.y - 39 : t.y < 44 ? t.y + 47 : t.y + 31);
        }
    }
    effects.draw();
    ctx.restore();
    if (state.done) resultCard();
}
window.addEventListener('resize', () => draw());
function updateScores() {
    if (replay) {
        $('seek').max = replay.frames.length;
        $('seek').value = state.done ? replay.frames.length : Math.floor(state.tick / C.decisionEvery);
        $('replayTime').textContent = `${replayTime(state.tick)} / ${replayTime(replayIndex.total)}`;
    }
    const seconds = state.maxTicks === 0 ? Math.floor(state.tick / C.hz) : Math.ceil((state.maxTicks - state.tick) / C.hz);
    $('clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    $('round').hidden = !inSeries();
    const curRound = roundsPlayed + (state.done ? 0 : 1);
    $('round').textContent = $('mode').value === 'arena66' ? `第 ${Math.min(66, curRound)}/66 局` : `第 ${curRound} 局`;
    if ($('mapSize')) $('mapSize').textContent = `${state.cols ?? arenaWidth() / C.cell}×${state.rows ?? arenaHeight() / C.cell}`;
    if ($('ruleTag')) {
        const tag = ruleSummary(state);
        $('ruleTag').textContent = tag;
        $('ruleTag').hidden = !tag;
    }
    $('scores').replaceChildren();
    for (let t of state.tanks) {
        let el = document.createElement('div');
        el.className = 'fighter';
        let title = document.createElement('div');
        title.className = 'fighter-title';
        let name = document.createElement('span');
        name.textContent = t.name;
        name.style.color = colors[t.id];
        let hp = document.createElement('span');
        hp.textContent = t.alive ? (t.skill ? skillNames[t.skill] : t.chainLeft ? '连环激光发射中' : t.ammo === 0 ? '弹药耗尽' : '存活') : 'OUT';
        title.append(name);
        if (inSeries()) {
            const count = document.createElement('span');
            count.className = 'wins';
            count.textContent = `胜场 ${wins[t.id]}`;
            title.append(count);
        }
        title.append(hp);
        let bar = document.createElement('div');
        bar.className = 'health';
        bar.style.background = t.alive ? colors[t.id] : '';
        let stat = document.createElement('div');
        stat.className = 'stat';
        let statText = `得分 ${t.score} · 命中 ${t.hits}/${t.shots} · 击败 ${t.kills}`;
        if (state.maxActiveShells > 0) {
            const active = state.bullets.filter(b => b.owner === t.id && b.type === 'shell').length;
            statText += ` · 在场 ${active}/${state.maxActiveShells}`;
        }
        if (typeof t.ammo === 'number')
            statText += ` · 余弹 ${t.ammo}/${state.maxAmmo}`;
        stat.textContent = statText;
        el.append(title, bar, stat);
        $('scores').append(el);
    }
}
function loop(now) {
    let dt = Math.min(100, now - (last || now));
    last = now;
    const fading = effects.advance(dt);
    // Use the animation clock for the intermission, independent of simulation speed.
    if (nextRoundAt !== null && now >= nextRoundAt)
        start();
    else if (running) {
        const speed = +$('speed').value || 1;
        const stepMs = 1000 / C.hz;
        // Scale per-frame step budget with speed so 8x/16x/32x keep pace without runaway backlog.
        const maxSteps = Math.max(16, Math.ceil(speed * 3));
        acc += dt * speed;
        let n = 0;
        while (acc >= stepMs && n < maxSteps && !state.done) {
            tick();
            acc -= stepMs;
            n++;
        }
        if (n >= maxSteps && acc >= stepMs && !state.done)
            acc = 0;
        draw(running ? A.clamp(acc / stepMs, 0, 1) : 1);
        if (n)
            updateScores();
    }
    else if (fading || nextRoundAt !== null)
        draw();
    requestAnimationFrame(loop);
}
function start() {
    if (champion()) {
        wins.fill(0);
        roundsPlayed = 0;
        seriesRounds = [];
        syncSeriesLabel();
    }
    if (!$('lockSeed').checked)
        freshSeed();
    const speed = $('speed').value;
    if (!safeSetup())
        return;
    $('speed').value = speed;
    started = true;
    running = true;
    $('status').textContent = '比赛进行中';
    $('pause').textContent = '暂停';
    canvas.focus({ preventScroll: true });
    log('比赛开始');
}
function cancelNextRound() {
    if (nextRoundAt === null)
        return;
    nextRoundAt = null;
    $('status').textContent = '连战已暂停';
    $('pause').textContent = '继续';
    draw();
}
function pause() {
    cancelNextRound();
    if (!running)
        return;
    running = false;
    clearInput();
    interpolation.clear();
    acc = 0;
    draw();
    $('pause').textContent = '继续';
    $('status').textContent = '已暂停';
}
$('start').onclick = start;
$('pause').onclick = () => {
    if (running || nextRoundAt !== null)
        return pause();
    if (!started)
        return;
    if (state.done) {
        if (inSeries() && !champion())
            start();
        return;
    }
    running = true;
    canvas.focus({ preventScroll: true });
    $('pause').textContent = '暂停';
    $('status').textContent = replay ? '正在回放' : '比赛进行中';
};
$('step').onclick = () => {
    cancelNextRound();
    if (state.done)
        return;
    started = true;
    running = false;
    acc = 0;
    $('pause').textContent = '继续';
    tick();
    interpolation.clear();
    draw();
    updateScores();
    if (!state.done)
        $('status').textContent = '单步模式';
};
$('reset').onclick = () => {
    if (!$('lockSeed').checked)
        freshSeed();
    resetSeries();
};
function batchRoundsCount() {
    const raw = Math.round(Number($('batchRounds')?.value));
    const n = Number.isFinite(raw) ? A.clamp(raw, 1, 1000) : 66;
    if ($('batchRounds')) $('batchRounds').value = String(n);
    return n;
}
function syncBatchLabel() {
    if (!batchRunning) $('batch').textContent = `运行 ${batchRoundsCount()} 场 AI 擂台`;
}
$('count').onchange = () => {
    renderSlots();
    resetSeries();
};
if ($('batchRounds')) $('batchRounds').onchange = syncBatchLabel;
$('lockSeed').onchange = $('seed').oninput = cancelNextRound;
$('seed').onchange = () => {
    $('lockSeed').checked = true;
    safeSetup();
};
$('mode').onchange = $('seconds').onchange = resetSeries;
if ($('maxShells')) $('maxShells').onchange = resetSeries;
if ($('maxAmmo')) $('maxAmmo').onchange = resetSeries;
function clearInput() {
    keys.clear();
    fireTaps.clear();
    mouseDown = false;
    mouseRight = false;
    mouseActive = false;
}
function pointerToArena(e) {
    const rect = canvas.getBoundingClientRect?.();
    if (!rect || !rect.width || !rect.height) return null;
    return {
        x: A.clamp((e.clientX - rect.left) * arenaWidth() / rect.width, 0, arenaWidth()),
        y: A.clamp((e.clientY - rect.top) * arenaHeight() / rect.height, 0, arenaHeight())
    };
}
if ($('mouseControl')) $('mouseControl').onchange = () => {
    if (!$('mouseControl').checked) mouseActive = mouseRight = false;
    if (running) canvas.focus({ preventScroll: true });
};
function toggleSound() {
    const muted = sound.toggle();
    $('mute').setAttribute('aria-pressed', String(muted));
    $('soundLabel').textContent = muted ? '音效关' : '音效开';
    if (running) canvas.focus({ preventScroll: true });
}
$('mute').onclick = toggleSound;
window.addEventListener('pointerdown', sound.unlock);
window.addEventListener('keydown', e => {
    sound.unlock();
    const focus = document.activeElement.tagName;
    if (e.altKey || e.ctrlKey || e.metaKey || $('guide').open || ['INPUT', 'SELECT', 'TEXTAREA'].includes(focus))
        return;
    const k = e.key.toLowerCase();
    const shortcut = { p: $('pause').onclick, r: start, m: toggleSound }[k];
    if (shortcut) {
        if (!e.repeat) shortcut();
        e.preventDefault();
        return;
    }
    if (focus === 'BUTTON') return;
    for (const controls of bindings) {
        if (!Object.values(controls).some(names => names.includes(k))) continue;
        keys.add(k);
        if (controls === singleKeys && !controls.fire.includes(k))
            mouseActive = false;
        if (controls.fire.includes(k) && !e.repeat && running)
            fireTaps.add(controls);
        e.preventDefault();
    }
});
window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', clearInput);
canvas.onpointerleave = () => {
    mouseDown = false;
    mouseRight = false;
    mouseActive = false;
};
canvas.onpointermove = e => {
    const pos = pointerToArena(e);
    if (!pos) return;
    mousePos = pos;
    if (mouseSteerEnabled()) {
        if (!lastMouseClient || Math.hypot(e.clientX - lastMouseClient.x, e.clientY - lastMouseClient.y) >= 4) {
            mouseActive = true;
            lastMouseClient = { x: e.clientX, y: e.clientY };
        }
    }
};
canvas.onpointerdown = e => {
    const pos = pointerToArena(e);
    if (pos) mousePos = pos;
    if (e.button === 0) {
        mouseDown = bindings[0] === singleKeys;
        if (mouseDown && running) fireTaps.add(singleKeys);
        canvas.focus({ preventScroll: true });
    } else if (e.button === 2 && mouseSteerEnabled()) {
        mouseRight = true;
        mouseActive = true;
        canvas.focus({ preventScroll: true });
    }
};
canvas.oncontextmenu = e => {
    if (mouseSteerEnabled()) e.preventDefault();
};
window.addEventListener('pointerup', e => {
    if (!e || e.button === 0) mouseDown = false;
    if (!e || e.button === 2) mouseRight = false;
});
window.addEventListener('pointercancel', () => {
    mouseDown = false;
    mouseRight = false;
});
$('speed').onchange = () => {
    cancelNextRound();
    canvas.focus({ preventScroll: true });
};
$('rules').onclick = () => {
    pause();
    $('guide').showModal();
};
$('upload').onclick = () => {
    cancelNextRound();
    $('botfile').click();
};
$('botfile').onchange = async (e) => {
    let f = e.target.files[0];
    if (!f)
        return;
    try {
        if (f.size > 131072)
            throw Error('文件超过 128 KiB');
        let name = f.name.replace(/\.js$/i, '');
        if (name === 'human' || Object.hasOwn(BUILTINS, name))
            name += '-custom';
        let source = await f.text();
        new Function('Math', 'Date', `"use strict";\n${source}\nif(typeof createBot!=="function")throw Error("Missing createBot");`);
        bots.set(name, source);
        renderSlots();
        let slot = document.querySelectorAll('.slot select')[1];
        slot.value = name;
        choices[1] = name;
        resetSeries();
        $('status').textContent = '已导入 ' + name;
    }
    catch (err) {
        $('status').textContent = err.message;
    }
    e.target.value = '';
};
function download(name, data) {
    let url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    let a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('save').onclick = () => {
    if (!lastReplay?.frames) {
        $('status').textContent = lastReplay ? '最近一局超出回放帧数上限，无法导出' : '请在比赛结束后导出完整回放';
        return;
    }
    download('tank-replay-' + lastReplay.seed + '.json', lastReplay);
};
if ($('saveSeries')) $('saveSeries').onclick = () => {
    if (!seriesRounds.length) {
        $('status').textContent = '暂无已完成的对局可导出系列赛';
        return;
    }
    const payload = {
        type: 'series',
        version: A.VERSION,
        mode: seriesMode,
        exportedAt: new Date().toISOString(),
        roundsCount: seriesRounds.length,
        rounds: seriesRounds
    };
    download(`tank-series-${seriesRounds.length}r-${seriesRounds[0].seed}.json`, payload);
    $('status').textContent = `已导出系列赛（${seriesRounds.length} 局）`;
};
$('load').onclick = () => {
    pause();
    $('replayfile').click();
};
const checkpointInterval = 100;
function replayTime(tick) {
    const tenths = Math.floor(tick * 10 / C.hz);
    const pad = n => String(n).padStart(2, '0');
    return `${pad(Math.floor(tenths / 600))}:${pad(Math.floor(tenths / 10) % 60)}.${tenths % 10}`;
}
function checkpoint(s) {
    // Walls and spawn centers are immutable; tanks, bullets and pickups can be mutated across ticks.
    return {
        ...s,
        tanks: s.tanks.map(t => ({ ...t })),
        bullets: s.bullets.map(b => ({ ...b })),
        pickups: s.pickups.map(p => ({ ...p }))
    };
}
function stepFrame(s, frame) {
    for (let i = 0; i < C.decisionEvery && !s.done; i++) A.step(s, frame);
}
function indexReplay(r) {
    const check = A.create(r), checkpoints = [];
    for (const [i, frame] of r.frames.entries()) {
        if (check.done) throw Error('回放包含多余帧');
        if (i % checkpointInterval === 0) checkpoints.push(checkpoint(check));
        stepFrame(check, frame);
    }
    if (!check.done) throw Error('回放缺少决策帧');
    return { total: check.tick, checkpoints };
}
$('seek').oninput = () => {
    if (!replay) return;
    running = false;
    acc = 0;
    interpolation.clear();
    effects.clear();
    const target = A.clamp(Math.round(+$('seek').value), 0, replay.frames.length);
    const index = Math.min(Math.floor(target / checkpointInterval), replayIndex.checkpoints.length - 1);
    state = checkpoint(replayIndex.checkpoints[index]);
    for (let i = index * checkpointInterval; i < target; i++) stepFrame(state, replay.frames[i]);
    logs = [];
    $('log').textContent = $('winner').textContent = '';
    $('status').textContent = '回放已暂停';
    $('pause').textContent = '继续';
    if (state.done) {
        lastReplay = replay;
        showResult();
    }
    draw();
    updateScores();
};
function validateReplayObject(r) {
    if (r?.version !== A.VERSION)
        throw Error(`只支持 v${A.VERSION} 回放，旧回放请用原版本打开`);
    const validLimit = (v, max) => v === undefined || (Number.isInteger(v) && v >= 0 && v <= max);
    if (!Array.isArray(r.players) || r.players.length < 2 || r.players.length > 4 || r.players.some(x => typeof x !== 'string')
        || !Number.isSafeInteger(r.seed) || !Number.isInteger(r.maxTicks) || r.maxTicks < 0 || r.maxTicks > 18000
        || !validLimit(r.maxActiveShells, 100) || !validLimit(r.maxAmmo, 1000))
        throw Error('回放格式不正确');
    const limit = r.maxTicks === 0 ? maxReplayFrames : Math.ceil(r.maxTicks / C.decisionEvery);
    if (!Array.isArray(r.frames) || r.frames.length > limit
        || r.frames.some(a => !Array.isArray(a) || a.length !== r.players.length))
        throw Error('回放格式不正确');
    return indexReplay(r);
}
function playReplayObject(r, index, statusMsg = '正在回放') {
    if (safeSetup(r, index)) {
        if (!$('lockSeed').checked)
            $('seed').value = r.seed;
        running = true;
        started = true;
        $('status').textContent = statusMsg;
    }
}
if ($('seriesRound')) $('seriesRound').onchange = () => {
    if (!loadedSeries) return;
    try {
        const idx = +$('seriesRound').value;
        const r = loadedSeries[idx];
        if (!r) return;
        const index = validateReplayObject(r);
        playReplayObject(r, index, `正在回放系列赛第 ${r.round ?? idx + 1} 局`);
    } catch (err) {
        $('status').textContent = err.message;
    }
};
$('replayfile').onchange = async (e) => {
    pause();
    try {
        let f = e.target.files[0];
        if (!f)
            return;
        const allowSeriesSize = /series|replays/i.test(f.name || '');
        if (f.size > (allowSeriesSize ? maxSeriesBytes : maxReplayBytes))
            throw Error(allowSeriesSize ? '系列赛文件超过 32 MiB' : '回放文件超过 8 MiB');
        let r = JSON.parse(await f.text());
        if (r?.type === 'series') {
            if (r.version !== A.VERSION)
                throw Error(`只支持 v${A.VERSION} 系列赛回放，旧回放请用原版本打开`);
            const playable = Array.isArray(r.rounds) ? r.rounds.filter(item => Array.isArray(item?.frames)) : [];
            if (!playable.length)
                throw Error('系列赛文件中没有可播放的对局帧');
            const firstIndex = validateReplayObject(playable[0]);
            loadedSeries = playable;
            if ($('seriesRound')) {
                $('seriesRound').replaceChildren();
                playable.forEach((item, i) => {
                    const who = item.winnerName ? `${item.winnerName} 胜` : '平局';
                    const size = item.cols && item.rows ? ` · ${item.cols}×${item.rows}` : '';
                    $('seriesRound').add(new Option(`第 ${item.round ?? i + 1} 局 · ${who}${size}`, String(i)));
                });
                $('seriesRound').value = '0';
                $('seriesRound').hidden = false;
            }
            playReplayObject(playable[0], firstIndex, `正在回放系列赛第 ${playable[0].round ?? 1} 局（共 ${playable.length} 局）`);
        } else {
            if (f.size > maxReplayBytes)
                throw Error('回放文件超过 8 MiB');
            loadedSeries = null;
            const index = validateReplayObject(r);
            playReplayObject(r, index, '正在回放');
        }
    }
    catch (err) {
        $('status').textContent = err.message;
    }
    e.target.value = '';
};
$('batch').onclick = async () => {
    if (batchRunning) {
        batchStop = true;
        return;
    }
    cancelNextRound();
    let ks = selected();
    if (ks.includes('human')) {
        $('batchout').textContent = '请将全部席位切换为 AI。';
        return;
    }
    pause();
    const seconds = +$('seconds').value;
    const maxActiveShells = +($('maxShells')?.value || 0);
    const maxAmmo = +($('maxAmmo')?.value || 0);
    const base = Number($('seed').value), limit = seconds ? seconds * C.hz : C.maxTicks, rounds = batchRoundsCount();
    const ruleText = ruleSummary({ maxActiveShells, maxAmmo });
    const note = (seconds ? '' : `不限时配置下，擂台每局限时 ${limit / C.hz} 秒。\n`) + (ruleText ? `弹药规则：${ruleText}。\n` : '');
    batchRunning = true;
    batchStop = false;
    seriesRounds = [];
    seriesMode = 'batch';
    syncSeriesLabel();
    let stats = ks.map(k => ({ name: label(k), wins: 0, draws: 0 }));
    let done = 0;
    try {
        for (let k = 0; k < rounds; k++) {
            if (batchStop) break;
            $('batch').textContent = `停止擂台 (${k + 1}/${rounds})`;
            let seed = (base + Math.floor(k / ks.length)) >>> 0, ids = ks.map((_, i) => (i + k) % ks.length), names = ids.map(i => label(ks[i])), s = A.create({ seed, players: names, maxTicks: limit, maxActiveShells, maxAmmo }), b = ids.map((id, i) => makeBot(ks[id], (seed ^ Math.imul(i + 1, 0x9E3779B9)) >>> 0, i));
            let ac = [], rec = [];
            while (!s.done) {
                if (s.tick % C.decisionEvery === 0) {
                    ac = b.map((x, i) => s.tanks[i].alive ? A.clean(x.step(A.observe(s, i))) : {});
                    if (rec && rec.length === maxReplayFrames) rec = null;
                    rec?.push(ac.map(A.clean));
                }
                A.step(s, ac);
            }
            done = k + 1;
            recordSeriesRound(s, names, rec, 'batch');
            if (s.winner === null)
                stats.forEach(x => x.draws++);
            else
                stats[ids[s.winner]].wins++;
            const board = [...stats].sort((a, b) => b.wins - a.wins);
            $('batchout').textContent = note + `已完成 ${done}/${rounds} 场\n` + board.map(x => `${x.name}: ${x.wins} W / ${x.draws} D (${(x.wins * 100 / done).toFixed(1)}%)`).join('\n');
            await new Promise(r => setTimeout(r, 0));
        }
        if (batchStop) $('batchout').textContent += '\n已手动停止。';
    }
    catch (e) {
        $('batchout').textContent = note + '测试失败: ' + e.message;
    }
    finally {
        batchRunning = false;
        batchStop = false;
        syncBatchLabel();
    }
};
renderSlots();
syncBatchLabel();
freshSeed();
resetSeries();
requestAnimationFrame(loop);
