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
        getContext(){return ctx},showModal(){this.open=true}
    });
    const dom = Object.fromEntries(Array.from(html.matchAll(/<(\w+)[^>]*\bid="(\w+)"/g),m=>[m[2],element(m[1])]));
    const document = {
        getElementById:id=>dom[id],createElement:element,
        querySelectorAll:()=>dom.slots.children.map(row=>row.children[1]),
        activeElement:dom.arena
    };
    dom.count.value='2';dom.seconds.value='90';
    const world = vm.createContext({
        document,window:{matchMedia:()=>({matches:false}),addEventListener:(key,fn)=>handlers[key]=fn},
        Option:class {},requestAnimationFrame(){},crypto:{getRandomValues:a=>a[0]=5},setTimeout
    });
    const run = code => vm.runInContext(code,world);
    for (const [,code] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) run(code);
    assert.equal(dom.status.textContent,'准备开始');
    return {dom,run,calls,handlers};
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

test('old and truncated replays rejected, CLI demo plays back with no controllers', async () => {
    const {run,dom} = mount();
    const load = r=>dom.replayfile.onchange({target:{files:[{text:async()=>JSON.stringify(r)}]}});
    const demo=JSON.parse(fs.readFileSync(require.resolve('../demo-replay.json'),'utf8'));
    await load({...demo,version:2});
    assert.match(dom.status.textContent,/v3/);
    await load({...demo,frames:[]});
    assert.match(dom.status.textContent,/缺少/);
    await load(demo);
    assert.equal(dom.status.textContent,'正在回放');
    assert.equal(run('controllers.length'),0);
    run('while(!state.done)tick()');
    assert.equal(run('state.winner'),1);
    assert.equal(run('state.tick'),98);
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
