const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), A = require('../src/engine'), { match } = require('../src/runner');
const bots = ['scout', 'orbit'].map(n => path.join(__dirname, '../bots', n + '.js')), C = A.C;
function open() {
    let s = A.create({ seed: 5 });
    s.width = 960;
    s.height = 600;
    s.cols = 8;
    s.rows = 5;
    s.walls = [{ x: 0, y: 0, w: 960, h: 9 }, { x: 0, y: 591, w: 960, h: 9 }, { x: 0, y: 0, w: 9, h: 600 }, { x: 951, y: 0, w: 9, h: 600 }];
    s.pickups = [];
    Object.assign(s.tanks[0], { x: 100, y: 100, angle: 0 });
    Object.assign(s.tanks[1], { x: 800, y: 500, angle: 0 });
    return s;
}
test('100 seeded maps vary in size, stay connected and have valid randomized spawns', () => {
    let maps = new Set(), spawns = new Set(), sizes = new Set();
    let hasSmall = false, hasLarge = false;
    for (let seed = 0; seed < 100; seed++) {
        let s = A.create({ seed, players: ['A', 'B', 'C', 'D'] });
        assert.deepEqual(s, A.create({ seed, players: ['A', 'B', 'C', 'D'] }));
        maps.add(JSON.stringify(s.walls));
        spawns.add(JSON.stringify(s.tanks.map(t => [t.x, t.y])));
        sizes.add(`${s.cols}x${s.rows}`);
        if (s.centers.length <= 30) hasSmall = true;
        if (s.centers.length >= 60) hasLarge = true;
        for (let t of s.tanks) {
            assert(A.clear(t.x, t.y, C.radius, s.walls, s.width, s.height));
            assert.equal(t.hp, 1);
        }
        let seen = new Set([0]), q = [0];
        while (q.length) {
            let i = q.pop(), p = s.centers[i];
            for (let j = 0; j < s.centers.length; j++) {
                let n = s.centers[j];
                if (seen.has(j) || Math.hypot(p.x - n.x, p.y - n.y) !== 120)
                    continue;
                if (s.walls.some(w => A.segmentRect(p.x, p.y, n.x, n.y, w, C.radius) !== null))
                    continue;
                seen.add(j);
                q.push(j);
            }
        }
        assert.equal(seen.size, s.centers.length);
    }
    assert.equal(maps.size, 100);
    assert.equal(spawns.size, 100);
    assert(sizes.size >= 8);
    assert(hasSmall && hasLarge);
});
test('SDK v6 removes independent turret, exposes variable arena dims and copies observations', () => {
    let s = A.create(), o = A.observe(s, 0);
    assert.equal(o.version, 6);
    assert.equal(o.arena.width, s.width);
    assert.equal(o.arena.height, s.height);
    assert.equal(o.arena.cols, s.cols);
    assert.equal(o.arena.rows, s.rows);
    assert.equal(o.constants.width, s.width);
    assert.equal(o.constants.height, s.height);
    assert.equal(o.timeLeft, 90);
    assert.equal(o.self.turret, undefined);
    o.self.hp = 0;
    o.walls[0].x = -1;
    assert.equal(s.tanks[0].hp, 1);
    assert.notEqual(s.walls[0].x, -1);
    assert.deepEqual(A.clean({ throttle: Infinity, turn: 2, turretTurn: -3, fire: 1 }), { throttle: 0, turn: 1, fire: false });
});
test('fixed barrel fires in updated chassis direction', () => {
    let s = open();
    A.step(s, [{ turn: 1, fire: true }, {}]);
    let t = s.tanks[0], b = s.bullets[0];
    assert(Math.abs(A.angle(Math.atan2(b.vy, b.vx) - t.angle)) < 1e-8);
});
test('wall collision reverses projectile, retains speed', () => {
    let s = open();
    s.walls.push({ x: 150, y: 50, w: 9, h: 100 });
    A.step(s, [{ fire: true }, {}]);
    for (let i = 0; i < 6 && !s.done; i++) {
        A.step(s, [{}, {}]);
        if (s.bullets[0]?.bounces) {
            assert(s.bullets[0].vx < 0);
            assert.equal(Math.abs(s.bullets[0].vx), C.bulletSpeed);
            return;
        }
    }
    assert.fail('no bounce');
});
test('ricochet can eliminate shooter', () => {
    let s = open();
    s.walls.push({ x: 150, y: 50, w: 9, h: 100 });
    A.step(s, [{ fire: true }, {}]);
    for (let i = 0; i < 30 && !s.done; i++)
        A.step(s, [{}, {}]);
    assert.equal(s.tanks[0].alive, false);
    assert.equal(s.winner, 1);
    assert.equal(s.tanks[0].kills, 0);
});
test('one hit elimination and simultaneous draw', () => {
    let s = open();
    s.tanks[1].x = 145;
    s.tanks[1].y = 100;
    s.tanks[1].angle = Math.PI;
    A.step(s, [{ fire: true }, { fire: true }]);
    assert.equal(s.done, true);
    assert.equal(s.winner, null);
});
test('skill pickup and instant laser hit', () => {
    let s = open();
    s.pickups = [{ x: 100, y: 100, id: 1, type: 'laser' }];
    s.tanks[1].x = 200;
    s.tanks[1].y = 100;
    A.step(s, [{}, {}]);
    assert.equal(s.tanks[0].skill, 'laser');
    assert.equal(s.pickups.length, 0);
    A.step(s, [{ fire: true }, {}]);
    assert.equal(s.tanks[0].skill, null);
    assert.equal(s.winner, 0);
    assert(s.events.some(e => e.type === 'laser'));
});
test('laser stops at wall', () => {
    let s = open();
    s.tanks[0].skill = 'laser';
    s.tanks[1].x = 220;
    s.tanks[1].y = 100;
    s.walls.push({ x: 160, y: 50, w: 9, h: 100 });
    A.step(s, [{ fire: true }, {}]);
    assert.equal(s.tanks[1].alive, true);
    assert.equal(s.events.find(e => e.type === 'laser').segments.length, 1);
});
test('chain emits three pulses and reflects', () => {
    let s = open();
    s.tanks[0].skill = 'chain';
    s.tanks[0].angle = .18;
    let count = 0, reflect = false;
    for (let i = 0; i < 15 && !s.done; i++) {
        A.step(s, [{ fire: i === 0 }, {}]);
        for (let e of s.events.filter(e => e.type === 'laser')) {
            count++;
            reflect ||= e.segments.length > 1;
        }
    }
    assert.equal(count, 3);
    assert(reflect);
    assert.equal(s.tanks[0].chainLeft, 0);
});
test('homing projectile changes direction toward target', () => {
    let s = open();
    s.tanks[0].skill = 'homing';
    s.tanks[1].x = 400;
    s.tanks[1].y = 300;
    A.step(s, [{ fire: true }, {}]);
    for (let i = 0; i < 12; i++)
        A.step(s, [{}, {}]);
    assert.equal(s.bullets[0].type, 'homing');
    assert(s.bullets[0].vy > 0);
});
test('fixed-step match and replay identical', () => {
    let a = match(bots, { seed: 5, maxTicks: 900, record: true }), b = match(bots, { seed: 5, maxTicks: 900, record: true });
    assert.deepEqual(a, b);
    let r = a.replay, s = A.create(r);
    while (!s.done)
        A.step(s, r.frames[Math.floor(s.tick / C.decisionEvery)]);
    assert.equal(s.winner, a.winner);
    assert.equal(s.tick, a.ticks);
    assert.deepEqual(s.tanks.map(t => t.hp), a.players.map(t => t.hp));
});
test('time limit with multiple survivors is draw', () => {
    let s = A.create({ maxTicks: 60 });
    assert.equal(A.observe(s, 1).timeLeft, 2);
    while (!s.done)
        A.step(s, [{}, {}]);
    assert.equal(s.tick, 60);
    assert.equal(s.winner, null);
    assert.equal(A.observe(s, 1).timeLeft, 0);
});
test('unlimited matches outlast the default clock and still end on elimination', () => {
    const s = A.create({ seed: 5, maxTicks: 0 });
    assert.equal(A.observe(s, 0).timeLeft, null);
    for (let i = 0; i <= C.maxTicks; i++) A.step(s);
    assert.equal(s.tick, 2701);
    assert.equal(s.done, false);
    assert.equal(A.observe(s, 1).timeLeft, null);
    s.walls = [];
    Object.assign(s.tanks[0], { x: 100, y: 100, angle: 0, skill: 'laser' });
    Object.assign(s.tanks[1], { x: 300, y: 100 });
    A.step(s, [{ fire: true }]);
    assert.equal(s.done, true);
    assert.equal(s.reason, 'elimination');
    assert.equal(s.winner, 0);
});
test('seeded spawn windows include boundaries, skip full arena and resume on schedule', () => {
    const first = new Set(), gaps = new Set();
    for (let seed = 0; seed < 2000; seed++) {
        const s = A.create({ seed, maxTicks: 6000 });
        assert.equal(s.pickups.length, 0);
        assert(s.nextPickup >= 240 && s.nextPickup <= 390);
        first.add(s.nextPickup);
        for (let i = 0; i < 4; i++) {
            if (i === 3)
                s.pickups.pop();
            const due = s.nextPickup;
            s.tick = due - 2;
            const before = structuredClone(s.pickups);
            A.step(s);
            assert.deepEqual(s.pickups, before);
            A.step(s);
            assert.equal(s.pickups.length, i === 0 ? 1 : 2);
            if (i === 2)
                assert.deepEqual(s.pickups, before);
            const gap = s.nextPickup - due;
            assert(gap >= 360 && gap <= 600);
            gaps.add(gap);
        }
    }
    assert(first.has(240) && first.has(390) && gaps.has(360) && gaps.has(600));
});
test('continuous fire exceeds five simultaneous shells while respecting cooldown and TTL', () => {
    const s = open();
    s.walls = [];
    assert.equal(C.cooldown, 9);
    assert.equal(C.cooldown / C.hz, 0.3);
    assert.equal(C.cooldown % C.decisionEvery, 0);
    for (let i = 0; i < 301; i++) {
        A.step(s, [{ fire: true }]);
        assert.equal(s.tanks[0].shots, Math.floor(i / 9) + 1);
        assert(s.bullets.every(b => b.age < 240 && b.age + b.ttl === 240));
    }
    assert.equal(s.bullets.length, 27);
    assert(!('maxShells' in A.observe(s, 0).constants));
    for (let i = 0; i < 240; i++)
        A.step(s);
    assert.equal(s.bullets.length, 0);
});
test('preview and shot share clipping, target interception, self hits and blocked muzzles', () => {
    for (const skill of ['laser', 'chain'])
        for (const x of [120, 160, 450]) {
            const s = open();
            s.tanks[0].skill = skill;
            Object.assign(s.tanks[1], { x: 300, y: 100 });
            s.walls.push({ x, y: 50, w: 9, h: 100 });
            const before = structuredClone(s);
            const path = A.previewLaser(s, s.tanks[0]);
            assert.deepEqual(s, before);
            A.step(s, [{ fire: true }]);
            assert.deepEqual(s.events.find(e => e.type === 'laser')?.segments ?? [], path);
            if (x === 120) {
                assert.equal(path.length, 0);
                assert.equal(s.tanks[0].skill, skill);
            }
            else if (x === 160) {
                assert.equal(path[0].x2, 159);
                assert.equal(s.tanks[0].alive, skill === 'laser');
            }
            else {
                assert.equal(path[0].x2, 284);
                assert.equal(s.winner, 0);
            }
        }
});
test('moving and rotating update chain preview for each of three pulses', () => {
    const s = open();
    Object.assign(s.tanks[0], { skill: 'chain', angle: .32 });
    s.walls.push({ x: 400, y: 120, w: 9, h: 240 });
    const paths = [];
    for (let i = 0; i <= 12; i++) {
        const pulse = i % 6 === 0;
        const path = A.previewLaser(s, s.tanks[0]);
        if (!i)
            assert.equal(path.length, 3);
        A.step(s, [pulse ? { fire: i === 0 } : { turn: .08, throttle: .3 }]);
        if (!pulse)
            continue;
        const shot = s.events.find(e => e.type === 'laser');
        assert(shot);
        for (const [j, seg] of path.entries())
            for (const k of Object.keys(seg))
                assert(Math.abs(seg[k] - shot.segments[j][k]) < 1e-8);
        paths.push(path);
    }
    assert.notDeepEqual(paths[0], paths[1]);
    assert.notDeepEqual(paths[1], paths[2]);
    assert.deepEqual(A.previewLaser(s, s.tanks[0]), []);
});
test('corner contact reflects both axes and exhausted bounce budget removes shell', () => {
    const s = open();
    s.walls.push({ x: 200, y: 200, w: 9, h: 9 });
    const b = {
        x: 194,
        y: 194,
        vx: 175,
        vy: 175,
        ttl: 50,
        age: 0,
        owner: 0,
        bounces: 0,
        type: 'shell'
    };
    s.bullets = [b, { ...b, bounces: C.maxBounces }];
    A.step(s);
    assert.equal(s.bullets.length, 1);
    assert.equal(b.bounces, 1);
    assert.equal(b.vx, -175);
    assert.equal(b.vy, -175);
});
test('tanks cannot cross walls or each other, equal-distance pickup stays neutral', () => {
    const s = open();
    Object.assign(s.tanks[1], { x: 132, y: 100, angle: Math.PI });
    s.pickups = [{ x: 116, y: 100, type: 'laser', id: 1 }];
    A.step(s, [{ throttle: 1 }, { throttle: 1 }]);
    assert.equal(s.pickups.length, 1);
    assert.deepEqual(s.tanks.map(t => t.x), [100, 132]);
    for (let i = 0; i < 60; i++)
        A.step(s, [{ throttle: -1 }]);
    assert(s.tanks[0].x >= 9 + C.radius);
});
test('v6 headless replay is deterministic beyond the first two pickup windows', () => {
    const files = Array(4).fill(path.join(__dirname, '../bots/template.js'));
    const a = match(files, { seed: 928, maxTicks: 1210, record: true });
    assert.equal(a.replay.version, 6);
    assert.equal(a.replay.frames.length, 404);
    const s = A.create(a.replay), other = A.create(a.replay);
    while (!s.done) {
        A.step(s, a.replay.frames[Math.floor(s.tick / C.decisionEvery)]);
        A.step(other);
        for (const t of other.tanks)
            A.previewLaser(other, t);
    }
    assert.deepEqual(s, other);
    assert.equal(s.pickups.length, 2);
    assert.equal(s.winner, a.winner);
    assert(a.players.every(p => !p.faults));
});

