const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {build} = require('../tools/build');

function mount() {
    const html = build();
    const calls = [], handlers = {};
    const ctx = Object.fromEntries(['fillRect','strokeRect','arc','save','restore','translate','rotate',
        'beginPath','closePath','stroke','fill','fillText','strokeText','setLineDash','moveTo','lineTo']
        .map(name => [name,(...args) => calls.push([name,...args])]));
    const element = tag => ({
        tagName:tag.toUpperCase(), children:[], style:{setProperty(){}},
        setAttribute(){}, add(){}, append(...items){this.children.push(...items)},
        replaceChildren(){this.children=[]}, focus(){document.activeElement=this},
        getContext(){return ctx},showModal(){this.open=true},click(){this.clicked=true}
    });
    const dom = Object.fromEntries(Array.from(html.matchAll(/<(\w+)[^>]*\bid="(\w+)"/g),m=>[m[2],element(m[1])]));
    const document = {
        getElementById:id=>dom[id],createElement:element,
        querySelectorAll:()=>dom.slots.children.map(row=>row.children[1]),
        activeElement:dom.arena
    };
    for (const [, id, options] of html.matchAll(/<select id="(\w+)"[^>]*>([\s\S]*?)<\/select>/g)) {
        const entries = [...options.matchAll(/<option[^>]+>/g)].map(m => m[0]);
        const option = entries.find(s => s.includes('selected')) || entries[0];
        if (option) dom[id].value = option.match(/value="([^"]+)"/)[1];
    }
    for (const [, id, val] of html.matchAll(/<input[^>]*\bid="(\w+)"[^>]*\bvalue="([^"]+)"/g)) {
        dom[id].value = val;
    }
    for (const [, id] of html.matchAll(/<input[^>]*\bid="(\w+)"[^>]*\bchecked\b/g)) {
        dom[id].checked = true;
    }
    let seed = 5;
    const world = vm.createContext({
        document,window:{matchMedia:()=>({matches:false}),addEventListener:(key,fn)=>handlers[key]=fn},
        Option:class {},requestAnimationFrame(){},crypto:{getRandomValues:a=>a[0]=seed++},setTimeout
    });
    const run = code => vm.runInContext(code,world);
    for (const [,code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) run(code);
    assert.equal(dom.status.textContent,'准备开始');
    const load = r => dom.replayfile.onchange({target:{files:[{text:async()=>JSON.stringify(r)}]}});
    return {dom,run,calls,handlers,load};
}

function startBots() {
    const ui = mount();
    ui.dom.count.value = '2';
    ui.dom.count.onchange();
    const seats = ui.dom.slots.children.map(row => row.children[1]);
    seats[0].value = 'scout';
    seats[1].value = 'orbit';
    seats[1].onchange();
    ui.dom.lockSeed.checked = true;
    ui.dom.start.onclick();
    return ui;
}

function finishRound(run) {
    run('for (let i=0; i<1200 && !state.done; i++) tick(); updateScores()');
    assert(run('state.done'));
}

test('standalone bundle boots, handles short taps, keyboard, pause, single tick and reset', () => {
    const {dom,run,handlers} = mount();
    dom.start.onclick();
    handlers.keydown({key:'w',preventDefault(){}});
    handlers.keydown({key:'d',preventDefault(){}});
    dom.arena.onpointerdown({button:0});
    handlers.pointerup();
    run('loop(10); loop(48)');
    assert.equal(run('state.tick'),1);
    assert.equal(run('frames[0][0].throttle'),1);
    assert.equal(run('frames[0][0].turn'),1);
    assert.equal(run('frames[0][0].fire'),true);
    handlers.blur();
    dom.pause.onclick();
    run('loop(90)');
    assert.equal(run('state.tick'),1);
    dom.step.onclick();
    assert.equal(run('state.tick'),2);
    dom.pause.onclick();
    run('loop(165)');
    assert.equal(run('frames[1][0].fire'),false);
    dom.rules.onclick();
    assert(dom.guide.open);
    assert(!run('running'));
    dom.reset.onclick();
    assert.equal(run('state.tick'),0);
});

