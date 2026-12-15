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

    let previous = [];
    function lead(e, type) {
        const old = previous.find(p => p.id === e.id);
        if (!old) return e;
        const vx = (e.x - old.x) / c.decisionEvery, vy = (e.y - old.y) / c.decisionEvery;
        if (hypot(vx, vy) < .15) return e;
        let p = e;
        for (let i = 0; i < 2; i++) {
            const ticks = min(16, 1 + max(0, distance(self, p) - 30) * c.hz / speed(type));
            p = { x: e.x + vx * ticks, y: e.y + vy * ticks };
        }
        return clear(e, p, c.radius) && free(p.x, p.y) ? p : e;
    }

    // Collinear faces share a mirror. Verify each virtual target against the
    // actual finite walls, including any intervening tanks and the shooter.
    const mirrors = new Map();
    function faces(pad) {
        if (!mirrors.has(pad)) {
            const xs = new Set(), ys = new Set();
            for (const w of walls) {
                xs.add(w.x - pad).add(w.x + w.w + pad);
                ys.add(w.y - pad).add(w.y + w.h + pad);
            }
            mirrors.set(pad, [
                ...Array.from(xs, x => ({ axis: 'x', at: x })),
                ...Array.from(ys, y => ({ axis: 'y', at: y }))
            ]);
        }
        return mirrors.get(pad);
    }

    function reflect(p, face) {
        const k = face.axis;
        return { x: p.x, y: p.y, [k]: 2 * face.at - p[k] };
    }

    function plan(type) {
        const pad = radius(type), instant = beam(type);
        const range = instant ? c.laserRange : type === 'scatter' ? 320 : type === 'frag' ? 310 : 610;
        const planes = faces(pad);
        let best = null, cost = Infinity;
        for (const e of enemies) {
            const d = distance(self, e);
            if (d > range && !clear(self, e, pad)) continue;
            function consider(image, banks, at) {
                const length = distance(self, image);
                if (banks && (length > range || length < 50)) return;
                const angle = bearing(self, image);
                const score = abs(wrap(angle - self.angle)) * 87 + banks * 28 + length * (instant ? .09 : .63);
                if (score >= cost) return;
                const targets = enemies.map(p => p === e ? at : p);
                const shot = inspect(self, angle, type, targets);
                if (shot.unsafe || shot.blocked || shot.hit !== at || shot.banks !== banks || shot.travel > length + 1) return;
                best = { angle, enemy: e, at };
                cost = score;
            }
            const aim = lead(e, type);
            consider(aim, 0, aim);
            if (aim !== e && !best) consider(e, 0, e);
            if (type === 'laser' || d > range || d * .63 + 28 >= cost && !instant) continue;
            for (const f of planes) {
                const k = f.axis;
                if ((self[k] - f.at) * (e[k] - f.at) <= 0) continue;
                const image = reflect(e, f);
                consider(image, 1, e);
            }
            if (type === 'homing' || type === 'scatter' || (!instant && cost < d * .63 + 56)) continue;
            for (const second of planes) {
                if (abs(second.at - e[second.axis]) > range) continue;
                const image = reflect(e, second);
                for (const first of planes) {
                    const k = first.axis;
                    if (first === second || (self[k] - first.at) * (image[k] - first.at) <= 0) continue;
                    if (k === second.axis && (first.at - second.at) * (e[k] - second.at) <= 0) continue;
                    const delta = 2 * first.at - image[k] - self[k];
                    if (abs(delta) > range || (!instant && abs(delta) * .63 + 56 >= cost)) continue;
                    consider(reflect(image, first), 2, e);
                }
            }
        }
        return best;
    }

    function attack(o, pose, aim, route) {
        const burst = detonate(o, true);
        if (burst !== null) return burst;
        if (self.cooldown > 1 || self.chainLeft) return false;
        const type = weapon(), angle = pose.angle;
        const targets = aim ? enemies.map(e => e === aim.enemy ? aim.at : e) : enemies;
        const shot = inspect(pose, angle, type, targets);
        if (shot.blocked || shot.unsafe) return false;
        if (type === 'scatter') {
            let close = shot.travel < 320;
            for (const i of [-2, -1, 1, 2]) {
                const side = inspect(pose, angle + i * c.scatterSpread, type, targets);
                if (side.unsafe) return false;
                if (side.travel < 280) close = true;
            }
            return close;
        }
        if (type === 'frag' && shot.travel > 310) return false;
        if (shot.hit && shot.banks <= 2) return true;
        if (type === 'homing' && !aim && distance(self, enemies[0]) < 350) {
            const ahead = ray(pose.x, pose.y, cos(angle), sin(angle), radius(type), 140);
            return ahead.length > 95 && abs(route.error) < .22 &&
                abs(wrap(bearing(pose, enemies[0]) - angle)) < 1.25;
        }
        return false;
    }

    // Project once per observation, then reuse the same time slices for each move.
    function forecast(o, horizon) {
        const field = Array.from({ length: horizon + 1 }, () => []);
        // Compare the swept segment to the tank *after* this tick's movement.
        function sweep(t, x, y, dx, dy, length, pad) {
            const r = c.radius + pad;
            const reach = c.speed * t / c.hz + r + 26 + length;
            if (abs(x - self.x) <= reach && abs(y - self.y) <= reach)
                field[t].push({ x, y, dx, dy, length, r, weight: 1 });
        }
        function mark(t, x, y, r, weight = 1) {
            const reach = c.speed * t / c.hz + r + 26;
            if (abs(x - self.x) <= reach && abs(y - self.y) <= reach)
                field[t].push({ x, y, dx: 0, dy: 0, length: 0, r, weight });
        }
        for (const b of o.bullets) {
            const pad = radius(b.type), step = speed(b.type) / c.hz;
            const end = min(horizon, b.ttl - 1);
            if (end < 1 || distance(b, self) > end * (step + c.speed / c.hz) + 48) continue;
            if (b.type === 'homing') {
                let x = b.x, y = b.y, angle = atan2(b.vy, b.vx), count = b.bounces;
                const targets = [self, ...enemies].filter(e => e.id !== b.owner);
                for (let t = 1; t <= end; t++) {
                    if (targets.length && b.age + t - 1 >= 9) {
                        let nearest = targets[0];
                        for (const p of targets)
                            if (hypot(p.x - x, p.y - y) < hypot(nearest.x - x, nearest.y - y)) nearest = p;
                        const delta = wrap(atan2(nearest.y - y, nearest.x - x) - angle);
                        const rate = c.homingTurn / c.hz;
                        angle += clamp(delta / rate) * rate;
                    }
                    let dx = cos(angle), dy = sin(angle);
                    const wall = ray(x, y, dx, dy, pad, step);
                    x += dx * wall.length;
                    y += dy * wall.length;
                    if (wall.flipX || wall.flipY) {
                        if (++count > c.maxBounces) break;
                        if (wall.flipX) dx = -dx;
                        if (wall.flipY) dy = -dy;
                        angle = atan2(dy, dx);
                        x += dx * (step - wall.length + .001);
                        y += dy * (step - wall.length + .001);
                    }
                    if (count || b.owner !== self.id) mark(t, x, y, c.radius + pad);
                }
                continue;
            }
            const count = (c[b.type + 'Bounces'] ?? c.maxBounces) - b.bounces;
            trace(b, atan2(b.vy, b.vx), pad, step * end, count,
                (x, y, dx, dy, length, total, bounce) => {
                    if (!bounce && !b.bounces && b.owner === self.id && b.type !== 'shrapnel') return;
                    const first = max(1, floor(total / step) + 1);
                    for (let t = first; t <= end; t++) {
                        const start = max(0, (t - 1) * step - total);
                        if (start >= length) break;
                        const stop = min(length, t * step - total);
                        sweep(t, x + dx * start, y + dy * start, dx, dy, stop - start, pad);
                        if (b.type === 'frag' && b.owner !== self.id && b.age + t >= c.fragArmTicks)
                            mark(t, x + dx * stop, y + dy * stop, 48, .16);
                    }
                });
        }
        const lines = [];
        for (const e of enemies) {
            if (!e.chainLeft && !beam(e.skill)) continue;
            const chain = e.chainLeft || e.skill === 'chain';
            const due = e.chainLeft ? e.chainAt - o.tick + 1 : max(1, e.cooldown);
            if (due > horizon) continue;
            trace(e, e.angle, 1, c.laserRange, chain ? c.chainBounces : 0,
                (x, y, dx, dy, length, total) => {
                    if (!total && length < c.radius + 7) return true;
                    lines.push({ x, y, dx, dy, length, due });
                });
        }
        return { field, lines };
    }

    function danger(threats, p, t) {
        let risk = 0;
        for (const b of threats.field[t]) {
            const u = p.x - b.x, v = p.y - b.y;
            const along = max(0, min(b.length, u * b.dx + v * b.dy));
            const gap = hypot(u - along * b.dx, v - along * b.dy) - b.r;
            if (gap >= 17) continue;
            const hit = t <= c.decisionEvery ? 10000 : t <= 6 ? 1000 : 290;
            risk += b.weight * (17 - gap + (gap < .3 ? hit : 0));
        }
        for (const line of threats.lines) {
            if (t < line.due) continue;
            const u = p.x - line.x, v = p.y - line.y;
            const along = max(0, min(line.length, u * line.dx + v * line.dy));
            const d = hypot(u - along * line.dx, v - along * line.dy);
            risk += max(0, 30 - d) * 2;
        }
        return risk / (1 + .024 * t * t);
    }

    function maneuver(o, aim, route) {
        const horizon = 21, threats = forecast(o, horizon);
        const target = aim ? aim.enemy : enemies[0], d = distance(self, target);
        const duel = aim && (beam(weapon()) || !route.pickup || d < 265);
        const error = duel ? wrap(aim.angle - self.angle) : route.error;
        const rate = c.turn / c.hz;
        const steer = clamp(error / (rate * c.decisionEvery));
        const turns = new Set([steer, -1, 1, 0]);
        if (duel && abs(error) < rate && self.cooldown <= 1) turns.add(error / rate);
        const incoming = abs(wrap(bearing(target, self) - target.angle)) < .34;
        let best = -Infinity, move;
        for (const turn of turns) {
            for (const throttle of [1, -1, 0]) {
                let p = self, pose, risk = 0;
                for (let t = 1; t <= horizon; t++) {
                    p = drive(p, throttle, t <= 6 ? turn : 0);
                    if (t === 1) pose = p;
                    risk += danger(threats, p, t);
                }
                const angleLoss = abs(wrap(error - turn * rate * c.decisionEvery));
                const gain = distance(self, route.point) - distance(p, route.point);
                let score = -risk - (duel ? 69 : 44) * angleLoss;
                if (duel) {
                    const range = distance(p, target);
                    const preferred = incoming ? 150 : 67;
                    score += .32 * (abs(d - preferred) - abs(range - preferred));
                    if (incoming) {
                        const offset = abs((p.x - target.x) * sin(target.angle) - (p.y - target.y) * cos(target.angle));
                        score += min(36, offset) * .58;
                    }
                } else {
                    score += gain * .45;
                    if (abs(route.error) > 1 && throttle !== 0) score -= 10;
                }
                const fire = attack(o, pose, aim, route);
                if (fire) score += beam(weapon()) ? 220 : 34;
                if (self.chainLeft && self.chainAt === o.tick) {
                    const pulse = inspect(pose, pose.angle, 'chain', enemies);
                    if (pulse.unsafe) score -= 1500;
                    else if (pulse.hit) score += 260;
                }
                if (score > best) {
                    best = score;
                    move = { throttle, turn, fire };
                }
            }
        }
        return action(move.throttle, move.turn, move.fire);
    }

    return { step(o) {
        observe(o);
        if (!enemies.length) return {};
        const aim = plan(weapon());
        previous = enemies;
        const route = navigate(o, aim ? aim.enemy : enemies[0], !!aim);
        return maneuver(o, aim, route);
    } };
}
