const A = require('../src/engine'), { performance } = require('node:perf_hooks');
const s = A.create({ seed: 808, players: ['A', 'B', 'C', 'D'], maxTicks: 30000 });
console.log('init', s.pickups.length, s.nextPickup, s.walls.length);
const coords = s.centers.slice(0, 20);
const wave = () => Array.from({ length: 80 }, (_, i) => ({
    ...coords[i % 20],
    vx: 250 * Math.cos(i),
    vy: 250 * Math.sin(i),
    ttl: 240,
    age: 0,
    type: 'shell',
    bounces: 0,
    owner: i % 4
}));
let samples = [];
for (let batch = 0; batch < 21; batch++) {
    const t = performance.now();
    for (let i = 0; i < 300; i++) {
        s.bullets = wave();
        s.done = false;
        s.tanks.forEach(t => {
            t.alive = true;
            t.hp = 1;
        });
        A.step(s, []);
        if (i % 3 === 0)
            for (let j = 0; j < 4; j++)
                A.observe(s, j);
    }
    if (batch)
        samples.push((performance.now() - t) / 300);
}
console.log('ms/tick (80 shells + 4 observations per decision, no bots)', samples.sort((a, b) => a - b)[10]);
