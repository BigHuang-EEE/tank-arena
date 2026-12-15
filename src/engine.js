(function (root, factory) {
    if (typeof module === 'object')
        module.exports = factory();
    else
        root.Arena = factory();
})(globalThis, function () {
    'use strict';
    const VERSION = 6;
    const C = Object.freeze({
        width: 960,
        height: 600,
        hz: 30,
        decisionEvery: 3,
        radius: 15,
        speed: 135,
        reverse: 95,
        turn: 3.4,
        bulletSpeed: 250,
        bulletRadius: 4,
        cooldown: 9,
        hp: 1,
        maxTicks: 2700,
        bulletTTL: 240,
        maxBounces: 12,
        cell: 120,
        wall: 9,
        pickupRadius: 12,
        pickupFirstMin: 8,
        pickupFirstMax: 13,
        pickupGapMin: 12,
        pickupGapMax: 20,
        pickupLimit: 2,
        laserRange: 2200,
        chainBounces: 2,
        chainInterval: 6,
        homingSpeed: 205,
        homingTurn: 2.1,
        scatterSpeed: 310,
        scatterRadius: 3,
        scatterTTL: 105,
        scatterBounces: 6,
        scatterCount: 5,
        scatterSpread: .14,
        fragSpeed: 155,
        fragRadius: 6,
        fragTTL: 60,
        fragBounces: 10,
        fragArmTicks: 6,
        shrapnelSpeed: 300,
        shrapnelRadius: 3,
        shrapnelTTL: 75,
        shrapnelBounces: 5,
        shrapnelCount: 8
    });
    const SKILLS = ['laser', 'chain', 'homing', 'scatter', 'frag'];
    const projectiles = {
        shell: { speed: C.bulletSpeed, radius: C.bulletRadius, ttl: C.bulletTTL, bounces: C.maxBounces },
        homing: { speed: C.homingSpeed, radius: C.bulletRadius, ttl: C.bulletTTL, bounces: C.maxBounces },
        scatter: { speed: C.scatterSpeed, radius: C.scatterRadius, ttl: C.scatterTTL, bounces: C.scatterBounces },
        frag: { speed: C.fragSpeed, radius: C.fragRadius, ttl: C.fragTTL, bounces: C.fragBounces },
        shrapnel: { speed: C.shrapnelSpeed, radius: C.shrapnelRadius, ttl: C.shrapnelTTL, bounces: C.shrapnelBounces }
    };
    const TAU = 2 * Math.PI, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), angle = a => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI, dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    function rng(seed) {
        let s = seed >>> 0;
        return () => {
            s = (s + 0x6D2B79F5) >>> 0;
            let t = s;
            t = Math.imul(t ^ t >>> 15, t | 1);
            t ^= t + Math.imul(t ^ t >>> 7, t | 61);
            return ((t ^ t >>> 14) >>> 0) / 4294967296;
        };
    }
    function shuffle(a, r) {
        for (let i = a.length - 1; i > 0; i--) {
            let j = Math.floor(r() * (i + 1));
            [a[i], a[j]] = [a[j], a[i]];
        }
        return a;
    }
    const MAPS = [
        // Compact fast skirmishes
        { cols: 5, rows: 4, openMin: .24, openMax: .44, branch: .25 },
        { cols: 6, rows: 4, openMin: .22, openMax: .42, branch: .22 },
        { cols: 6, rows: 5, openMin: .20, openMax: .40, branch: .20 },
        // Classic medium arenas
        { cols: 7, rows: 5, openMin: .18, openMax: .40, branch: .20 },
        { cols: 8, rows: 5, openMin: .18, openMax: .42, branch: .25 },
        { cols: 8, rows: 6, openMin: .16, openMax: .36, branch: .18 },
        { cols: 9, rows: 5, openMin: .16, openMax: .38, branch: .22 },
        // Large intricate labyrinths
        { cols: 9, rows: 6, openMin: .12, openMax: .30, branch: .16 },
        { cols: 10, rows: 6, openMin: .10, openMax: .28, branch: .18 },
        { cols: 10, rows: 7, openMin: .10, openMax: .26, branch: .15 },
        { cols: 11, rows: 7, openMin: .08, openMax: .24, branch: .20 },
        { cols: 12, rows: 8, openMin: .08, openMax: .22, branch: .18 }
    ];
    function maze(seed) {
        const r = rng(seed), spec = MAPS[Math.floor(r() * MAPS.length)];
        const nx = spec.cols, ny = spec.rows, width = nx * C.cell, height = ny * C.cell;
        let edges = [], adj = Array.from({ length: nx * ny }, () => []), centers = [];
        for (let y = 0; y < ny; y++)
            for (let x = 0; x < nx; x++) {
                let a = y * nx + x;
                centers.push({ x: (x + .5) * C.cell, y: (y + .5) * C.cell });
                for (let [dx, dy] of [[1, 0], [0, 1]]) {
                    if (x + dx >= nx || y + dy >= ny)
                        continue;
                    let b = (y + dy) * nx + x + dx, e = { a, b, open: false, wall: dx ? { x: (x + 1) * C.cell - C.wall / 2, y: y * C.cell - C.wall / 2, w: C.wall, h: C.cell + C.wall } : { x: x * C.cell - C.wall / 2, y: (y + 1) * C.cell - C.wall / 2, w: C.cell + C.wall, h: C.wall } };
                    edges.push(e);
                    adj[a].push(e);
                    adj[b].push(e);
                }
            }
        // Growing-tree spanning maze mixes DFS corridors with Prim-style junctions.
        const origin = Math.floor(r() * nx * ny);
        let seen = new Set([origin]), active = [origin];
        while (active.length) {
            const pick = r() < spec.branch ? Math.floor(r() * active.length) : active.length - 1;
            let a = active[pick], opts = adj[a].filter(e => !seen.has(e.a === a ? e.b : e.a));
            if (!opts.length) {
                active.splice(pick, 1);
                continue;
            }
            let e = opts[Math.floor(r() * opts.length)], b = e.a === a ? e.b : e.a;
            e.open = true;
            seen.add(b);
            active.push(b);
        }
        const openRate = spec.openMin + r() * (spec.openMax - spec.openMin);
        for (let e of edges)
            if (!e.open && r() < openRate)
                e.open = true;
        let walls = edges.filter(e => !e.open).map(e => e.wall);
        walls.push({ x: 0, y: 0, w: width, h: C.wall }, { x: 0, y: height - C.wall, w: width, h: C.wall }, { x: 0, y: 0, w: C.wall, h: height }, { x: width - C.wall, y: 0, w: C.wall, h: height });
        return { walls, centers, width, height, cols: nx, rows: ny };
    }
    function overlaps(x, y, r, w) {
        let dx = x - clamp(x, w.x, w.x + w.w), dy = y - clamp(y, w.y, w.y + w.h);
        return dx * dx + dy * dy < r * r;
    }
    function clear(x, y, r, walls, width = C.width, height = C.height) {
        return x >= r && y >= r && x <= width - r && y <= height - r && !walls.some(w => overlaps(x, y, r, w));
    }
    function rectHit(x, y, dx, dy, w, pad = 0) {
        let lo = -Infinity, hi = Infinity, nx = 0, ny = 0;
        for (let [a, d, min, max, axis] of [[x, dx, w.x - pad, w.x + w.w + pad, 0], [y, dy, w.y - pad, w.y + w.h + pad, 1]]) {
            if (Math.abs(d) < 1e-12) {
                if (a < min || a > max)
                    return null;
                continue;
            }
            let t1 = (min - a) / d, t2 = (max - a) / d, n = -Math.sign(d);
            if (t1 > t2)
                [t1, t2] = [t2, t1];
            if (t1 > lo + 1e-9) {
                lo = t1;
                nx = axis ? 0 : n;
                ny = axis ? n : 0;
            }
            else if (Math.abs(t1 - lo) < 1e-9) {
                if (axis)
                    ny = n;
                else
                    nx = n;
            }
            hi = Math.min(hi, t2);
            if (lo > hi)
                return null;
        }
        return lo >= -1e-8 && lo <= 1 && hi >= 0 ? { t: Math.max(0, lo), nx, ny } : null;
    }
    function segmentRect(x1, y1, x2, y2, w, pad = 0) {
        if (x1 >= w.x - pad && x1 <= w.x + w.w + pad && y1 >= w.y - pad && y1 <= w.y + w.h + pad)
            return 0;
        return rectHit(x1, y1, x2 - x1, y2 - y1, w, pad)?.t ?? null;
    }
    function segmentCircle(x1, y1, x2, y2, c, r) {
        let dx = x2 - x1, dy = y2 - y1, px = x1 - c.x, py = y1 - c.y, a = dx * dx + dy * dy, b = 2 * (px * dx + py * dy), cc = px * px + py * py - r * r;
        if (cc <= 0)
            return 0;
        let d = b * b - 4 * a * cc;
        if (d < 0 || a === 0)
            return null;
        let t = (-b - Math.sqrt(d)) / (2 * a);
        return t >= 0 && t <= 1 ? t : null;
    }
    function wallHit(s, x, y, dx, dy, pad) {
        let best = null;
        const left = Math.min(x, x + dx) - pad - 1e-6, right = Math.max(x, x + dx) + pad + 1e-6;
        const top = Math.min(y, y + dy) - pad - 1e-6, bottom = Math.max(y, y + dy) + pad + 1e-6;
        for (let w of s.walls) {
            if (w.x > right || w.x + w.w < left || w.y > bottom || w.y + w.h < top)
                continue;
            let h = rectHit(x, y, dx, dy, w, pad);
            if (!h)
                continue;
            if (!best || h.t < best.t - 1e-8)
                best = h;
            else if (Math.abs(h.t - best.t) < 1e-8) {
                best.nx = best.nx || h.nx;
                best.ny = best.ny || h.ny;
            }
        }
        return best;
    }
    function clean(a) {
        a = a || {};
        const n = v => typeof v === 'number' && Number.isFinite(v) ? clamp(v, -1, 1) : 0;
        return { throttle: n(a.throttle), turn: n(a.turn), fire: a.fire === true };
    }
    function create({ seed = 1, players = ['A', 'B'], maxTicks = C.maxTicks, maxActiveShells = 0, maxAmmo = 0 } = {}) {
        if (players.length < 2 || players.length > 4)
            throw Error('2–4 players required');
        if (!Number.isInteger(maxActiveShells) || maxActiveShells < 0)
            throw Error('Invalid maxActiveShells');
        if (!Number.isInteger(maxAmmo) || maxAmmo < 0)
            throw Error('Invalid maxAmmo');
        const r = rng(seed ^ 0x1234), { walls, centers, width, height, cols, rows } = maze(seed);
        const minGap = Math.max(240, Math.min(width, height) * .42);
        let pool = shuffle([...centers], r), slots = [];
        for (let i = 0; i < players.length; i++) {
            let eligible = pool.filter(p => slots.every(q => dist(p, q) >= minGap));
            if (!eligible.length && minGap > 240)
                eligible = pool.filter(p => slots.every(q => dist(p, q) >= 240));
            let p = (eligible.length ? eligible : pool)[0];
            slots.push(p);
            pool = pool.filter(q => q !== p);
        }
        let s = {
            seed: seed >>> 0,
            tick: 0,
            maxTicks,
            maxActiveShells,
            maxAmmo,
            width,
            height,
            cols,
            rows,
            walls,
            centers,
            tanks: players.map((name, id) => ({
                id,
                name,
                ...slots[id],
                angle: r() * TAU - Math.PI,
                hp: 1,
                cooldown: 0,
                ammo: maxAmmo > 0 ? maxAmmo : null,
                skill: null,
                chainLeft: 0,
                chainAt: 0,
                score: 0,
                kills: 0,
                shots: 0,
                hits: 0,
                alive: true
            })),
            bullets: [],
            pickups: [],
            events: [],
            done: false,
            winner: null,
            reason: null,
            nextPickup: pickupDelay(seed, 0),
            pickupAttempt: 0,
            pickupSerial: 0
        };
        return s;
    }
    // Schedule attempts independently of spawn positions, pickups and controller RNG.
    function pickupDelay(seed, attempt) {
        const min = (attempt ? C.pickupGapMin : C.pickupFirstMin) * C.hz;
        const max = (attempt ? C.pickupGapMax : C.pickupFirstMax) * C.hz;
        const random = rng(seed ^ 0x61c88647 ^ Math.imul(attempt, 0x85ebca6b));
        return min + Math.floor(random() * (max - min + 1));
    }
    function spawnPickup(s) {
        if (s.pickups.length >= C.pickupLimit)
            return;
        let r = rng(s.seed ^ Math.imul(++s.pickupSerial, 0x9E3779B9)), p = shuffle([...s.centers], r).find(p => s.tanks.every(t => !t.alive || dist(p, t) > 52) && s.pickups.every(q => dist(p, q) > 80));
        if (p)
            s.pickups.push({ ...p, id: s.pickupSerial, type: SKILLS[Math.floor(r() * SKILLS.length)] });
    }
    function observe(s, id) {
        let t = s.tanks[id];
        const width = s.width ?? C.width, height = s.height ?? C.height;
        const cols = s.cols ?? width / C.cell, rows = s.rows ?? height / C.cell;
        return {
            version: VERSION,
            tick: s.tick,
            timeLeft: s.maxTicks === 0 ? null : (s.maxTicks - s.tick) / C.hz,
            arena: { width, height, cell: C.cell, cols, rows },
            self: { ...t },
            enemies: s.tanks.filter(t => t.id !== id).map(t => ({ ...t })),
            walls: s.walls.map(w => ({ ...w })),
            bullets: s.bullets.map(b => ({ ...b })),
            pickups: s.pickups.map(p => ({ ...p })),
            constants: {
                ...C,
                width,
                height,
                maxActiveShells: s.maxActiveShells || null,
                maxAmmo: s.maxAmmo || null
            }
        };
    }
    function muzzle(s, t, pad, heading = t.angle) {
        let x = t.x + Math.cos(heading) * (C.radius + 7), y = t.y + Math.sin(heading) * (C.radius + 7);
        const width = s.width ?? C.width, height = s.height ?? C.height;
        return clear(x, y, pad, s.walls, width, height) && !s.walls.some(w => segmentRect(t.x, t.y, x, y, w, pad) !== null) ? { x, y } : null;
    }
    function trace(s, b, dx, dy, pad, maxBounce, hit, segments) {
        for (let n = 0; n < 20; n++) {
            let w = wallHit(s, b.x, b.y, dx, dy, pad), limit = w ? w.t : 1.000001, target = null;
            for (let t of s.tanks) {
                if (!t.alive || (t.id === b.owner && !b.bounces && b.type !== 'shrapnel'))
                    continue;
                let h = segmentCircle(b.x, b.y, b.x + dx, b.y + dy, t, C.radius + pad);
                if (h !== null && h < limit) {
                    limit = h;
                    target = t;
                }
            }
            let k = Math.min(1, limit), x = b.x + dx * k, y = b.y + dy * k;
            if (segments)
                segments.push({ x1: b.x, y1: b.y, x2: x, y2: y });
            b.x = x;
            b.y = y;
            if (target) {
                hit(target.id, b.owner);
                return false;
            }
            if (!w)
                return true;
            if (b.bounces >= maxBounce)
                return false;
            b.bounces++;
            if (b.type)
                s.events.push({ type: 'bounce', x, y, bulletType: b.type });
            let rx = w.nx ? -1 : 1, ry = w.ny ? -1 : 1;
            b.vx *= rx;
            b.vy *= ry;
            dx *= rx * (1 - k);
            dy *= ry * (1 - k);
            b.x += w.nx * .001;
            b.y += w.ny * .001;
            if (Math.abs(dx) + Math.abs(dy) < 1e-7)
                return true;
        }
        return false;
    }
    function laserPath(s, t, chain, hit = () => { }) {
        const p = muzzle(s, t, 1);
        if (!p)
            return [];
        const vx = Math.cos(t.angle), vy = Math.sin(t.angle), segments = [];
        trace(s, { ...p, vx, vy, owner: t.id, bounces: 0 }, vx * C.laserRange, vy * C.laserRange, 1, chain ? C.chainBounces : 0, hit, segments);
        return segments;
    }
    function previewLaser(s, t) {
        if (!t.alive || (!t.chainLeft && t.skill !== 'laser' && t.skill !== 'chain'))
            return [];
        return laserPath(s, t, !!t.chainLeft || t.skill === 'chain');
    }
    function projectile(type, owner, { x, y }, heading) {
        const { speed, ttl } = projectiles[type];
        return { x, y, vx: Math.cos(heading) * speed, vy: Math.sin(heading) * speed,
            owner, ttl, bounces: 0, type, age: 0 };
    }
    function burstOrigin(walls, { x, y }, width = C.width, height = C.height) {
        // Trace requires a free starting point, including at joins between padded walls.
        const pad = C.shrapnelRadius + .001;
        const inside = (px, py, w) => px > w.x - pad && px < w.x + w.w + pad
            && py > w.y - pad && py < w.y + w.h + pad;
        const touching = walls.filter(w => inside(x, y, w));
        if (!touching.length)
            return { x, y };
        const xs = [x], ys = [y];
        for (const w of touching) {
            xs.push(w.x - pad, w.x + w.w + pad);
            ys.push(w.y - pad, w.y + w.h + pad);
        }
        let best = null, distance = Infinity;
        for (const px of xs) for (const py of ys) {
            const d = Math.hypot(px - x, py - y);
            if (d >= distance || px < pad || py < pad || px > width - pad || py > height - pad
                || walls.some(w => inside(px, py, w)))
                continue;
            best = { x: px, y: py };
            distance = d;
        }
        return best;
    }
    function detonate(s, b, fragments) {
        const { owner, x, y } = b, heading = Math.atan2(b.vy, b.vx);
        s.events.push({ type: 'frag', x, y, owner });
        const origin = burstOrigin(s.walls, b, s.width ?? C.width, s.height ?? C.height);
        if (!origin)
            return;
        for (let k = 0; k < C.shrapnelCount; k++)
            fragments.push(projectile('shrapnel', owner, origin, heading + k * TAU / C.shrapnelCount));
    }
    function step(s, actions = []) {
        if (s.done)
            return s;
        let dt = 1 / C.hz;
        const width = s.width ?? C.width, height = s.height ?? C.height;
        s.events = [];
        let old = s.tanks.map(t => ({ ...t })), proposed = s.tanks.map((t, i) => {
            if (!t.alive)
                return { ...t };
            let a = clean(actions[i]), h = a.turn ? angle(t.angle + a.turn * C.turn * dt) : t.angle, v = a.throttle * (a.throttle >= 0 ? C.speed : C.reverse) * dt, x = t.x + Math.cos(h) * v, y = t.y + Math.sin(h) * v;
            if (!clear(x, t.y, C.radius, s.walls, width, height))
                x = t.x;
            if (!clear(x, y, C.radius, s.walls, width, height))
                y = t.y;
            return { ...t, x, y, angle: h, cooldown: Math.max(0, t.cooldown - 1) };
        });
        for (let iter = 0; iter < proposed.length; iter++) {
            let blocked = new Set();
            for (let i = 0; i < proposed.length; i++)
                for (let j = i + 1; j < proposed.length; j++) {
                    let a = proposed[i], b = proposed[j];
                    if (a.alive && b.alive && dist(a, b) < 2 * C.radius) {
                        blocked.add(i);
                        blocked.add(j);
                    }
                }
            if (!blocked.size)
                break;
            for (let i of blocked) {
                proposed[i].x = old[i].x;
                proposed[i].y = old[i].y;
            }
        }
        s.tanks = proposed;
        let damage = s.tanks.map(() => []), hit = (target, owner) => {
            damage[target].push(owner);
            s.tanks[owner].hits++;
            s.events.push({ type: 'hit', x: s.tanks[target].x, y: s.tanks[target].y, owner, target });
        };
        s.pickups = s.pickups.filter(p => {
            let ts = s.tanks.filter(t => t.alive && !t.skill && !t.chainLeft && dist(t, p) < C.radius + C.pickupRadius).sort((a, b) => dist(a, p) - dist(b, p));
            if (!ts.length || ts.length > 1 && Math.abs(dist(ts[0], p) - dist(ts[1], p)) < 1e-8)
                return true;
            ts[0].skill = p.type;
            s.events.push({ type: 'pickup', x: p.x, y: p.y, target: ts[0].id, skill: p.type });
            return false;
        });
        function laser(t, chain) {
            const segments = laserPath(s, t, chain, hit);
            if (!segments.length)
                return false;
            const x = segments[0].x1, y = segments[0].y1;
            s.events.push({ type: 'fire', x, y, angle: t.angle, owner: t.id, weapon: chain ? 'chain' : 'laser' });
            s.events.push({ type: 'laser', x, y, owner: t.id, segments, chain });
            t.shots++;
            return true;
        }
        function shoot(t, type) {
            const count = type === 'scatter' ? C.scatterCount : 1;
            let muzzlePoint = null;
            for (let i = 0; i < count; i++) {
                const heading = t.angle + (i - (count - 1) / 2) * C.scatterSpread;
                const p = muzzle(s, t, projectiles[type].radius, heading);
                if (!p)
                    continue;
                s.bullets.push(projectile(type, t.id, p, heading));
                if (!muzzlePoint || i <= (count - 1) / 2)
                    muzzlePoint = p;
            }
            if (!muzzlePoint)
                return false;
            s.events.push({ type: 'fire', ...muzzlePoint, angle: t.angle, owner: t.id, weapon: type });
            t.shots++;
            return true;
        }
        for (let t of s.tanks) {
            if (!t.alive)
                continue;
            let a = clean(actions[t.id]);
            if (t.chainLeft && s.tick >= t.chainAt) {
                laser(t, true);
                t.chainLeft--;
                t.chainAt = s.tick + C.chainInterval;
                t.cooldown = C.cooldown;
                continue;
            }
            if (!a.fire)
                continue;
            const bomb = s.bullets.find(b => b.owner === t.id && b.type === 'frag' && b.age >= C.fragArmTicks);
            if (bomb) {
                bomb.ttl = 0;
                t.cooldown = C.cooldown;
                continue;
            }
            if (t.cooldown || t.chainLeft)
                continue;
            let type = t.skill || 'shell';
            // Active shell cap and total ammo apply only to normal shells; picked-up skills bypass them.
            if (type === 'shell') {
                if (typeof t.ammo === 'number' && t.ammo <= 0)
                    continue;
                if (s.maxActiveShells > 0 && s.bullets.filter(b => b.owner === t.id && b.type === 'shell').length >= s.maxActiveShells)
                    continue;
            }
            const chain = type === 'chain';
            const fired = (type === 'laser' || chain) ? laser(t, chain) : shoot(t, type);
            if (!fired)
                continue;
            if (type === 'shell' && typeof t.ammo === 'number')
                t.ammo--;
            t.skill = null;
            t.cooldown = C.cooldown;
            if (chain) {
                t.chainLeft = 2;
                t.chainAt = s.tick + C.chainInterval;
            }
        }
        const fragments = [];
        s.bullets = s.bullets.filter(b => {
            if (b.type === 'frag' && b.ttl <= 1) {
                detonate(s, b, fragments);
                return false;
            }
            if (b.type === 'homing' && b.age >= 9) {
                let ts = s.tanks.filter(t => t.alive && t.id !== b.owner).sort((a, c) => dist(a, b) - dist(c, b));
                if (ts.length) {
                    let h = Math.atan2(b.vy, b.vx), desired = Math.atan2(ts[0].y - b.y, ts[0].x - b.x);
                    h += clamp(angle(desired - h), -C.homingTurn * dt, C.homingTurn * dt);
                    b.vx = Math.cos(h) * C.homingSpeed;
                    b.vy = Math.sin(h) * C.homingSpeed;
                }
            }
            b.age++;
            b.ttl--;
            const spec = projectiles[b.type];
            return b.ttl > 0 && trace(s, b, b.vx * dt, b.vy * dt, spec.radius, spec.bounces, hit);
        });
        s.bullets.push(...fragments);
        for (let t of s.tanks) {
            if (!t.alive || !damage[t.id].length)
                continue;
            t.hp = 0;
            t.alive = false;
            t.chainLeft = 0;
            let owners = [...new Set(damage[t.id])];
            if (owners.length === 1 && owners[0] !== t.id) {
                s.tanks[owners[0]].kills++;
                s.tanks[owners[0]].score++;
            }
            s.events.push({ type: 'eliminated', x: t.x, y: t.y, target: t.id });
        }
        s.tick++;
        if (s.tick >= s.nextPickup) {
            spawnPickup(s);
            s.nextPickup += pickupDelay(s.seed, ++s.pickupAttempt);
        }
        let live = s.tanks.filter(t => t.alive);
        if (live.length <= 1 || (s.maxTicks !== 0 && s.tick >= s.maxTicks)) {
            s.done = true;
            s.reason = live.length <= 1 ? 'elimination' : 'time';
            s.winner = live.length === 1 ? live[0].id : null;
        }
        return s;
    }
    return {
        C,
        VERSION,
        previewLaser,
        rng,
        angle,
        clamp,
        create,
        observe,
        step,
        clean,
        segmentRect,
        maze,
        clear
    };
});