test('guide uses dashed canvas path and final blast fades without advancing the match', () => {
    const {dom,run,calls} = mount();
    dom.count.value = '2';
    dom.count.onchange();
    run("state.walls=state.walls.slice(-4);Object.assign(state.tanks[0],{x:100,y:200,angle:0,skill:'laser'});Object.assign(state.tanks[1],{x:300,y:200});draw()");
    assert(calls.some(c=>c[0]==='setLineDash' && c[1].length===2));
    assert(calls.some(c=>c[0]==='lineTo' && c[1]===284 && c[2]===200));
    run("A.step(state,[{fire:true}]);effects.capture(state)");
    const snapshot=run('JSON.stringify(state)');
    assert(run('state.done'));
    calls.length=0;
    run('effects.advance(90);effects.draw()');
    assert(calls.filter(c=>c[0]==='fillRect').length>=7);
    assert(calls.filter(c=>c[0]==='arc').length>=10);
    assert.equal(calls.filter(c=>c[0]==='save').length,calls.filter(c=>c[0]==='restore').length);
    calls.length=0;
    run('effects.advance(800);effects.draw()');
    assert.equal(calls.length,0);
    assert.equal(run('JSON.stringify(state)'),snapshot);
});

test('v6 CLI demo plays once, rejects old, truncated, extra and oversized replays', async () => {
    const {run,dom,load} = mount();
    const demo=JSON.parse(fs.readFileSync(require.resolve('../demo-replay.json'),'utf8'));
    assert.equal(demo.version, 6);
    assert.equal(demo.maxTicks, 2700);
    await load({...demo,version:5});
    assert.match(dom.status.textContent,/v6/);
    await load({...demo,frames:demo.frames.slice(0,-1)});
    assert.match(dom.status.textContent,/缺少/);
    await load({...demo,maxTicks:0,frames:[...demo.frames,demo.frames[0]]});
    assert.match(dom.status.textContent,/多余/);
    await load({...demo,maxTicks:0,frames:Array(18001).fill([{},{}])});
    assert.match(dom.status.textContent,/格式/);
    await dom.replayfile.onchange({target:{files:[{size:8*1024*1024+1}]}});
    assert.match(dom.status.textContent,/8 MiB/);
    dom.seed.value = '123';
    dom.seed.onchange();
    await load(demo);
    assert.equal(dom.status.textContent,'正在回放');
    assert.equal(run('state.seed'), 5);
    assert.equal(dom.seed.value, '123');
    assert.equal(run('controllers.length'),0);
    finishRound(run);
    run('loop(2000)');
    assert(!run('running'));
    assert.equal(run('state.winner'),1);
    assert.equal(run('state.tick'),135);
    assert.equal(dom.clock.textContent,'01:26');
    assert.equal(run('roundsPlayed'),0);
    dom.start.onclick();
    assert.equal(run('state.seed'), 123);
});

test('default endless untimed series counts up, scores by seat, repeats fixed seed and rotates unlocked seeds', () => {
    const {dom, run} = startBots();
    assert.equal(dom.mode.value, 'endless');
    assert.equal(dom.seconds.value, '0');
    assert.equal(dom.clock.textContent, '00:00');
    assert.equal(dom.round.textContent, '第 1 局');
    dom.speed.value = '4';
    run('loop(100); loop(200); loop(300); loop(400)');
    assert.equal(dom.clock.textContent, '00:01');
    finishRound(run);
    assert.match(dom.winner.textContent, /Orbit 获胜/);
    assert.equal(dom.scores.children[1].children[0].children[1].textContent, '胜场 1');
    const result = run('JSON.stringify(state)');
    run('loop(1899)');
    assert.equal(run('JSON.stringify(state)'), result);
    run('loop(1900)');
    assert.equal(dom.round.textContent, '第 2 局');
    assert.equal(dom.clock.textContent, '00:00');
    assert.equal(dom.speed.value, '4');
    assert(run('running && state.tick === 0 && state.seed === 5'));
    dom.lockSeed.checked = false;
    dom.lockSeed.onchange();
    finishRound(run);
    assert.equal(run('JSON.stringify(state)'), result);
    assert.equal(run('wins.join()'), '0,2');
    run('loop(3400)');
    assert.equal(dom.round.textContent, '第 3 局');
    assert.notEqual(run('state.seed'), 5);
});