test('scatter checks each muzzle independently and consumes a single slot per volley', () => {
    for (const [wall, count] of [[null, 5], [{ x: 120, y: 100, w: 9, h: 40 }, 1], [{ x: 120, y: 60, w: 9, h: 80 }, 0]]) {
        const s = open();
        if (wall) s.walls.push(wall);
        s.tanks[0].skill = 'scatter';
        A.step(s, [{ fire: true }]);
        const t = s.tanks[0];
        assert.equal(t.skill, count ? null : 'scatter');
        assert.equal(t.cooldown, count ? C.cooldown : 0);
        assert.equal(t.shots, count ? 1 : 0);
        assert.equal(s.events.filter(e => e.type === 'fire' && e.weapon === 'scatter').length, t.shots);
        assert.equal(s.bullets.length, count);
        s.bullets.forEach((b, i) => {
            assert.equal(b.type, 'scatter');
            assert.equal(b.ttl, 104);
            assert(Math.abs(Math.hypot(b.vx, b.vy) - 310) < 1e-8);
            assert(Math.abs(Math.atan2(b.vy, b.vx) - (i - 2) * .14) < 1e-8);
        });
    }
});

test('armed frag preempts fire during and after cooldown, including held fire', () => {
    for (const age of [6, 12]) {
        const s = open();
        s.tanks[0].skill = 'frag';
        for (let i = 0; i < age; i++) A.step(s, [{ fire: !i || i < 6 }]);
        assert.equal(s.bullets.length, 1);
        const bomb = s.bullets[0];
        assert.equal(bomb.type, 'frag');
        assert.equal(bomb.vx, 155);
        assert.equal(bomb.ttl, 60 - age);
        s.tanks[0].skill = 'scatter';
        A.step(s, [{ fire: true }]);
        assert.deepEqual(s.events, [{ type: 'frag', x: bomb.x, y: bomb.y, owner: 0 }]);
        assert.equal(s.tanks[0].cooldown, 9);
        assert.equal(s.tanks[0].skill, 'scatter');
        assert.equal(s.tanks[0].shots, 1);
        assert.equal(s.bullets.length, 8);
        for (let i = 0; i < 10 && !s.done; i++) A.step(s);
        assert.equal(s.winner, 1);
        assert.equal(s.tanks[0].kills, 0);
    }
});

