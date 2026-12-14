const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const {build} = require('../tools/build');

function mount() {
    const html = build();
    const calls = [], handlers = {};
    const ctx = Object.fromEntries(['fillRect','strokeRect','arc','save','restore','translate','rotate',
        'beginPath','stroke','fill','fillText','strokeText','setLineDash','moveTo','lineTo']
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
        dom[id].value = option.match(/value="([^"]+)"/)[1];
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
    const seats = ui.dom.slots.children.map(row => row.children[1]);
    seats[0].value = 'scout';
    seats[1].value = 'orbit';
    seats[1].onchange();
    ui.dom.lockSeed.checked = true;
    ui.dom.start.onclick();
    return ui;
}

function finishRound(run) {
    run('for (let i=0; i<300 && !state.done; i++) tick(); updateScores()');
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
    const {run,calls} = mount();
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

test('v4 CLI demo plays once, rejects old, truncated, extra and oversized replays', async () => {
    const {run,dom,load} = mount();
    const demo=JSON.parse(fs.readFileSync(require.resolve('../demo-replay.json'),'utf8'));
    assert.equal(demo.maxTicks, 2700);
    await load({...demo,version:3});
    assert.match(dom.status.textContent,/v4/);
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
    assert.equal(run('state.tick'),98);
    assert.equal(dom.clock.textContent,'01:27');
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
    assert.equal(data.version, 4);
    assert.equal(data.maxTicks, 0);
    assert.equal(data.frames.length, 33);
    run('loop(1600);loop(1700);saved=null');
    dom.save.onclick();
    assert.equal(run('saved'), first);
    finishRound(run);
    await load(data);
    finishRound(run);
    run('loop(4000)');
    assert(run('!running && state.done && state.tick === 98 && state.winner === 1'));
    assert.equal(run('wins.join()'), '0,2');
    assert.equal(dom.clock.textContent, '00:03');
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
    for (const id of ['pause','rules','load','reset','mode','seconds','count','slot','lockSeed','seed','speed']) {
        const {dom,run} = startBots();
        finishRound(run);
        if (id === 'slot') {
            const seat = dom.slots.children[1].children[1];
            seat.value = 'rookie';
            seat.onchange();
        } else if (dom[id].onclick) dom[id].onclick();
        else {
            dom[id].value = ({mode:'single', seconds:'60', count:'3', seed:'7', speed:'2'})[id];
            dom[id].onchange();
        }
        run('loop(2000)');
        assert(!run('running'), id);
        if (['reset','mode','seconds','count','slot'].includes(id))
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
    assert.equal(dom.clock.textContent, '00:57');
    assert(run('state.done && !running'));
    assert(dom.round.hidden);
});

test('untimed batch applies a 90 second cap to stalemates without changing the live match', async () => {
    const {dom,run} = startBots();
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

test('four-way browser batch rotates every controller across all seats twice',async()=>{
    const {run,dom}=mount();
    dom.count.value='4';dom.count.onchange();
    run("document.querySelectorAll('.slot select')[0].value='rookie';var orders=[];const original=makeBot;makeBot=(k,seed,i)=>{orders.push([k,seed,i]);return original(k,seed,i)}");
    await dom.batch.onclick();
    assert.match(dom.batchout.textContent,/8\/8/);
    for(let i=0;i<4;i++) {
        const seats=JSON.parse(run('JSON.stringify(orders)')).filter(row=>row[2]===i);
        assert.equal(seats.length,8);
        for (const j of [0,4]) {
            const group=seats.slice(j,j+4);
            assert.equal(new Set(group.map(x=>x[1])).size,1);
            assert.deepEqual(group.map(x=>x[0]).sort(),['orbit','rookie','rookie','scout']);
        }
    }
});