test('export retains the completed untimed round while playing the next, and playback never awards wins', async () => {
    const {dom,run,load} = startBots();
    run('var saved; download=(name,data)=>{saved=JSON.stringify(data)}');
    finishRound(run);
    dom.save.onclick();
    const first = run('saved');
    const data = JSON.parse(first);
    assert.equal(data.version, 6);
    assert.equal(data.maxTicks, 0);
    assert.equal(data.frames.length, 45);
    run('loop(1600);loop(1700);saved=null');
    dom.save.onclick();
    assert.equal(run('saved'), first);
    finishRound(run);
    await load(data);
    finishRound(run);
    run('loop(4000)');
    assert(run('!running && state.done && state.tick === 135 && state.winner === 1'));
    assert.equal(run('wins.join()'), '0,2');
    assert.equal(dom.clock.textContent, '00:04');
});

test('recording limit never ends the match or exports a truncated replay', () => {
    const {dom,run} = startBots();
    run('frames.length=maxReplayFrames; state.tick=maxReplayFrames*C.decisionEvery; tick()');
    assert(run('running && !state.done && frames===null'));
    finishRound(run);
    dom.save.onclick();
    assert.match(dom.status.textContent, /超出回放帧数上限/);
    run('loop(1600);tick()');
    assert(run('running && state.tick===1 && frames.length===1'));
});

test('pause, rules, file chooser and config changes cancel automatic starts', () => {
    for (const id of ['pause','rules','load','reset','mode','seconds','maxShells','maxAmmo','count','slot','lockSeed','seed','speed']) {
        const {dom,run} = startBots();
        finishRound(run);
        if (id === 'slot') {
            const seat = dom.slots.children[1].children[1];
            seat.value = 'rookie';
            seat.onchange();
        } else if (dom[id].onclick) dom[id].onclick();
        else {
            dom[id].value = ({mode:'single', seconds:'60', maxShells:'5', maxAmmo:'20', count:'3', seed:'7', speed:'2'})[id];
            dom[id].onchange();
        }
        run('loop(2000)');
        assert(!run('running'), id);
        if (['reset','mode','seconds','maxShells','maxAmmo','count','slot'].includes(id))
            assert(run('roundsPlayed === 0 && wins.every(n=>n === 0) && state.tick === 0'), id);
        else
            assert.equal(run('wins.join()'), '0,1', id);
        if (id === 'pause') {
            dom.pause.onclick();
            assert(run('running && state.tick === 0'));
            assert.equal(dom.round.textContent, '第 2 局');
        }
    }
});

test('draws award no wins, timed single games and manual stepping stop at the result', () => {
    const {dom,run} = startBots();
    run('state.maxTicks=1; loop(1); loop(38)');
    assert.equal(dom.winner.textContent, '平局');
    assert.equal(run('wins.join()'), '0,0');
    run('loop(1540)');
    assert.equal(dom.round.textContent, '第 2 局');
    run('state.maxTicks=1');
    dom.step.onclick();
    run('loop(3200)');
    assert(run('state.done && !running'));
    dom.mode.value = 'single';
    dom.mode.onchange();
    dom.seconds.value = '60';
    dom.seconds.onchange();
    dom.start.onclick();
    assert.equal(dom.clock.textContent, '01:00');
    finishRound(run);
    run('loop(5200)');
    assert.equal(dom.clock.textContent, '00:56');
    assert(run('state.done && !running'));
    assert(dom.round.hidden);
});

test('untimed batch applies a 90 second cap to stalemates without changing the live match', async () => {
    const {dom,run} = startBots();
    assert.equal(dom.batchRounds.value, '66');
    dom.batchRounds.value = '6';
    dom.batchRounds.onchange();
    run(`makeBot=()=>({step(o){
        if(o.timeLeft === null || o.tick >= 2700) throw Error("Unbounded batch");
        return {};
    }})`);
    await dom.batch.onclick();
    assert.match(dom.batchout.textContent,/90 秒/);
    assert.match(dom.batchout.textContent,/6\/6/);
    assert.match(dom.batchout.textContent,/6 D/);
    assert(run('state.maxTicks === 0 && state.tick === 0 && !running'));
});