test('frag expires at tick 60, emits a velocity-aligned burst and preserves observation isolation', () => {
    const s = open();
    Object.assign(s.tanks[0], { skill: 'frag', angle: .37 });
    A.step(s, [{ fire: true }]);
    assert.equal(s.events[0].weapon, 'frag');
    for (let i = 1; i < 59; i++) A.step(s);
    assert.equal(s.bullets[0].ttl, 1);
    A.step(s);
    assert.equal(s.events[0].type, 'frag');
    assert.equal(s.bullets.length, 8);
    const obs = A.observe(s, 0);
    assert(!('events' in obs));
    obs.bullets[0].ttl = 0;
    obs.constants.fragSpeed = 0;
    assert.equal(C.fragSpeed, 155);
    s.bullets.forEach((b, i) => {
        assert.equal(b.type, 'shrapnel');
        assert.equal(b.ttl, 75);
        assert(Math.abs(b.vx - 300 * Math.cos(.37 + i * Math.PI / 4)) < 1e-8);
        assert(Math.abs(b.vy - 300 * Math.sin(.37 + i * Math.PI / 4)) < 1e-8);
    });
});

test('wall contact safely offsets shrapnel and emits bounce only for actual reflections', () => {
    const s = open();
    s.walls.push({ x: 300, y: 40, w: 9, h: 130 });
    s.bullets.push({ x: 300, y: 100, vx: 155, vy: 0, age: 59, ttl: 1, type: 'frag', owner: 0, bounces: 0 });
    A.step(s);
    assert(s.bullets.every(b => b.x < 297));
    A.step(s);
    assert(s.bullets.every(b => b.x < 297));
    assert.equal(s.events.filter(e => e.type === 'bounce' && e.bulletType === 'shrapnel').length, 3);
    for (const type of ['frag', 'scatter', 'shrapnel']) {
        const b = { x: 293, y: 100, vx: C[type + 'Speed'], vy: 0, age: 1, ttl: 20, type, owner: 0, bounces: C[type + 'Bounces'] - 1 };
        s.bullets = [b, { ...b, bounces: b.bounces + 1 }];
        A.step(s);
        assert.equal(s.bullets.length, 1);
        assert.equal(b.bounces, C[type + 'Bounces']);
        assert.deepEqual(s.events, [{ type: 'bounce', x: 300 - C[type + 'Radius'], y: 100, bulletType: type }]);
    }
});

