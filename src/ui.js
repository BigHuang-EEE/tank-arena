'use strict';
const $ = id => document.getElementById(id), canvas = $('arena'), ctx = canvas.getContext('2d'), A = Arena, C = A.C, colors = ['#16836b', '#8850be', '#287ac7', '#d67824'];
const bots = new Map(Object.entries(BUILTINS));
const keys = new Set();
const roundDelay = 1500, maxReplayFrames = 18000, maxReplayBytes = 8 * 1024 * 1024;
let roundsPlayed = 0, wins = [], nextRoundAt = null, lastReplay = null;
let mouseDown = false, fireTap = false, state, controllers = [], actions = [], running = false, started = false, last = 0, acc = 0, frames = [], replay = null, initial = null, logs = [], choices = ['human', 'scout', 'orbit', 'rookie'], faults = [];
const inSeries = () => !replay && $('mode').value === 'endless';
const label = k => ({ human: '玩家', scout: 'Scout', orbit: 'Orbit', rookie: 'Rookie' }[k] || k);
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
function makeBot(k, seed, i) {
    if (k === 'human')
        return { step: human };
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
function human() {
    const tap = fireTap;
    fireTap = false;
    return { turn: (keys.has('d') || keys.has('arrowright') ? 1 : 0) - (keys.has('a') || keys.has('arrowleft') ? 1 : 0), throttle: (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0), fire: tap || keys.has(' ') || mouseDown };
}
const skillNames = { laser: '激光炮', chain: '连环激光炮', homing: '追踪炮弹' };
const skillColors = { laser: '#e34d62', chain: '#9a44d3', homing: '#ed9a28' };
const effects = createEffects(ctx, A, colors, skillColors);
function freshSeed() {
    let n = new Uint32Array(1);
    crypto.getRandomValues(n);
    $('seed').value = n[0];
}
function resetSeries() {
    roundsPlayed = 0;
    wins = selected().map(() => 0);
    safeSetup();
}
function setup(rep = null) {
    nextRoundAt = null;
    running = false;
    started = false;
    acc = 0;
    actions = [];
    frames = [];
    logs = [];
    effects.clear();
    keys.clear();
    mouseDown = fireTap = false;
    replay = rep;
    let ks = selected(), seed = Number($('seed').value) >>> 0, maxTicks = +$('seconds').value * C.hz;
    if (!rep && ks.filter(x => x === 'human').length > 1)
        throw Error('当前仅支持一个本地人类席位');
    let names = rep ? rep.players : ks.map(label);
    if (rep) {
        seed = rep.seed;
        maxTicks = rep.maxTicks;
    }
    initial = { version: A.VERSION, seed, maxTicks, players: names };
    state = A.create({ seed, players: names, maxTicks });
    controllers = rep ? [] : ks.map((k, i) => makeBot(k, (seed ^ Math.imul(i + 1, 0x9E3779B9)) >>> 0, i));
    faults = names.map(() => 0);
    $('winner').textContent = '';
    $('status').textContent = '准备开始';
    $('pause').textContent = '暂停';
    $('speed').value = '1';
    $('log').textContent = '';
    draw();
    updateScores();
}
function safeSetup(rep = null) {
    try {
        setup(rep);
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
    A.step(state, actions);
    effects.capture(state);
    for (let e of state.events) {
        if (e.type === 'pickup')
            log(`${state.tanks[e.target].name} 拾取 ${skillNames[e.skill]}`);
        if (e.type === 'eliminated')
            log(`${state.tanks[e.target].name} 出局`);
    }
    if (state.done) {
        lastReplay = replay || { ...initial, frames };
        if (inSeries()) {
            roundsPlayed++;
            if (state.winner !== null)
                wins[state.winner]++;
            if (running)
                nextRoundAt = last + roundDelay;
        }
        running = false;
        let w = state.winner === null ? '平局' : `${state.tanks[state.winner].name} 获胜`;
        $('winner').textContent = w;
        $('status').textContent = nextRoundAt === null ? '比赛结束' : `${w}，即将开始下一局`;
        log(w);
    }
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
function draw() {
    if (!state)
        return;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, C.width, C.height);
    ctx.fillStyle = '#181818';
    for (let w of state.walls)
        ctx.fillRect(w.x, w.y, w.w, w.h);
    effects.guides(state);
    for (let p of state.pickups) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.fillStyle = skillColors[p.type];
        ctx.globalAlpha = .15;
        ctx.beginPath();
        ctx.arc(0, 0, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = '#fff';
        ctx.strokeStyle = skillColors[p.type];
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = skillColors[p.type];
        ctx.font = 'bold 14px system-ui';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(p.type === 'laser' ? 'ϟ' : p.type === 'chain' ? '≋' : '↗', 0, 0);
        ctx.restore();
    }
    for (let b of state.bullets) {
        ctx.fillStyle = b.type === 'homing' ? '#e68b23' : '#171717';
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.type === 'homing' ? 5 : 4, 0, Math.PI * 2);
        ctx.fill();
        if (b.type === 'homing') {
            ctx.strokeStyle = '#ed9a28';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(b.x, b.y);
            ctx.lineTo(b.x - b.vx * .045, b.y - b.vy * .045);
            ctx.stroke();
        }
    }
    for (let t of state.tanks) {
        if (!t.alive)
            continue;
        let c = colors[t.id];
        ctx.save();
        ctx.translate(t.x, t.y);
        ctx.rotate(t.angle);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#181818';
        ctx.fillStyle = c;
        ctx.fillRect(-14, -11, 28, 22);
        ctx.strokeRect(-14, -11, 28, 22);
        ctx.fillStyle = '#181818';
        ctx.fillRect(-15, -13, 30, 4);
        ctx.fillRect(-15, 9, 30, 4);
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(0, 0, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = c;
        ctx.fillRect(0, -3.5, 22, 7);
        ctx.strokeRect(0, -3.5, 22, 7);
        ctx.restore();
        ctx.fillStyle = c;
        ctx.font = '600 12px system-ui';
        ctx.textAlign = 'center';
        caption(t.name.split(' ·')[0], Math.min(C.width - 55, Math.max(55, t.x)), t.y < 44 ? t.y + 32 : t.y - 23);
        if (t.skill) {
            ctx.fillStyle = skillColors[t.skill];
            ctx.font = 'bold 11px system-ui';
            caption(skillNames[t.skill], Math.min(C.width - 38, Math.max(38, t.x)), t.y > C.height - 42 ? t.y - 39 : t.y < 44 ? t.y + 47 : t.y + 31);
        }
    }
    effects.draw();
}
function updateScores() {
    const seconds = state.maxTicks === 0 ? Math.floor(state.tick / C.hz) : Math.ceil((state.maxTicks - state.tick) / C.hz);
    $('clock').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
    $('round').hidden = !inSeries();
    $('round').textContent = `第 ${roundsPlayed + (state.done ? 0 : 1)} 局`;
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
        hp.textContent = t.alive ? (t.skill ? skillNames[t.skill] : t.chainLeft ? '连环激光发射中' : '存活') : 'OUT';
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
        stat.textContent = `得分 ${t.score} · 命中 ${t.hits}/${t.shots} · 击败 ${t.kills}`;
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
        acc += dt * +$('speed').value;
        let n = 0;
        while (acc >= 1000 / C.hz && n++ < 16 && !state.done) {
            tick();
            acc -= 1000 / C.hz;
        }
        draw();
        if (n)
            updateScores();
    }
    else if (fading)
        draw();
    requestAnimationFrame(loop);
}
function start() {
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
}
function pause() {
    cancelNextRound();
    if (!running)
        return;
    running = false;
    fireTap = false;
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
        if (inSeries())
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
    $('pause').textContent = '继续';
    tick();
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
$('count').onchange = () => {
    renderSlots();
    $('batch').textContent = `运行 ${+$('count').value === 4 ? 8 : 6} 场 AI 对局`;
    resetSeries();
};
$('lockSeed').onchange = $('seed').oninput = cancelNextRound;
$('seed').onchange = () => {
    $('lockSeed').checked = true;
    safeSetup();
};
$('mode').onchange = $('seconds').onchange = resetSeries;
window.addEventListener('keydown', e => {
    let k = e.key.toLowerCase();
    if (['w', 'a', 's', 'd', ' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k) && !['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(document.activeElement.tagName)) {
        keys.add(k);
        if (k === ' ' && !e.repeat && running)
            fireTap = true;
        e.preventDefault();
    }
});
window.addEventListener('keyup', e => keys.delete(e.key.toLowerCase()));
window.addEventListener('blur', () => {
    keys.clear();
    mouseDown = fireTap = false;
});
canvas.onpointerleave = () => {
    mouseDown = false;
};
canvas.onpointerdown = e => {
    if (e.button === 0) {
        mouseDown = true;
        fireTap = running;
        canvas.focus({ preventScroll: true });
    }
};
window.addEventListener('pointerup', () => mouseDown = false);
window.addEventListener('pointercancel', () => mouseDown = false);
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
        if (['human', 'scout', 'orbit', 'rookie'].includes(name))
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
$('load').onclick = () => {
    pause();
    $('replayfile').click();
};
$('replayfile').onchange = async (e) => {
    pause();
    try {
        let f = e.target.files[0];
        if (!f)
            return;
        if (f.size > maxReplayBytes)
            throw Error('回放文件超过 8 MiB');
        let r = JSON.parse(await f.text());
        if (r?.version !== A.VERSION)
            throw Error(`只支持 v${A.VERSION} 回放，旧回放请用原版本打开`);
        if (!Array.isArray(r.players) || r.players.length < 2 || r.players.length > 4 || r.players.some(x => typeof x !== 'string')
            || !Number.isSafeInteger(r.seed) || !Number.isInteger(r.maxTicks) || r.maxTicks < 0 || r.maxTicks > 18000)
            throw Error('回放格式不正确');
        const limit = r.maxTicks === 0 ? maxReplayFrames : Math.ceil(r.maxTicks / C.decisionEvery);
        if (!Array.isArray(r.frames) || r.frames.length > limit
            || r.frames.some(a => !Array.isArray(a) || a.length !== r.players.length))
            throw Error('回放格式不正确');
        const check = A.create(r);
        for (const frame of r.frames) {
            if (check.done) throw Error('回放包含多余帧');
            for (let i = 0; i < C.decisionEvery && !check.done; i++) A.step(check, frame);
        }
        if (!check.done) throw Error('回放缺少决策帧');
        if (safeSetup(r)) {
            if (!$('lockSeed').checked)
                $('seed').value = r.seed;
            running = true;
            started = true;
            $('status').textContent = '正在回放';
        }
    }
    catch (err) {
        $('status').textContent = err.message;
    }
    e.target.value = '';
};
$('batch').onclick = async () => {
    cancelNextRound();
    let ks = selected();
    if (ks.includes('human')) {
        $('batchout').textContent = '请将全部席位切换为 AI。';
        return;
    }
    pause();
    const seconds = +$('seconds').value;
    const base = Number($('seed').value), limit = seconds ? seconds * C.hz : C.maxTicks, rounds = ks.length === 4 ? 8 : 6;
    const note = seconds ? '' : `不限时配置下，批测每局限时 ${limit / C.hz} 秒。\n`;
    $('batch').disabled = true;
    let stats = ks.map((k, i) => ({ name: label(k), wins: 0, draws: 0, points: 0 }));
    try {
        for (let k = 0; k < rounds; k++) {
            let seed = (base + Math.floor(k / ks.length)) >>> 0, ids = ks.map((_, i) => (i + k) % ks.length), s = A.create({ seed, players: ids.map(i => label(ks[i])), maxTicks: limit }), b = ids.map((id, i) => makeBot(ks[id], (seed ^ Math.imul(i + 1, 0x9E3779B9)) >>> 0, i));
            let ac = [];
            while (!s.done) {
                if (s.tick % C.decisionEvery === 0)
                    ac = b.map((x, i) => s.tanks[i].alive ? A.clean(x.step(A.observe(s, i))) : {});
                A.step(s, ac);
            }
            if (s.winner === null)
                stats.forEach(x => x.draws++);
            else
                stats[ids[s.winner]].wins++;
            $('batchout').textContent = note + `已完成 ${k + 1}/${rounds} 场\n` + stats.map(x => `${x.name}: ${x.wins} W / ${x.draws} D`).join('\n');
            await new Promise(r => setTimeout(r, 0));
        }
    }
    catch (e) {
        $('batchout').textContent = note + '测试失败: ' + e.message;
    }
    finally {
        $('batch').disabled = false;
    }
};
renderSlots();
freshSeed();
resetSeries();
requestAnimationFrame(loop);