test('default 4-way arena defaults to 66 rounds and rotates every controller across all seats',async()=>{
    const {run,dom}=mount();
    assert.equal(dom.count.value, '4');
    assert.equal(dom.batchRounds.value, '66');
    assert.match(dom.batch.textContent, /66/);
    dom.batchRounds.value = '8';
    dom.batchRounds.onchange();
    run("document.querySelectorAll('.slot select')[0].value='rookie';var orders=[];const original=makeBot;makeBot=(k,seed,i)=>{orders.push([k,seed,i]);return original(k,seed,i)}");
    await dom.batch.onclick();
    assert.match(dom.batchout.textContent,/8\/8/);
    for(let i=0;i<4;i++) {
        const seats=JSON.parse(run('JSON.stringify(orders)')).filter(row=>row[2]===i);
        assert.equal(seats.length,8);
        for (const j of [0,4]) {
            const group=seats.slice(j,j+4);
            assert.equal(new Set(group.map(x=>x[1])).size,1);
            assert.deepEqual(group.map(x=>x[0]).sort(),['orbit','rookie','scout','viper']);
        }
    }
});

function press(handlers, key, repeat = false) {
    let handled = false;
    handlers.keydown({ key, repeat, preventDefault() { handled = true; } });
    return handled;
}

test('two humans split seats, motion, fire taps and alternate keys without mouse cross-talk', () => {
    const { dom, run, handlers } = mount();
    dom.count.value = '3';
    dom.count.onchange();
    const [, middle, last] = dom.slots.children.map(row => row.children[1]);
    last.value = 'human';
    last.onchange();
    dom.start.onclick();
    assert.equal(run('state.tanks.map(t=>t.name).join()'), '玩家 1,Scout,玩家 2');
    assert(dom.soloKeys.hidden && !dom.duoKeys.hidden);
    for (const key of ['W', 'd', 'ArrowDown', 'ArrowLeft', 'Enter']) assert(press(handlers, key));
    handlers.keyup({ key: 'Enter' });
    dom.arena.onpointerdown({ button: 0 });
    run('tick()');
    assert.deepEqual(JSON.parse(run('JSON.stringify([actions[0],actions[2]])')), [
        { throttle: 1, turn: 1, fire: false },
        { throttle: -1, turn: -1, fire: true }
    ]);
    handlers.blur();
    for (const [keys, expected] of [[['q'], [true, false]], [['/'], [false, true]], [[' ', 'Enter'], [true, true]], [[], [false, false]]]) {
        for (const key of keys) {
            assert(press(handlers, key));
            handlers.keyup({ key });
        }
        run('tick();tick();tick()');
        assert.deepEqual(JSON.parse(run('JSON.stringify([actions[0].fire,actions[2].fire])')), expected);
    }
    middle.value = 'human';
    middle.onchange();
    assert.match(dom.status.textContent, /最多.*2/);
    assert(dom.step.disabled && !run('running'));
    last.value = middle.value = 'scout';
    middle.onchange();
    assert(!dom.soloKeys.hidden && dom.duoKeys.hidden);
    dom.start.onclick();
    for (const key of ['ArrowUp', 'ArrowRight', ' ']) assert(press(handlers, key));
    run('tick()');
    assert(run('actions[0].turn===1 && actions[0].throttle===1 && actions[0].fire'));
});

test('P/R/M shortcuts respect focused controls, key repeats and missing Web Audio', () => {
    const { dom, run, handlers } = mount();
    dom.start.onclick();
    run('tick()');
    const seed = run('state.seed');
    handlers.pointerdown();
    for (const field of [dom.mode, dom.seed, dom.seek]) {
        field.focus();
        for (const key of ['p', 'R', 'm', ' ']) assert(!press(handlers, key));
    }
    assert(run('running && state.tick===1'));
    dom.arena.focus();
    assert(press(handlers, 'P'));
    assert(!run('running'));
    press(handlers, 'P', true);
    assert(!run('running'));
    press(handlers, 'p');
    assert(run('running'));
    press(handlers, 'm');
    assert.equal(dom.soundLabel.textContent, '音效关');
    dom.mute.onclick();
    assert.equal(dom.soundLabel.textContent, '音效开');
    press(handlers, 'r');
    assert(run('running && state.tick===0'));
    assert.notEqual(run('state.seed'), seed);
});