test('a burst at a border join stays in the arena, and the other seat cannot trigger it', () => {
    const s = open();
    s.bullets = [{ x: 40, y: 100, vx: 155, vy: 0, age: 10, ttl: 50, owner: 0, bounces: 0, type: 'frag' }];
    A.step(s, [{}, { fire: true }]);
    assert.equal(s.bullets[0].type, 'frag');
    assert.equal(s.bullets[1].type, 'shell');
    Object.assign(s.bullets[0], { x: 1, y: 1 });
    A.step(s, [{ fire: true }]);
    const fragments = s.bullets.filter(b => b.type === 'shrapnel');
    assert.equal(fragments.length, 8);
    assert(fragments.every(b => b.x > 12 && b.y > 12));
    A.step(s);
    assert(fragments.every(b => b.x > 12 && b.y > 12));
});

test('scatter volleys and direct frag impacts resolve simultaneous eliminations together', () => {
    const s = open();
    s.tanks[0].skill = 'scatter';
    Object.assign(s.tanks[1], { x: 141, y: 100, angle: Math.PI, skill: 'frag' });
    A.step(s, [{ fire: true }, { fire: true }]);
    assert(s.done && s.winner === null);
    assert(s.tanks.every(t => !t.alive && t.kills === 1));
    assert.equal(s.events.filter(e => e.type === 'fire').length, 2);
    assert.equal(s.events.filter(e => e.type === 'eliminated').length, 2);
});

