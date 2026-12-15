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

    let nextShot = 0;
    return { step(o) {
        observe(o);
        const target = enemies[0];
        if (!target) return {};
        routes();
        const visible = clear(self, target, c.bulletRadius);
        const aim = bearing(self, visible ? target : waypoint(target));
        const error = wrap(aim - self.angle);
        const turn = clamp(error * 3) * .72;
        const heading = self.angle + turn * c.turn / c.hz;
        const room = ray(self.x, self.y, cos(heading), sin(heading), c.bulletRadius, 55);
        const fire = visible && abs(error) < .13 && room.length >= 55 && o.tick >= nextShot;
        if (fire) nextShot = o.tick + c.hz;
        const approach = !visible || distance(self, target) > 220;
        return { turn, throttle: approach && abs(error) < .55 ? .66 : 0, fire };
    } };
}