test('first to five counts wins, stops on the title card and resets on the next start', () => {
    const { dom, run, calls } = startBots();
    dom.mode.value = 'first5';
    dom.mode.onchange();
    dom.start.onclick();
    run('state.maxTicks=1;tick();loop(1500)');
    assert.equal(run('wins.join()'), '0,0');
    for (let i = 1; i <= 5; i++) {
        finishRound(run);
        assert.equal(run('wins[1]'), i);
        assert.equal(run('nextRoundAt===null'), i === 5);
        run('loop(last+1500)');
    }
    assert(run('state.done && !running && roundsPlayed===6'));
    assert.match(dom.winner.textContent, /Orbit.*总冠军/);
    run('draw()');
    assert(calls.some(c => c[0] === 'fillText' && /总冠军/.test(c[1])));
    dom.pause.onclick();
    assert(!run('running'));
    dom.start.onclick();
    assert(run('running && roundsPlayed===0 && wins.every(n=>!n)'));
    assert.equal(dom.round.textContent, '第 1 局');
});

test('replay seeking is silent, reversible and handles a partial final decision', async () => {
    const { dom, run, load, calls } = startBots();
    assert(dom.replayProgress.hidden);
    finishRound(run);
    await load(require('../demo-replay.json'));
    assert(!dom.replayProgress.hidden);
    assert.equal(+dom.seek.max, 45);
    run('var played=0; sound.play=()=>played++');
    for (const target of [16, 45, 0, 16]) {
        calls.length = 0;
        dom.seek.value = String(target);
        dom.seek.oninput();
        assert(calls.length > 0);
        assert.equal(run('state.tick'), Math.min(135, target * 3));
        assert(run('!running && !nextRoundAt && !played && !controllers.length'));
        assert.equal(run('wins.join()'), '0,1');
        assert.equal(!!dom.winner.textContent, target === 45);
    }
    assert.match(dom.replayTime.textContent, /00:01\.6.*00:04\.5/);
    dom.pause.onclick();
    finishRound(run);
    assert(run('state.tick===135 && state.winner===1'));
    dom.reset.onclick();
    assert(dom.replayProgress.hidden);
});

test('seeking across checkpoints matches sequential playback even after revisiting a frame', async () => {
    const { dom, run, load } = mount();
    const r = { version: 6, seed: 928, players: ['A', 'B'], maxTicks: 1001, frames: Array(334).fill([{}, {}]) };
    await load(r);
    for (const frame of [209, 12, 334, 301, 100, 0, 209, 100]) {
        dom.seek.value = String(frame);
        dom.seek.oninput();
        assert.equal(run('state.tick'), Math.min(frame * 3, 1001));
        assert(run(`(()=>{
            const s=A.create(replay);
            while (s.tick<state.tick) A.step(s, []);
            return JSON.stringify(s)===JSON.stringify(state);
        })()`));
    }
    // Verify all 5 held-weapon silhouettes render cleanly without errors
    run(`for (const skill of ['laser','chain','homing','scatter','frag']) {
        state.tanks[0].alive = true;
        state.tanks[0].skill = skill;
        draw();
    }`);
});

test('HiDPI scales only the backing store and the frame loop interpolates between physical ticks', () => {
    const { dom, run, calls, handlers } = mount();
    dom.start.onclick();
    run(`window.devicePixelRatio=3;
        var transforms=[];
        ctx.setTransform=(...args)=>transforms.push(args);
        Object.assign(state.tanks[0],{x:100,y:100,angle:0});
        state.walls=state.walls.slice(-4);`);
    handlers.resize();
    assert.equal(dom.arena.width, run('state.width * 2'));
    assert.equal(dom.arena.height, run('state.height * 2'));
    assert.equal(run('transforms[0].join()'), '2,0,0,2,0,0');
    press(handlers, 'w');
    run('loop(10)');
    calls.length = 0;
    run('loop(60)');
    assert.equal(run('state.tanks[0].x'), 104.5);
    assert(calls.some(c => c[0] === 'translate' && c[1] === 102.25 && c[2] === 100));
    calls.length = 0;
    dom.pause.onclick();
    assert(calls.some(c => c[0] === 'translate' && c[1] === 104.5 && c[2] === 100));
    assert.equal(run('transforms.length'), 1);
});