test('all four builtin bots including viper run deterministically with zero faults', () => {
    const roster = ['rookie', 'scout', 'orbit', 'viper'].map(n => path.join(__dirname, '../bots', n + '.js'));
    const a = match(roster, { seed: 42, maxTicks: 1800, record: true });
    const b = match(roster, { seed: 42, maxTicks: 1800, record: true });
    assert.deepEqual(a, b);
    assert(a.players.every(p => p.faults === 0));
});

test('all three AI submission bots run deterministically with zero faults', () => {
    const roster = [
        path.join(__dirname, '../bots/viper.js'),
        ...['codex', 'antigravity', 'grok'].map(n => path.join(__dirname, '../submissions', n + '.js'))
    ];
    const a = match(roster, { seed: 42, maxTicks: 1800, record: true });
    const b = match(roster, { seed: 42, maxTicks: 1800, record: true });
    assert.deepEqual(a, b);
    assert(a.players.every(p => p.faults === 0));
});

test('maxActiveShells caps simultaneous normal shells per tank without blocking skills or opponents', () => {
    const s = A.create({ seed: 5, maxActiveShells: 3 });
    s.width = 960;
    s.height = 600;
    s.walls = [];
    Object.assign(s.tanks[0], { x: 100, y: 100, angle: 0 });
    Object.assign(s.tanks[1], { x: 800, y: 500, angle: Math.PI });
    const obs0 = A.observe(s, 0);
    assert.equal(obs0.constants.maxActiveShells, 3);
    assert.equal(obs0.constants.maxAmmo, null);
    assert.equal(obs0.self.ammo, null);
    for (let i = 0; i < 60; i++)
        A.step(s, [{ fire: true }, {}]);
    assert.equal(s.tanks[0].shots, 3);
    assert.equal(s.bullets.filter(b => b.owner === 0 && b.type === 'shell').length, 3);
    // Opponent is unaffected by tank 0's active shell cap.
    A.step(s, [{ fire: true }, { fire: true }]);
    assert.equal(s.tanks[0].shots, 3);
    assert.equal(s.tanks[1].shots, 1);
    // Picked-up skills bypass the active normal-shell cap.
    s.tanks[0].skill = 'homing';
    A.step(s, [{ fire: true }, {}]);
    assert.equal(s.tanks[0].skill, null);
    assert.equal(s.tanks[0].shots, 4);
    assert.equal(s.bullets.filter(b => b.owner === 0 && b.type === 'homing').length, 1);
    // Once one normal shell disappears, tank 0 can fire another normal shell.
    const idx = s.bullets.findIndex(b => b.owner === 0 && b.type === 'shell');
    s.bullets.splice(idx, 1);
    s.tanks[0].cooldown = 0;
    A.step(s, [{ fire: true }, {}]);
    assert.equal(s.tanks[0].shots, 5);
    assert.equal(s.bullets.filter(b => b.owner === 0 && b.type === 'shell').length, 3);
});

