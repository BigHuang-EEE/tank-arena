function createBot() {
    const { abs, atan2, cos, sin, hypot, min, max, floor, PI } = Math;
    const distance = (a, b) => hypot(a.x - b.x, a.y - b.y);
    const bearing = (a, b) => atan2(b.y - a.y, b.x - a.x);
    const wrap = a => atan2(sin(a), cos(a));
    const clamp = a => max(-1, min(1, a));
    let c, walls, cells, self, enemies;

    // Ray against the expanded wall rectangles. A corner can flip both axes.
    function ray(x, y, dx, dy, pad, range) {
        let length = range, flipX = false, flipY = false;
        const ix = 1 / (dx || 1e-15), iy = 1 / (dy || 1e-15);
        for (const w of walls) {
            const x0 = (w.x - pad - x) * ix, x1 = (w.x + w.w + pad - x) * ix;
            const nearX = min(x0, x1);
            if (nearX > length || max(x0, x1) < 0) continue;
            const y0 = (w.y - pad - y) * iy, y1 = (w.y + w.h + pad - y) * iy;
            const nearY = min(y0, y1), t = max(nearX, nearY);
            if (t < 0 || t > length || t > min(max(x0, x1), max(y0, y1))) continue;
            flipX = nearX >= t - 1e-7 || (t === length && flipX);
            flipY = nearY >= t - 1e-7 || (t === length && flipY);
            length = t;
        }
        return { length, flipX, flipY };
    }

    function clear(a, b, pad) {
        return ray(a.x, a.y, b.x - a.x, b.y - a.y, pad, 1).length === 1;
    }

    function cell(p) {
        return cells[floor(p.y / c.cell) * (c.width / c.cell) + floor(p.x / c.cell)];
    }

    function observe(o) {
        self = o.self;
        enemies = o.enemies.filter(e => e.alive).sort((a, b) => distance(self, a) - distance(self, b));
        if (cells) return;
        c = o.constants;
        walls = o.walls;
        cells = [];
        for (let y = c.cell / 2; y < c.height; y += c.cell)
            for (let x = c.cell / 2; x < c.width; x += c.cell)
                cells.push({ x, y, neighbors: [] });
        for (const p of cells)
            for (const q of cells)
                if (abs(p.x - q.x) + abs(p.y - q.y) === c.cell && clear(p, q, c.radius))
                    p.neighbors.push(q);
    }

    // Breadth-first from the current cell, then skip directly to visible waypoints.
    function routes() {
        const start = cell(self), queue = [start];
        for (const p of cells) p.steps = Infinity;
        start.steps = 0;
        for (const p of queue) {
            for (const q of p.neighbors) {
                if (q.steps !== Infinity) continue;
                q.steps = p.steps + 1;
                q.prev = p;
                queue.push(q);
            }
        }
    }

    function waypoint(goal) {
        if (clear(self, goal, c.radius + 2)) return goal;
        let p = cell(goal);
        while (p.steps && p.prev && !clear(self, p, c.radius + 2)) p = p.prev;
        return p;
    }

    const beam = type => type === 'laser' || type === 'chain';
    const radius = type => beam(type) ? 1 : c[type + 'Radius'] || c.bulletRadius;
    const speed = type => beam(type) ? Infinity : c[type + 'Speed'] || c.bulletSpeed;
    const weapon = () => self.chainLeft ? 'chain' : self.skill || 'shell';

    // Walk in order of impact, keeping distances measured from the tank center.
    function trace(origin, angle, pad, range, bounces, visit) {
        let { x, y } = origin, dx = cos(angle), dy = sin(angle), travelled = 0;
        for (let i = 0; i <= bounces && travelled < range; i++) {
            const { length, flipX, flipY } = ray(x, y, dx, dy, pad, range - travelled);
            if (visit(x, y, dx, dy, length, travelled, i)) break;
            if (!flipX && !flipY) break;
            x += dx * length;
            y += dy * length;
            travelled += length;
            if (flipX) x += (dx = -dx) * .001;
            if (flipY) y += (dy = -dy) * .001;
        }
    }

    function entry(x, y, dx, dy, p, r) {
        const u = p.x - x, v = p.y - y, cross = u * dy - v * dx;
        if (abs(cross) > r) return Infinity;
        const along = u * dx + v * dy, half = Math.sqrt(r * r - cross * cross);
        return along + half < 0 ? Infinity : max(0, along - half);
    }

    function inspect(origin, angle, type, targets) {
        const pad = radius(type), muzzle = c.radius + 7;
        const limit = type === 'chain' ? c.chainBounces : type === 'laser' ? 0 : 3;
        let blocked = false, unsafe = false, hit = null, travel = Infinity, banks = 0;
        trace(origin, angle, pad, beam(type) ? c.laserRange + muzzle : 850, limit,
            (x, y, dx, dy, length, total, bounce) => {
                if (!bounce && length <= muzzle) return blocked = true;
                const offset = bounce ? 0 : muzzle;
                let first = length;
                for (const e of targets) {
                    const t = offset + entry(x + dx * offset, y + dy * offset, dx, dy, e, c.radius + pad);
                    if (t < first) {
                        hit = e;
                        banks = bounce;
                        travel = total + t;
                        first = t;
                    }
                }
                // A held forward command can carry us into the returning round.
                const margin = beam(type) ? 0 : c.speed * (c.decisionEvery - 1) / c.hz + 1;
                if (bounce && entry(x, y, dx, dy, origin, c.radius + pad + margin) <= first) {
                    unsafe = true;
                    return true;
                }
                return !!hit;
            });
        return { blocked, unsafe, hit, travel, banks };
    }

    // The trigger is held for three ticks. Re-pressing it can detonate a live frag.
    function detonate(o, corner) {
        const bomb = o.bullets.find(b => b.owner === self.id && b.type === 'frag');
        if (!bomb) return null;
        if (bomb.age < c.fragArmTicks || distance(self, bomb) < 66) return false;
        for (const e of enemies) {
            const d = distance(bomb, e);
            if (d < 49 && clear(bomb, e, c.shrapnelRadius)) return true;
            if (corner && d < 86 && (!clear(self, e, c.bulletRadius) ||
                (bomb.x - e.x) * bomb.vx + (bomb.y - e.y) * bomb.vy >= 0)) return true;
        }
        return false;
    }

    function drive(p, throttle, turn) {
        const angle = p.angle + turn * c.turn / c.hz;
        const step = throttle * (throttle > 0 ? c.speed : c.reverse) / c.hz;
        let x = p.x + step * cos(angle), y = p.y + step * sin(angle);
        if (!free(x, p.y)) x = p.x;
        if (!free(x, y)) y = p.y;
        return { x, y, angle };
    }

    function free(x, y) {
        for (const w of walls) {
            const dx = max(0, w.x - x, x - w.x - w.w);
            if (dx >= c.radius) continue;
            const dy = max(0, w.y - y, y - w.y - w.h);
            if (dx * dx + dy * dy < c.radius * c.radius) return false;
        }
        return true;
    }

    let last, blockedTicks = 0, recoverUntil = 0;
    function navigate(o, target, fighting) {
        routes();
        if (last && last.moving && distance(self, last) < 1) blockedTicks++;
        else blockedTicks = 0;
        let goal = target, best = Infinity;
        if (!self.skill && !self.chainLeft) {
            for (const p of o.pickups) {
                const value = beam(p.type) ? 1.5 : p.type === 'scatter' ? 1.2 : 1;
                const cost = (cell(p).steps * c.cell + distance(self, p)) / (2 * value);
                if (cost < best && (!fighting || cost < 135)) {
                    best = cost;
                    goal = p;
                }
            }
        }
        if (blockedTicks >= 3) recoverUntil = o.tick + 18;
        const point = o.tick < recoverUntil ? cell(self) : waypoint(goal);
        const error = wrap(bearing(self, point) - self.angle);
        return { point, error, pickup: goal !== target };
    }

    function action(throttle, turn, fire) {
        last = { x: self.x, y: self.y, moving: abs(throttle) > .5 };
        return { throttle, turn, fire };
    }

    // A short look ahead suffices for approaching rounds and a nearby ricochet.
    function dodge(o, throttle, turn) {
        const threats = [];
        for (const b of o.bullets) {
            if (distance(b, self) > 155) continue;
            const step = speed(b.type) / c.hz;
            trace(b, atan2(b.vy, b.vx), radius(b.type), step * 8, 1,
                (x, y, dx, dy, length, total, bounce) => {
                    if (!bounce && !b.bounces && b.owner === self.id && b.type !== 'shrapnel') return;
                    for (let t = max(1, Math.ceil(total / step)); t <= min(8, b.ttl - 1); t++) {
                        const d = t * step - total;
                        if (d > length + 1e-6) break;
                        threats.push({ x: x + dx * d, y: y + dy * d, t });
                    }
                });
        }
        if (!threats.length) return { throttle, turn };
        let best = -1, choice;
        for (const [v, r] of [[throttle, turn], [-1, 0], [1, 0], [1, 1], [1, -1], [-1, -1], [-1, 1]]) {
            let clearance = 24;
            for (const p of threats) {
                const a = self.angle + r * c.turn * (p.t + 1) / (2 * c.hz);
                const d = v * (v > 0 ? c.speed : c.reverse) * p.t / c.hz;
                clearance = min(clearance, hypot(self.x + d * cos(a) - p.x, self.y + d * sin(a) - p.y));
            }
            if (clearance > best) {
                best = clearance;
                choice = { throttle: v, turn: r };
            }
            if (best >= 24) break;
        }
        return choice;
    }

    function trigger(o, pose, target) {
        const burst = detonate(o, false);
        if (burst !== null) return burst;
        if (!target || self.cooldown > 1 || self.chainLeft) return false;
        const type = weapon(), d = distance(pose, target);
        if (type === 'scatter' && d > 320 || type === 'frag' && d > 290) return false;
        const shot = inspect(pose, pose.angle, type, enemies);
        if (shot.blocked || shot.unsafe || !shot.hit || shot.banks) return false;
        if (type === 'scatter') {
            for (const i of [-2, -1, 1, 2])
                if (inspect(pose, pose.angle + i * c.scatterSpread, type, enemies).unsafe) return false;
        }
        return true;
    }

    return { step(o) {
        observe(o);
        if (!enemies.length) return {};
        const visible = enemies.find(e => clear(self, e, radius(weapon())));
        const target = visible || enemies[0], d = distance(self, target);
        const route = navigate(o, target, visible && d < 320);
        const attack = visible && (!route.pickup || d < 220);
        const error = attack ? wrap(bearing(self, target) - self.angle) : route.error;
        const turn = clamp(error * c.hz / (c.turn * c.decisionEvery));
        let throttle = abs(error) < .6 ? 1 : 0;
        if (attack && d < 205) throttle = d < 90 ? -.7 : 0;
        const move = dodge(o, throttle, turn);
        const pose = drive(self, move.throttle, move.turn);
        return action(move.throttle, move.turn, trigger(o, pose, visible));
    } };
}