test('60 and 120 Hz frame schedules preserve the same seeded decisions and simulation', () => {
    const results = [60, 120].map(rate => {
        const { run, handlers } = mount();
        run("$('lockSeed').checked=true;start();loop(10)");
        press(handlers, 'w');
        press(handlers, 'd');
        run(`for (let i=1; i<=${rate}; i++) loop(10+i*1000/${rate});loop(1011)`);
        assert.equal(run('state.tick'), 30);
        return run('JSON.stringify({state,frames})');
    });
    assert.equal(results[0], results[1]);
});

test('reduced motion keeps the final scorch but omits shake and muzzle particles', () => {
    const { run, calls } = mount();
    run(`window.matchMedia=()=>({matches:true});
        const quiet=createEffects(ctx,A,colors,skillColors);
        state.events=[{type:'fire',x:100,y:120,angle:0,owner:0,weapon:'shell'}];
        quiet.capture(state)`);
    calls.length = 0;
    run('quiet.draw()');
    assert.equal(calls.length, 0);
    run(`state.tanks[1].alive=false;
        state.events=[{type:'eliminated',x:200,y:120,target:1}];
        quiet.capture(state);quiet.shake();quiet.advance(240);quiet.draw()`);
    assert.equal(calls.length, 0);
    run('quiet.ground(state)');
    assert(calls.some(c => c[0] === 'arc'));
    calls.length = 0;
    run('quiet.clear();quiet.ground(A.create())');
    assert(!calls.some(c => c[0] === 'arc'));
});

test('all builtin and AI submission bots are bundled, selectable and shadow-protected', async () => {
    const { dom, run } = mount();
    assert.deepEqual(JSON.parse(run('JSON.stringify([...bots.keys()])')), ['scout', 'orbit', 'rookie', 'viper', 'codex', 'antigravity', 'grok']);
    dom.count.value = '4';
    dom.count.onchange();
    const seats = dom.slots.children.map(row => row.children[1]);
    seats[0].value = 'viper';
    seats[1].value = 'codex';
    seats[2].value = 'antigravity';
    seats[3].value = 'grok';
    seats[0].onchange();
    dom.lockSeed.checked = true;
    dom.start.onclick();
    finishRound(run);
    assert.equal(run('faults.reduce((a,b)=>a+b,0)'), 0);
    assert.deepEqual(JSON.parse(run('JSON.stringify(state.tanks.map(t=>t.name))')), ['Viper', 'Codex', 'Antigravity', 'Grok']);
    await dom.botfile.onchange({ target: { files: [{ name: 'codex.js', size: 80, text: async () => 'function createBot(){return{step(){return{}}}}' }] } });
    assert(run('bots.has("codex-custom")'));
    assert.equal(dom.status.textContent, '已导入 codex-custom');
});