test('maxAmmo caps total normal shells at 20, skips blocked muzzles and keeps skills playable at 0 ammo', () => {
    const s = A.create({ seed: 5, maxAmmo: 20 });
    s.width = 960;
    s.height = 600;
    s.walls = [{ x: 118, y: 50, w: 9, h: 100 }];
    Object.assign(s.tanks[0], { x: 100, y: 100, angle: 0 });
    Object.assign(s.tanks[1], { x: 800, y: 500, angle: Math.PI });
    assert.equal(A.observe(s, 0).constants.maxAmmo, 20);
    assert.equal(A.observe(s, 0).self.ammo, 20);
    assert.equal(A.observe(s, 0).enemies[0].ammo, 20);
    // Blocked muzzle does not consume ammo.
    A.step(s, [{ fire: true }, {}]);
    assert.equal(s.tanks[0].ammo, 20);
    assert.equal(s.tanks[0].shots, 0);
    // Clear wall and fire until ammo is exhausted.
    s.walls = [];
    for (let i = 0; i < 250; i++)
        A.step(s, [{ fire: true }, {}]);
    assert.equal(s.tanks[0].shots, 20);
    assert.equal(s.tanks[0].ammo, 0);
    assert.equal(A.observe(s, 0).self.ammo, 0);
    // Skills and frag detonation still work with 0 normal ammo and never decrement ammo below 0.
    s.tanks[0].skill = 'frag';
    s.tanks[0].cooldown = 0;
    A.step(s, [{ fire: true }, {}]);
    assert.equal(s.tanks[0].skill, null);
    assert.equal(s.tanks[0].ammo, 0);
    assert.equal(s.tanks[0].shots, 21);
    for (let i = 0; i < 6; i++)
        A.step(s, [{}, {}]);
    A.step(s, [{ fire: true }, {}]);
    assert.equal(s.bullets.filter(b => b.type === 'shrapnel').length, 8);
    assert.equal(s.tanks[0].ammo, 0);
    s.tanks[0].skill = 'laser';
    s.tanks[0].cooldown = 0;
    A.step(s, [{ fire: true }, {}]);
    assert.equal(s.tanks[0].skill, null);
    assert.equal(s.tanks[0].ammo, 0);
    assert.equal(s.tanks[0].shots, 22);
});

test('combined maxActiveShells and maxAmmo replay deterministically in headless runner', () => {
    const a = match(bots, { seed: 7, maxTicks: 900, maxActiveShells: 3, maxAmmo: 20, record: true });
    const b = match(bots, { seed: 7, maxTicks: 900, maxActiveShells: 3, maxAmmo: 20, record: true });
    assert.deepEqual(a, b);
    assert.equal(a.replay.maxActiveShells, 3);
    assert.equal(a.replay.maxAmmo, 20);
    const s = A.create(a.replay);
    while (!s.done)
        A.step(s, a.replay.frames[Math.floor(s.tick / C.decisionEvery)]);
    assert.equal(s.winner, a.winner);
    assert.equal(s.tick, a.ticks);
    assert.deepEqual(s.tanks.map(t => t.ammo), a.players.map(p => p.ammo));
    assert(s.tanks.every(t => t.ammo >= 0 && t.ammo <= 20));
});