test('mouse steering aims, drives, reverses, yields to keyboard and respects toggle', () => {
    const { dom, run, handlers } = mount();
    assert.equal(dom.mouseControl.checked, true);
    dom.count.value = '2';
    dom.count.onchange();
    dom.start.onclick();
    run('state.walls = []; Object.assign(state.tanks[0], { x: 200, y: 200, angle: 0 });');
    dom.arena.getBoundingClientRect = () => ({ left: 0, top: 0, width: run('state.width'), height: run('state.height') });
    // Move pointer ahead and slightly below: should steer clockwise and drive forward
    dom.arena.onpointermove({ clientX: 340, clientY: 225 });
    run('tick()');
    let act = JSON.parse(run('JSON.stringify(actions[0])'));
    assert(act.turn > 0 && act.turn < 1);
    assert(act.throttle > 0.5);
    // Hover close to tank: should stop moving forward while still aiming
    dom.arena.onpointermove({ clientX: 220, clientY: 215 });
    run('tick(); tick(); tick()');
    act = JSON.parse(run('JSON.stringify(actions[0])'));
    assert.equal(act.throttle, 0);
    // Right-click reverse while aiming
    dom.arena.onpointerdown({ button: 2, clientX: 350, clientY: 200 });
    run('tick(); tick(); tick()');
    act = JSON.parse(run('JSON.stringify(actions[0])'));
    assert(act.throttle < 0);
    handlers.pointerup({ button: 2 });
    // Keyboard movement immediately takes over and disables mouse steering until mouse moves again
    press(handlers, 'a');
    run('tick(); tick(); tick()');
    act = JSON.parse(run('JSON.stringify(actions[0])'));
    assert.equal(act.turn, -1);
    handlers.keyup({ key: 'a' });
    run('tick(); tick(); tick()');
    act = JSON.parse(run('JSON.stringify(actions[0])'));
    assert.equal(act.turn, 0);
    assert.equal(act.throttle, 0);
    // Unchecking mouseControl disables steering completely
    dom.mouseControl.checked = false;
    dom.mouseControl.onchange();
    dom.arena.onpointermove({ clientX: 400, clientY: 300 });
    run('tick(); tick(); tick()');
    act = JSON.parse(run('JSON.stringify(actions[0])'));
    assert.equal(act.turn, 0);
    assert.equal(act.throttle, 0);
});

test('series recording exports all completed rounds, reloads with round switcher, and analyzes cleanly', async () => {
    const { analyzeSeries } = require('../tools/analyze-series');
    const { dom, run } = startBots();
    run('var savedSeries; download=(name,data)=>{savedSeries={name,data}}');
    finishRound(run);
    run('loop(1600)');
    finishRound(run);
    assert.match(dom.saveSeries.textContent, /\(2\)/);
    dom.saveSeries.onclick();
    const exported = JSON.parse(run('JSON.stringify(savedSeries)'));
    assert.match(exported.name, /^tank-series-2r-/);
    assert.equal(exported.data.type, 'series');
    assert.equal(exported.data.version, 6);
    assert.equal(exported.data.roundsCount, 2);
    assert.equal(exported.data.rounds.length, 2);

    // Reload series file via replay file picker and switch rounds
    await dom.replayfile.onchange({
        target: { files: [{ name: exported.name, size: 1024, text: async () => JSON.stringify(exported.data) }] }
    });
    assert(!dom.seriesRound.hidden);
    assert.equal(dom.seriesRound.value, '0');
    assert.match(dom.status.textContent, /第 1 局/);
    dom.seriesRound.value = '1';
    dom.seriesRound.onchange();
    assert.match(dom.status.textContent, /第 2 局/);

    // Analyze exported series with tools/analyze-series.js
    const { ranking, reportMd, replayPack } = analyzeSeries(exported.data);
    assert.equal(ranking.length, 2);
    assert.equal(ranking[0].name, 'Orbit');
    assert.equal(ranking[0].wins, 2);
    assert.match(reportMd, /总排行榜/);
    assert.match(reportMd, /击杀克制矩阵/);
    assert.match(reportMd, /分地图尺寸胜率/);
    assert.equal(replayPack.type, 'series');
    assert.equal(replayPack.rounds.length, 2);
    assert(replayPack.rounds[0].deaths.length >= 1);
});

test('8x, 16x and 32x speeds advance at full rate without hitting a 16-tick frame bottleneck', () => {
    const html = build();
    const speedMatch = html.match(/<select id="speed"[^>]*>([\s\S]*?)<\/select>/);
    const values = [...speedMatch[1].matchAll(/value="(\d+)"/g)].map(m => m[1]);
    assert.deepEqual(values, ['1', '2', '4', '8', '16', '32']);

    for (const [speed, expectedPerSec] of [['8', 240], ['16', 480], ['32', 960]]) {
        const { dom, run } = startBots();
        run('state.maxTicks = 2000; state.walls = state.walls.slice(-4); Object.assign(state.tanks[0], { x: 100, y: 100, angle: 0 }); Object.assign(state.tanks[1], { x: 800, y: 500, angle: Math.PI }); controllers = [{ step: () => ({}) }, { step: () => ({}) }];');
        dom.speed.value = speed;
        dom.speed.onchange();
        run('loop(100); loop(200)');
        assert(run('state.tick') >= expectedPerSec / 10 - 1, `single frame cap at ${speed}x`);
        run('for (let i = 2; i <= 10; i++) loop(100 + i * 100); loop(1101)');
        assert.equal(run('state.tick'), expectedPerSec, `1s rate at ${speed}x`);
    }
});

test('maxShells and maxAmmo UI rules combine independently, update HUD, replay and AI batch arena', async () => {
    const { analyzeSeries } = require('../tools/analyze-series');
    const { dom, run, load, calls } = startBots();
    assert.equal(dom.maxShells.value, '0');
    assert.equal(dom.maxAmmo.value, '0');
    assert.equal(dom.ruleTag.hidden, true);

    dom.maxShells.value = '5';
    dom.maxShells.onchange();
    assert.equal(dom.ruleTag.hidden, false);
    assert.equal(dom.ruleTag.textContent, '同场≤5');
    assert.equal(run('state.maxActiveShells'), 5);
    assert.equal(run('state.maxAmmo'), 0);

    dom.maxAmmo.value = '20';
    dom.maxAmmo.onchange();
    assert.equal(dom.ruleTag.textContent, '同场≤5 · 携弹 20');
    assert.equal(run('state.maxActiveShells'), 5);
    assert.equal(run('state.maxAmmo'), 20);
    assert.equal(run('state.tanks[0].ammo'), 20);
    assert.match(dom.scores.children[0].children[2].textContent, /在场 0\/5 · 余弹 20\/20/);

    // Canvas renders ammo count beside tank name and HUD shows depleted state at 0 ammo.
    calls.length = 0;
    run('state.tanks[0].ammo = 0; draw(); updateScores();');
    assert(calls.some(c => c[0] === 'fillText' && /Scout · 0/.test(c[1])));
    assert.equal(dom.scores.children[0].children[0].children[2].textContent, '弹药耗尽');

    // Start, finish round, export replay and series, and verify rules survive reload & analysis.
    dom.start.onclick();
    run('var savedReplay, savedSeries; download=(name,data)=>{ if (data.type === "series") savedSeries = data; else savedReplay = data; }');
    finishRound(run);
    dom.save.onclick();
    dom.saveSeries.onclick();
    const rep = JSON.parse(run('JSON.stringify(savedReplay)'));
    const ser = JSON.parse(run('JSON.stringify(savedSeries)'));
    assert.equal(rep.maxActiveShells, 5);
    assert.equal(rep.maxAmmo, 20);
    assert.equal(ser.rounds[0].maxActiveShells, 5);
    assert.equal(ser.rounds[0].maxAmmo, 20);

    // Reset UI selectors to unlimited, then load the limited replay and verify rules restore from replay.
    dom.maxShells.value = '0';
    dom.maxShells.onchange();
    dom.maxAmmo.value = '0';
    dom.maxAmmo.onchange();
    assert.equal(dom.ruleTag.hidden, true);
    await load(rep);
    assert.equal(run('state.maxActiveShells'), 5);
    assert.equal(run('state.maxAmmo'), 20);
    assert.equal(dom.ruleTag.textContent, '同场≤5 · 携弹 20');
    finishRound(run);
    assert.equal(run('state.tick'), rep.frames.length * 3 - (run('state.tick') % 3 ? 3 - run('state.tick') % 3 : 0));

    // Analyze series under limited rules.
    const { reportMd, replayPack } = analyzeSeries(ser);
    assert.match(reportMd, /同场≤5发/);
    assert.match(reportMd, /携弹上限20发/);
    assert.equal(replayPack.rounds[0].maxActiveShells, 5);
    assert.equal(replayPack.rounds[0].maxAmmo, 20);

    // AI batch arena respects selected maxShells & maxAmmo.
    dom.maxShells.value = '3';
    dom.maxShells.onchange();
    dom.maxAmmo.value = '20';
    dom.maxAmmo.onchange();
    dom.batchRounds.value = '2';
    dom.batchRounds.onchange();
    await dom.batch.onclick();
    assert.match(dom.batchout.textContent, /同场≤3 · 携弹 20/);
    assert.equal(run('seriesRounds[0].maxActiveShells'), 3);
    assert.equal(run('seriesRounds[0].maxAmmo'), 20);
});
