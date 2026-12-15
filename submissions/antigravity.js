function createBot(config) {
    'use strict';
    const { abs, atan2, cos, sin, hypot, min, max, floor, ceil, sqrt, PI } = Math;
    const TAU = 2 * PI;

    // Tunable policy weights (refined via multi-seed 4P FFA optimization)
    const P = {
        h1: 3,
        h2: 21,
        margin: 18.0,
        hitNear: 24000,
        hitMid: 4200,
        hitFar: 900,
        decayK: 0.022,
        laserWeight: 5.0,
        laserUrgent: 3800,
        imminentWeight: 1.8,
        safeBranchBonus: 11,
        backupWeight: 0.0,
        wallPinPen: 0,
        angleDuel: 76,
        angleNav: 45,
        progressNav: 2.45,
        strafeGain: 0.72,
        rangeWeight: 0.42,
        prefClose: 74,
        prefIncoming: 156,
        prefBeam: 225,
        prefScatter: 105,
        crossfirePen: 42,
        deadEndPen: 28,
        fireBeam: 460,
        fireScatter: 165,
        fireFrag: 125,
        fireHoming: 108,
        fireShell: 54,
        chainHitBonus: 580,
        chainSelfPen: 26000,
        caution3: 1.38,
        caution2: 1.18,
        caution1: 1.02,
        pickupChain: 2.85,
        pickupLaser: 2.35,
        pickupScatter: 1.72,
        pickupFrag: 1.40,
        pickupHoming: 1.30,
        pickupThresh: 105,
        maxFireCd: 3,
        movingSnap: 1,
        ffaTargetBonus: 16,
        leadDamp: 0.92,
        leadBase: 0.55
    };

    const wrap = a => {
        let r = (a + PI) % TAU;
        if (r < 0) r += TAU;
        return r - PI;
    };
    const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
    const dist2 = (ax, ay, bx, by) => { const dx = ax - bx, dy = ay - by; return dx * dx + dy * dy; };
    const dist = (ax, ay, bx, by) => hypot(ax - bx, ay - by);

    let init = false;
    let C, WIDTH, HEIGHT, CELL, COLS, ROWS, NCELLS;
    let TANK_R, MUZZLE_DIST, TURN_STEP, FWD_STEP, REV_STEP;
    let walls = [];
    let cellWalls = [];
    let cellCX, cellCY, cellAdj, cellDeg, cellDist;
    const planesCache = new Map();

    const enemyMem = new Map();
    let prevSelf = null;
    let blockedTicks = 0;
    let recoverUntil = 0;
    let lastAliveCount = 4;
    let lastElimTick = 0;
    let ffaPatience = false;

    let self, enemies, allAlive, curTick;
    let lastStepDead = false;

    const isBeam = t => t === 'laser' || t === 'chain';
    function pRadius(t) {
        if (t === 'laser' || t === 'chain') return 1;
        if (t === 'scatter') return C.scatterRadius;
        if (t === 'frag') return C.fragRadius;
        if (t === 'shrapnel') return C.shrapnelRadius;
        return C.bulletRadius;
    }
    function pSpeed(t) {
        if (t === 'laser' || t === 'chain') return Infinity;
        if (t === 'homing') return C.homingSpeed;
        if (t === 'scatter') return C.scatterSpeed;
        if (t === 'frag') return C.fragSpeed;
        if (t === 'shrapnel') return C.shrapnelSpeed;
        return C.bulletSpeed;
    }
    function pBounces(t) {
        if (t === 'laser') return 0;
        if (t === 'chain') return C.chainBounces;
        if (t === 'scatter') return C.scatterBounces;
        if (t === 'frag') return C.fragBounces;
        if (t === 'shrapnel') return C.shrapnelBounces;
        return C.maxBounces;
    }
    const curWeapon = () => (self.chainLeft ? 'chain' : (self.skill || 'shell'));
    const cellOf = (x, y) => clamp(floor(y / CELL), 0, ROWS - 1) * COLS + clamp(floor(x / CELL), 0, COLS - 1);

    function free(x, y) {
        if (x < TANK_R || y < TANK_R || x > WIDTH - TANK_R || y > HEIGHT - TANK_R) return false;
        const list = cellWalls[cellOf(x, y)];
        const r2 = TANK_R * TANK_R;
        for (let i = 0; i < list.length; i++) {
            const w = list[i];
            const clx = x < w.x ? w.x : (x > w.x2 ? w.x2 : x);
            const cly = y < w.y ? w.y : (y > w.y2 ? w.y2 : y);
            const dx = x - clx, dy = y - cly;
            if (dx * dx + dy * dy < r2) return false;
        }
        return true;
    }

    function wallClearance(x, y) {
        let minD = min(x - TANK_R, y - TANK_R, WIDTH - TANK_R - x, HEIGHT - TANK_R - y);
        const list = cellWalls[cellOf(x, y)];
        for (let i = 0; i < list.length; i++) {
            const w = list[i];
            const clx = x < w.x ? w.x : (x > w.x2 ? w.x2 : x);
            const cly = y < w.y ? w.y : (y > w.y2 ? w.y2 : y);
            const d = hypot(x - clx, y - cly) - TANK_R;
            if (d < minD) minD = d;
        }
        return minD < 0 ? 0 : minD;
    }

    let rayT = 0, rayHit = false, rayNx = 0, rayNy = 0;

    function rayCast(x, y, dx, dy, pad, range) {
        let bestT = range, nx = 0, ny = 0, hit = false;
        const invDx = abs(dx) < 1e-12 ? 0 : 1 / dx;
        const invDy = abs(dy) < 1e-12 ? 0 : 1 / dy;

        let cx = clamp(floor(x / CELL), 0, COLS - 1);
        let cy = clamp(floor(y / CELL), 0, ROWS - 1);
        const stepX = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
        const stepY = dy > 0 ? 1 : (dy < 0 ? -1 : 0);

        let tMaxX = stepX > 0 ? ((cx + 1) * CELL - x) * invDx : (stepX < 0 ? (cx * CELL - x) * invDx : Infinity);
        let tMaxY = stepY > 0 ? ((cy + 1) * CELL - y) * invDy : (stepY < 0 ? (cy * CELL - y) * invDy : Infinity);
        const tDeltaX = stepX !== 0 ? abs(CELL * invDx) : Infinity;
        const tDeltaY = stepY !== 0 ? abs(CELL * invDy) : Infinity;

        for (let iter = 0; iter < 32; iter++) {
            const list = cellWalls[cy * COLS + cx];
            for (let i = 0; i < list.length; i++) {
                const w = list[i];
                const minX = w.x - pad, maxX = w.x2 + pad;
                const minY = w.y - pad, maxY = w.y2 + pad;
                let lo = -Infinity, hi = Infinity, cnx = 0, cny = 0;

                if (invDx === 0) {
                    if (x < minX || x > maxX) continue;
                } else {
                    let t1 = (minX - x) * invDx, t2 = (maxX - x) * invDx;
                    const s = dx > 0 ? -1 : 1;
                    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
                    lo = t1; cnx = s; hi = t2;
                    if (lo > hi || hi < 0 || lo > bestT + 1e-7) continue;
                }

                if (invDy === 0) {
                    if (y < minY || y > maxY) continue;
                } else {
                    let t1 = (minY - y) * invDy, t2 = (maxY - y) * invDy;
                    const s = dy > 0 ? -1 : 1;
                    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
                    if (t1 > lo + 1e-9) { lo = t1; cnx = 0; cny = s; }
                    else if (abs(t1 - lo) <= 1e-9) { cny = s; }
                    if (t2 < hi) hi = t2;
                    if (lo > hi || hi < 0) continue;
                }

                if (lo >= -1e-7 && lo <= range + 1e-7) {
                    const tc = lo < 0 ? 0 : lo;
                    if (tc <= range) {
                        if (!hit || tc < bestT - 1e-7) {
                            bestT = tc; nx = cnx; ny = cny; hit = true;
                        } else if (abs(tc - bestT) <= 1e-7) {
                            if (!nx) nx = cnx;
                            if (!ny) ny = cny;
                        }
                    }
                }
            }

            if (tMaxX < tMaxY) {
                if (tMaxX > bestT + 1e-6 || tMaxX > range) break;
                tMaxX += tDeltaX; cx += stepX;
                if (cx < 0 || cx >= COLS) break;
            } else {
                if (tMaxY > bestT + 1e-6 || tMaxY > range) break;
                tMaxY += tDeltaY; cy += stepY;
                if (cy < 0 || cy >= ROWS) break;
            }
        }
        rayT = hit ? bestT : range;
        rayHit = hit;
        rayNx = nx;
        rayNy = ny;
    }

    function insidePaddedWall(x, y, pad) {
        if (x < pad || y < pad || x > WIDTH - pad || y > HEIGHT - pad) return true;
        const list = cellWalls[cellOf(x, y)];
        for (let i = 0; i < list.length; i++) {
            const w = list[i];
            if (x >= w.x - pad && x <= w.x2 + pad && y >= w.y - pad && y <= w.y2 + pad) return true;
        }
        return false;
    }

    function clearLine(ax, ay, bx, by, pad) {
        if (insidePaddedWall(ax, ay, pad)) return false;
        const dx = bx - ax, dy = by - ay;
        const len = hypot(dx, dy);
        if (len < 1e-9) return true;
        rayCast(ax, ay, dx / len, dy / len, pad, len);
        return !rayHit || rayT >= len - 1e-6;
    }

    function muzzlePos(tx, ty, heading, pad) {
        const mx = tx + cos(heading) * MUZZLE_DIST;
        const my = ty + sin(heading) * MUZZLE_DIST;
        if (mx < pad || my < pad || mx > WIDTH - pad || my > HEIGHT - pad) return null;
        const list = cellWalls[cellOf(mx, my)];
        const r2 = pad * pad;
        for (let i = 0; i < list.length; i++) {
            const w = list[i];
            const clx = mx < w.x ? w.x : (mx > w.x2 ? w.x2 : mx);
            const cly = my < w.y ? w.y : (my > w.y2 ? w.y2 : my);
            const dx = mx - clx, dy = my - cly;
            if (dx * dx + dy * dy < r2) return null;
        }
        if (!clearLine(tx, ty, mx, my, pad)) return null;
        return { x: mx, y: my };
    }

    function initArena(o) {
        C = o.constants;
        WIDTH = o.arena ? o.arena.width : C.width;
        HEIGHT = o.arena ? o.arena.height : C.height;
        CELL = o.arena ? o.arena.cell : C.cell;
        COLS = o.arena ? o.arena.cols : floor(WIDTH / CELL);
        ROWS = o.arena ? o.arena.rows : floor(HEIGHT / CELL);
        NCELLS = COLS * ROWS;

        TANK_R = C.radius;
        MUZZLE_DIST = TANK_R + 7;
        TURN_STEP = C.turn / C.hz;
        FWD_STEP = C.speed / C.hz;
        REV_STEP = C.reverse / C.hz;

        walls = o.walls.map(w => ({ x: w.x, y: w.y, w: w.w, h: w.h, x2: w.x + w.w, y2: w.y + w.h }));
        const margin = TANK_R + 6;
        cellWalls = Array.from({ length: NCELLS }, () => []);
        for (let cy = 0; cy < ROWS; cy++) {
            const y0 = cy * CELL - margin, y1 = (cy + 1) * CELL + margin;
            for (let cx = 0; cx < COLS; cx++) {
                const x0 = cx * CELL - margin, x1 = (cx + 1) * CELL + margin;
                const list = cellWalls[cy * COLS + cx];
                for (let i = 0; i < walls.length; i++) {
                    const w = walls[i];
                    if (w.x2 >= x0 && w.x <= x1 && w.y2 >= y0 && w.y <= y1) list.push(w);
                }
            }
        }

        cellCX = new Float64Array(NCELLS);
        cellCY = new Float64Array(NCELLS);
        cellAdj = Array.from({ length: NCELLS }, () => []);
        cellDeg = new Uint8Array(NCELLS);
        for (let cy = 0; cy < ROWS; cy++) {
            for (let cx = 0; cx < COLS; cx++) {
                const idx = cy * COLS + cx;
                cellCX[idx] = (cx + 0.5) * CELL;
                cellCY[idx] = (cy + 0.5) * CELL;
            }
        }
        const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
        for (let cy = 0; cy < ROWS; cy++) {
            for (let cx = 0; cx < COLS; cx++) {
                const idx = cy * COLS + cx;
                for (let d = 0; d < 4; d++) {
                    const nx = cx + dirs[d][0], ny = cy + dirs[d][1];
                    if (nx < 0 || nx >= COLS || ny < 0 || ny >= ROWS) continue;
                    const nidx = ny * COLS + nx;
                    if (clearLine(cellCX[idx], cellCY[idx], cellCX[nidx], cellCY[nidx], TANK_R)) {
                        cellAdj[idx].push(nidx);
                    }
                }
                cellDeg[idx] = cellAdj[idx].length;
            }
        }

        cellDist = new Uint8Array(NCELLS * NCELLS);
        cellDist.fill(255);
        const q = new Int16Array(NCELLS);
        for (let s = 0; s < NCELLS; s++) {
            const base = s * NCELLS;
            cellDist[base + s] = 0;
            let h = 0, t = 0;
            q[t++] = s;
            while (h < t) {
                const u = q[h++];
                const du = cellDist[base + u] + 1;
                const nbrs = cellAdj[u];
                for (let i = 0; i < nbrs.length; i++) {
                    const v = nbrs[i];
                    if (cellDist[base + v] === 255) {
                        cellDist[base + v] = du;
                        q[t++] = v;
                    }
                }
            }
        }
        init = true;
    }

    function driveStep(x, y, angle, throttle, turn, out) {
        const h = turn !== 0 ? wrap(angle + turn * TURN_STEP) : angle;
        const v = throttle * (throttle >= 0 ? FWD_STEP : REV_STEP);
        let nx = x + cos(h) * v, ny = y + sin(h) * v;
        if (!free(nx, y)) nx = x;
        if (!free(nx, ny)) ny = y;
        out.x = nx; out.y = ny; out.angle = h;
    }

    function rayCircleEntry(x, y, dx, dy, cx, cy, r) {
        const ux = cx - x, uy = cy - y;
        const cross = ux * dy - uy * dx;
        if (abs(cross) > r) return Infinity;
        const along = ux * dx + uy * dy;
        const half = sqrt(r * r - cross * cross);
        if (along + half < 0) return Infinity;
        return along > half ? along - half : 0;
    }

    function pointSegDist(px, py, sx, sy, dx, dy, len) {
        const ux = px - sx, uy = py - sy;
        let a = ux * dx + uy * dy;
        if (a < 0) a = 0;
        else if (a > len) a = len;
        return hypot(ux - a * dx, uy - a * dy);
    }

    function traceRay(x, y, dx, dy, pad, maxRange, maxBounces, visit) {
        let travelled = 0;
        for (let b = 0; b <= maxBounces && travelled < maxRange; b++) {
            rayCast(x, y, dx, dy, pad, maxRange - travelled);
            const len = rayT, hit = rayHit, nx = rayNx, ny = rayNy;
            if (visit(x, y, dx, dy, len, travelled, b)) return;
            if (!hit) return;
            x += dx * len; y += dy * len; travelled += len;
            if (nx !== 0) { dx = -dx; x += nx * 0.001; }
            if (ny !== 0) { dy = -dy; y += ny * 0.001; }
        }
    }

    function getMirrorPlanes(pad) {
        let cached = planesCache.get(pad);
        if (cached) return cached;
        const xMap = new Map(), yMap = new Map();
        const add = (map, coord, a, b) => {
            const key = Math.round(coord * 100);
            let item = map.get(key);
            if (!item) { item = { at: coord, segs: [] }; map.set(key, item); }
            item.segs.push(a, b);
        };
        for (let i = 0; i < walls.length; i++) {
            const w = walls[i];
            add(xMap, w.x - pad, w.y - pad, w.y2 + pad);
            add(xMap, w.x2 + pad, w.y - pad, w.y2 + pad);
            add(yMap, w.y - pad, w.x - pad, w.x2 + pad);
            add(yMap, w.y2 + pad, w.x - pad, w.x2 + pad);
        }
        const planes = [];
        for (const v of xMap.values()) planes.push({ axis: 0, at: v.at, segs: v.segs });
        for (const v of yMap.values()) planes.push({ axis: 1, at: v.at, segs: v.segs });
        planesCache.set(pad, planes);
        return planes;
    }

    function planeCovers(plane, coord) {
        const s = plane.segs;
        for (let i = 0; i < s.length; i += 2) {
            if (coord >= s[i] - 1.5 && coord <= s[i + 1] + 1.5) return true;
        }
        return false;
    }

    function inspectShot(tx, ty, heading, type, targets, selfPath, hitShrink = 0, tickShift = 0) {
        const pad = pRadius(type);
        const m = muzzlePos(tx, ty, heading, pad);
        if (!m) return { blocked: true, unsafe: false, hit: null, travel: Infinity, banks: 0 };

        const beam = isBeam(type);
        const maxB = beam ? pBounces(type) : min(pBounces(type), 4);
        const maxRange = beam ? C.laserRange : (type === 'scatter' ? 680 : type === 'frag' ? 420 : 880);
        const stepPerTick = beam ? Infinity : pSpeed(type) / C.hz;

        let hit = null, travel = Infinity, banks = 0, unsafe = false;
        const hitR = TANK_R + pad - hitShrink;
        const selfR = TANK_R + pad + (beam ? 2.5 : 8.5);

        traceRay(m.x, m.y, cos(heading), sin(heading), pad, maxRange, maxB,
            (x, y, dx, dy, len, total, bounce) => {
                let firstT = len;
                if (!hit) {
                    for (let i = 0; i < targets.length; i++) {
                        const e = targets[i];
                        const t = rayCircleEntry(x, y, dx, dy, e.x, e.y, hitR);
                        if (t < firstT) {
                            firstT = t;
                            hit = e;
                            banks = bounce;
                            travel = total + t + MUZZLE_DIST;
                        }
                    }
                }
                if (bounce > 0) {
                    if (beam) {
                        if (rayCircleEntry(x, y, dx, dy, tx, ty, TANK_R + pad + 1.5) <= firstT) {
                            unsafe = true; return true;
                        }
                    } else {
                        const selfStop = hit ? len : firstT;
                        const st0 = rayCircleEntry(x, y, dx, dy, tx, ty, selfR);
                        const postLimit = type === 'scatter' ? 380 : 175;
                        if (st0 <= selfStop && total + st0 < (hit ? postLimit : 540)) {
                            unsafe = true; return true;
                        }
                        if (selfPath && (!hit || total < postLimit)) {
                            const t0 = max(1, floor(total / stepPerTick));
                            const t1 = min(selfPath.length - 1 - tickShift, ceil((total + selfStop) / stepPerTick));
                            for (let tk = t0; tk <= t1; tk++) {
                                const sp = selfPath[tk + tickShift];
                                const d0 = max(0, (tk - 1) * stepPerTick - total);
                                const d1 = min(selfStop, tk * stepPerTick - total);
                                if (d1 < d0) continue;
                                if (pointSegDist(sp.x, sp.y, x + dx * d0, y + dy * d0, dx, dy, d1 - d0) < TANK_R + pad + 5.5) {
                                    unsafe = true; return true;
                                }
                            }
                        }
                    }
                }
                if (hit !== null && (beam || (type !== 'scatter' && total + len >= 185) || bounce >= 2)) return true;
                return false;
            });

        return { blocked: false, unsafe, hit, travel, banks };
    }

    function updateMemory(o) {
        self = o.self;
        curTick = o.tick;
        const alive = [];
        for (let i = 0; i < o.enemies.length; i++) {
            const e = o.enemies[i];
            if (!e.alive) continue;
            alive.push(e);
            const prev = enemyMem.get(e.id);
            if (prev && curTick > prev.lastTick) {
                const dt = curTick - prev.lastTick;
                const vx = (e.x - prev.x) / dt, vy = (e.y - prev.y) / dt;
                const omega = wrap(e.angle - prev.angle) / dt;
                const spd = hypot(vx, vy);
                const sim = (spd > 0.35 && prev.speed > 0.35) ? (vx * prev.vx + vy * prev.vy) / (spd * prev.speed) : 0;
                const steady = sim > 0.85 ? min(1, prev.steady + 0.35) : max(0, prev.steady - 0.5);
                enemyMem.set(e.id, {
                    x: e.x, y: e.y, angle: e.angle,
                    vx: prev.vx * 0.25 + vx * 0.75,
                    vy: prev.vy * 0.25 + vy * 0.75,
                    omega, speed: spd, lastTick: curTick, steady
                });
            } else {
                enemyMem.set(e.id, { x: e.x, y: e.y, angle: e.angle, vx: 0, vy: 0, omega: 0, speed: 0, lastTick: curTick, steady: 0 });
            }
        }
        alive.sort((a, b) => dist2(self.x, self.y, a.x, a.y) - dist2(self.x, self.y, b.x, b.y));
        enemies = alive;
        allAlive = [self, ...enemies];
        if (alive.length + 1 < lastAliveCount) {
            lastAliveCount = alive.length + 1;
            lastElimTick = curTick;
        }
    }

    function predictEnemy(e, ticks, damp = P.leadDamp) {
        const mem = enemyMem.get(e.id);
        if (!mem || mem.speed < 0.22 || ticks <= 0) return { x: e.x, y: e.y, id: e.id };
        const t = min(ticks, 22) * damp * (P.leadBase + (1 - P.leadBase) * mem.steady);
        let px = e.x, py = e.y;
        const steps = max(1, ceil(t / 2));
        const svx = mem.vx * (t / steps), svy = mem.vy * (t / steps);
        for (let i = 0; i < steps; i++) {
            let nx = px + svx, ny = py + svy;
            if (!free(nx, py)) nx = px;
            if (!free(nx, ny)) ny = py;
            px = nx; py = ny;
        }
        return { x: px, y: py, id: e.id };
    }

    function burstOrigin(bx, by) {
        const pad = C.shrapnelRadius + 0.001;
        const list = cellWalls[cellOf(bx, by)];
        const touching = [];
        for (let i = 0; i < list.length; i++) {
            const w = list[i];
            if (bx > w.x - pad && bx < w.x2 + pad && by > w.y - pad && by < w.y2 + pad) touching.push(w);
        }
        if (!touching.length) return { x: bx, y: by };
        const xs = [bx], ys = [by];
        for (let i = 0; i < touching.length; i++) {
            const w = touching[i];
            xs.push(w.x - pad, w.x2 + pad);
            ys.push(w.y - pad, w.y2 + pad);
        }
        let best = null, bestD = Infinity;
        for (let ix = 0; ix < xs.length; ix++) {
            const px = xs[ix];
            if (px < pad || px > WIDTH - pad) continue;
            for (let iy = 0; iy < ys.length; iy++) {
                const py = ys[iy];
                if (py < pad || py > HEIGHT - pad) continue;
                const d = hypot(px - bx, py - by);
                if (d >= bestD) continue;
                let bad = false;
                for (let k = 0; k < list.length; k++) {
                    const w = list[k];
                    if (px > w.x - pad && px < w.x2 + pad && py > w.y - pad && py < w.y2 + pad) { bad = true; break; }
                }
                if (!bad) { bestD = d; best = { x: px, y: py }; }
            }
        }
        return best;
    }

    function evaluateFragDetonation(o, selfPose) {
        const bomb = o.bullets.find(b => b.owner === self.id && b.type === 'frag');
        if (!bomb) return null;
        const wait = C.fragArmTicks - bomb.age;
        if (wait > 2) return false;
        const k = max(0, wait);

        let bx = bomb.x, by = bomb.y, bvx = bomb.vx, bvy = bomb.vy;
        const bPad = C.fragRadius, bStep = C.fragSpeed / C.hz;
        for (let t = 0; t < k; t++) {
            rayCast(bx, by, bvx / C.fragSpeed, bvy / C.fragSpeed, bPad, bStep);
            bx += (bvx / C.fragSpeed) * rayT; by += (bvy / C.fragSpeed) * rayT;
            if (rayHit) {
                if (rayNx !== 0) { bvx = -bvx; bx += rayNx * 0.001; }
                if (rayNy !== 0) { bvy = -bvy; by += rayNy * 0.001; }
                const rem = bStep - rayT;
                bx += (bvx / C.fragSpeed) * rem; by += (bvy / C.fragSpeed) * rem;
            }
        }
        const origin = burstOrigin(bx, by);
        if (!origin || dist(origin.x, origin.y, selfPose.x, selfPose.y) < 44) return false;

        const heading = atan2(bvy, bvx);
        const sPad = C.shrapnelRadius, sSpd = C.shrapnelSpeed;
        let bestScore = 0;
        for (let i = 0; i < C.shrapnelCount; i++) {
            const a = heading + i * TAU / C.shrapnelCount;
            let unsafe = false;
            traceRay(origin.x, origin.y, cos(a), sin(a), sPad, 330, 2, (x, y, rdx, rdy, len, total, bounce) => {
                const st = rayCircleEntry(x, y, rdx, rdy, selfPose.x, selfPose.y, TANK_R + sPad + (bounce === 0 ? 14 : 9));
                if (st <= len && total + st < 240) { unsafe = true; return true; }
                for (let j = 0; j < enemies.length; j++) {
                    const e = enemies[j];
                    const ep = predictEnemy(e, min(14, (total + min(len, dist(x, y, e.x, e.y))) / (sSpd / C.hz)), 0.7);
                    const et = rayCircleEntry(x, y, rdx, rdy, ep.x, ep.y, TANK_R + sPad + 2);
                    if (et <= len) {
                        const sc = (bounce === 0 ? 120 : 75) - (total + et) * 0.25;
                        if (sc > bestScore) bestScore = sc;
                        return true;
                    }
                }
                return false;
            });
            if (unsafe) return false;
        }
        if (bestScore > 30) return true;
        for (let j = 0; j < enemies.length; j++) {
            const e = enemies[j];
            const d = dist(origin.x, origin.y, e.x, e.y);
            if (d < 56 && clearLine(origin.x, origin.y, e.x, e.y, sPad)) return true;
            if (d < 98 && clearLine(origin.x, origin.y, e.x, e.y, sPad) && ((origin.x - e.x) * bvx + (origin.y - e.y) * bvy >= -1200)) return true;
        }
        return false;
    }

    function forecastThreats(o, horizon) {
        const field = Array.from({ length: horizon + 1 }, () => []);
        const homingBullets = [];
        const lines = [];
        const cellBulletHeat = new Float32Array(NCELLS);
        let anyNearThreat = false;

        const selfReachAt = t => FWD_STEP * t + TANK_R + 36;

        for (let i = 0; i < o.bullets.length; i++) {
            const b = o.bullets[i];
            const pad = pRadius(b.type);
            const spd = pSpeed(b.type);
            const step = spd / C.hz;
            const end = min(horizon, b.ttl - 1);
            if (end < 1) continue;

            cellBulletHeat[cellOf(b.x, b.y)] += (b.type === 'homing' ? 2.5 : b.type === 'frag' ? 2.2 : 1.0);

            const dSelf = dist(b.x, b.y, self.x, self.y);
            if (dSelf > end * (step + FWD_STEP) + 70) {
                const fx = clamp(b.x + b.vx * 0.25, 10, WIDTH - 10);
                const fy = clamp(b.y + b.vy * 0.25, 10, HEIGHT - 10);
                cellBulletHeat[cellOf(fx, fy)] += 0.6;
                continue;
            }
            anyNearThreat = true;

            if (b.type === 'homing') {
                if (dSelf < 280) homingBullets.push(b);
                let hx = b.x, hy = b.y, ha = atan2(b.vy, b.vx), hb = b.bounces;
                const hTargets = allAlive.filter(t => t.id !== b.owner);
                for (let t = 1; t <= end; t++) {
                    if (hTargets.length && b.age + t - 1 >= 9) {
                        let bt = hTargets[0], bd2 = dist2(hx, hy, bt.x, bt.y);
                        for (let k = 1; k < hTargets.length; k++) {
                            const dd = dist2(hx, hy, hTargets[k].x, hTargets[k].y);
                            if (dd < bd2) { bd2 = dd; bt = hTargets[k]; }
                        }
                        const rate = C.homingTurn / C.hz;
                        ha += clamp(wrap(atan2(bt.y - hy, bt.x - hx) - ha), -rate, rate);
                    }
                    let hdx = cos(ha), hdy = sin(ha);
                    rayCast(hx, hy, hdx, hdy, pad, step);
                    const ox = hx, oy = hy, rt = rayT, rhit = rayHit, rnx = rayNx, rny = rayNy;
                    hx += hdx * rt; hy += hdy * rt;
                    if (dSelf >= 280 && (hb > 0 || b.owner !== self.id)) {
                        const reach = selfReachAt(t) + step;
                        if (abs(ox - self.x) <= reach && abs(oy - self.y) <= reach) {
                            field[t].push({ x: ox, y: oy, dx: hdx, dy: hdy, len: rt, r: TANK_R + pad, w: 1.25 });
                        }
                    }
                    if (rhit) {
                        if (++hb > C.maxBounces) break;
                        if (rnx !== 0) { hdx = -hdx; hx += rnx * 0.001; }
                        if (rny !== 0) { hdy = -hdy; hy += rny * 0.001; }
                        ha = atan2(hdy, hdx);
                        const rem = step - rt;
                        const ox2 = hx, oy2 = hy;
                        hx += hdx * rem; hy += hdy * rem;
                        if (dSelf >= 280) field[t].push({ x: ox2, y: oy2, dx: hdx, dy: hdy, len: rem, r: TANK_R + pad, w: 1.25 });
                    }
                    if (t % 4 === 0) cellBulletHeat[cellOf(hx, hy)] += 0.9;
                }
                continue;
            }

            const remB = pBounces(b.type) - b.bounces;
            const bAng = atan2(b.vy, b.vx);
            traceRay(b.x, b.y, cos(bAng), sin(bAng), pad, step * end, remB,
                (x, y, dx, dy, len, total, bounce) => {
                    const lethal = !(bounce === 0 && b.bounces === 0 && b.owner === self.id && b.type !== 'shrapnel');
                    if (total < 260) {
                        const mx = x + dx * min(len, 60), my = y + dy * min(len, 60);
                        cellBulletHeat[cellOf(mx, my)] += 0.7;
                    }
                    if (!lethal && b.type !== 'frag') return false;
                    const firstT = max(1, floor(total / step) + 1);
                    for (let t = firstT; t <= end; t++) {
                        const start = max(0, (t - 1) * step - total);
                        if (start >= len) break;
                        const stop = min(len, t * step - total);
                        const sx = x + dx * start, sy = y + dy * start;
                        const segLen = stop - start;
                        const reach = selfReachAt(t) + segLen;
                        if (lethal && abs(sx - self.x) <= reach && abs(sy - self.y) <= reach) {
                            field[t].push({ x: sx, y: sy, dx, dy, len: segLen, r: TANK_R + pad, w: 1.0 });
                        }
                        if (b.type === 'frag') {
                            const ex = x + dx * stop, ey = y + dy * stop;
                            if (b.ttl - t <= 1) {
                                const remT = end - t;
                                if (remT >= 1 && dist(ex, ey, self.x, self.y) < remT * (C.shrapnelSpeed / C.hz + FWD_STEP) + 60) {
                                    const fh = atan2(dy, dx), sStep = C.shrapnelSpeed / C.hz, sPad = C.shrapnelRadius;
                                    for (let k = 0; k < C.shrapnelCount; k++) {
                                        const sa = fh + k * TAU / C.shrapnelCount;
                                        traceRay(ex, ey, cos(sa), sin(sa), sPad, sStep * remT, 2,
                                            (rx, ry, rdx, rdy, rlen, rtot) => {
                                                const ft = max(1, floor(rtot / sStep) + 1);
                                                for (let st = ft; st <= remT; st++) {
                                                    const ss = max(0, (st - 1) * sStep - rtot);
                                                    if (ss >= rlen) break;
                                                    const se = min(rlen, st * sStep - rtot);
                                                    const tt = t + st;
                                                    if (tt <= end) {
                                                        field[tt].push({ x: rx + rdx * ss, y: ry + rdy * ss, dx: rdx, dy: rdy, len: se - ss, r: TANK_R + sPad, w: 0.95 });
                                                    }
                                                }
                                                return false;
                                            });
                                    }
                                }
                            } else if (b.owner !== self.id && b.age + t >= C.fragArmTicks && abs(ex - self.x) < 160 && abs(ey - self.y) < 160) {
                                if (clearLine(ex, ey, self.x, self.y, C.shrapnelRadius)) {
                                    field[t].push({ x: ex, y: ey, dx: 0, dy: 0, len: 0, r: 62, w: 0.28 });
                                }
                            }
                        }
                    }
                    return false;
                });
        }

        for (let i = 0; i < enemies.length; i++) {
            const e = enemies[i];
            const mem = enemyMem.get(e.id);
            const eChain = e.chainLeft > 0 || e.skill === 'chain';
            const eLaser = e.skill === 'laser';
            if (eChain || eLaser) {
                anyNearThreat = true;
                const due = e.chainLeft > 0 ? max(1, e.chainAt - curTick + 1) : max(1, e.cooldown);
                if (due <= horizon) {
                    const bounces = eChain ? C.chainBounces : 0;
                    const angles = [e.angle];
                    if (mem && abs(mem.omega) > 0.02) {
                        angles.push(wrap(e.angle + clamp(mem.omega * min(due, 3), -TURN_STEP * 3, TURN_STEP * 3)));
                    }
                    for (let ai = 0; ai < angles.length; ai++) {
                        const a = angles[ai];
                        const m = muzzlePos(e.x, e.y, a, 1);
                        if (!m) continue;
                        const weight = ai === 0 ? P.laserWeight : P.laserWeight * 0.55;
                        traceRay(m.x, m.y, cos(a), sin(a), 1, C.laserRange, bounces,
                            (x, y, dx, dy, len) => {
                                lines.push({ x, y, dx, dy, len, due, r: 34, weight, urgent: due <= 4 });
                                return false;
                            });
                    }
                }
            } else if (e.cooldown <= 5) {
                const d = dist(e.x, e.y, self.x, self.y);
                const maxR = e.skill === 'scatter' ? 360 : 420;
                if (d < maxR) {
                    const aimErr = abs(wrap(atan2(self.y - e.y, self.x - e.x) - e.angle));
                    if (aimErr < 0.42) {
                        anyNearThreat = true;
                        const pad = pRadius(e.skill || 'shell');
                        const m = muzzlePos(e.x, e.y, e.angle, pad);
                        if (m) {
                            const due = max(1, e.cooldown);
                            const wm = (e.skill === 'scatter' ? 2.4 : 1.0) * (1 - aimErr / 0.5) * (1 - d / (maxR + 60));
                            traceRay(m.x, m.y, cos(e.angle), sin(e.angle), pad, min(maxR, d + 90), 1,
                                (x, y, dx, dy, len) => {
                                    lines.push({ x, y, dx, dy, len, due, r: e.skill === 'scatter' ? 38 : 26, weight: P.imminentWeight * wm, urgent: false });
                                    return false;
                                });
                        }
                    }
                }
            }
        }

        return { field, homingBullets, lines, cellBulletHeat, anyNearThreat };
    }

    function homingRolloutRisk(homingBullets, path, H) {
        if (!homingBullets.length) return 0;
        let risk = 0;
        const pad = C.bulletRadius, step = C.homingSpeed / C.hz, rate = C.homingTurn / C.hz, hitR = TANK_R + pad;
        for (let bi = 0; bi < homingBullets.length; bi++) {
            const b = homingBullets[bi];
            const end = min(H, b.ttl - 1);
            let hx = b.x, hy = b.y, ha = atan2(b.vy, b.vx), hb = b.bounces;
            for (let t = 1; t <= end; t++) {
                const sp = path[t];
                if (b.age + t - 1 >= 9) {
                    let tx = sp.x, ty = sp.y;
                    let bd2 = b.owner !== self.id ? dist2(hx, hy, sp.x, sp.y) : Infinity;
                    for (let j = 0; j < enemies.length; j++) {
                        const e = enemies[j];
                        if (e.id === b.owner) continue;
                        const dd = dist2(hx, hy, e.x, e.y);
                        if (dd < bd2) { bd2 = dd; tx = e.x; ty = e.y; }
                    }
                    if (bd2 < Infinity) ha += clamp(wrap(atan2(ty - hy, tx - hx) - ha), -rate, rate);
                }
                let hdx = cos(ha), hdy = sin(ha);
                rayCast(hx, hy, hdx, hdy, pad, step);
                const ox = hx, oy = hy, rt = rayT, rhit = rayHit, rnx = rayNx, rny = rayNy;
                hx += hdx * rt; hy += hdy * rt;
                let g = (hb > 0 || b.owner !== self.id) ? pointSegDist(sp.x, sp.y, ox, oy, hdx, hdy, rt) - hitR : Infinity;
                if (rhit) {
                    if (++hb > C.maxBounces) break;
                    if (rnx !== 0) { hdx = -hdx; hx += rnx * 0.001; }
                    if (rny !== 0) { hdy = -hdy; hy += rny * 0.001; }
                    ha = atan2(hdy, hdx);
                    const rem = step - rt;
                    const ox2 = hx, oy2 = hy;
                    hx += hdx * rem; hy += hdy * rem;
                    const g2 = pointSegDist(sp.x, sp.y, ox2, oy2, hdx, hdy, rem) - hitR;
                    if (g2 < g) g = g2;
                }
                if (g < 22) {
                    let pen = (22 - g) * 1.6;
                    if (g < 0.8) {
                        lastStepDead = true;
                        pen += t <= 3 ? P.hitNear : t <= 7 ? P.hitMid : P.hitFar;
                    }
                    risk += pen / (1 + 0.025 * t * t);
                }
            }
        }
        return risk;
    }

    function stepDanger(threats, px, py, t) {
        let risk = 0;
        const slice = threats.field[t];
        const margin = P.margin;
        for (let i = 0; i < slice.length; i++) {
            const b = slice[i];
            const g = (b.len > 0 ? pointSegDist(px, py, b.x, b.y, b.dx, b.dy, b.len) : hypot(px - b.x, py - b.y)) - b.r;
            if (g >= margin) continue;
            let pen = margin - g;
            if (g < 0.6) {
                if (b.w >= 0.8) lastStepDead = true;
                pen += t <= 3 ? P.hitNear : t <= 7 ? P.hitMid : P.hitFar;
            }
            risk += b.w * pen;
        }
        const lines = threats.lines;
        for (let i = 0; i < lines.length; i++) {
            const ln = lines[i];
            if (t < ln.due) continue;
            const d = pointSegDist(px, py, ln.x, ln.y, ln.dx, ln.dy, ln.len);
            if (d < ln.r) {
                risk += (ln.r - d) * ln.weight;
                if (ln.urgent && d < TANK_R + 3 && t <= ln.due + 2) {
                    lastStepDead = true;
                    risk += P.laserUrgent;
                }
            }
        }
        return risk / (1 + P.decayK * t * t);
    }

    function computeTacticalMap(o, threats) {
        const nE = enemies.length;
        const cellCost = new Float32Array(NCELLS);
        const cellLOS = new Uint8Array(NCELLS);
        const cellBeam = new Float32Array(NCELLS);

        for (let ei = 0; ei < nE; ei++) {
            const e = enemies[ei];
            const eBeam = e.chainLeft > 0 || isBeam(e.skill);
            const eCell = cellOf(e.x, e.y);
            const eBase = eCell * NCELLS;
            const maxSteps = eBeam ? 6 : 4;
            for (let ci = 0; ci < NCELLS; ci++) {
                const steps = cellDist[eBase + ci];
                if (steps <= maxSteps && clearLine(e.x, e.y, cellCX[ci], cellCY[ci], 4)) {
                    cellLOS[ci]++;
                    if (eBeam) cellBeam[ci] += 3.5;
                }
                if (nE >= 2 && steps <= 1) cellCost[ci] += 0.9;
            }
        }

        for (let ci = 0; ci < NCELLS; ci++) {
            let c = 1.0 + threats.cellBulletHeat[ci] * 1.45 + cellBeam[ci];
            if (cellLOS[ci] >= 2) c += 3.2 * (cellLOS[ci] - 1);
            if (cellDeg[ci] === 1) c += (nE >= 2 ? 1.8 : 1.0);
            cellCost[ci] += c;
        }

        const start = cellOf(self.x, self.y);
        const dCost = new Float64Array(NCELLS);
        const prev = new Int16Array(NCELLS);
        const vis = new Uint8Array(NCELLS);
        dCost.fill(Infinity);
        prev.fill(-1);
        dCost[start] = 0;
        for (let iter = 0; iter < NCELLS; iter++) {
            let u = -1, best = Infinity;
            for (let i = 0; i < NCELLS; i++) if (!vis[i] && dCost[i] < best) { best = dCost[i]; u = i; }
            if (u === -1) break;
            vis[u] = 1;
            const nbrs = cellAdj[u];
            for (let i = 0; i < nbrs.length; i++) {
                const v = nbrs[i];
                const nc = best + cellCost[v];
                if (nc < dCost[v]) { dCost[v] = nc; prev[v] = u; }
            }
        }
        return { start, dCost, prev, cellLOS, cellBeam };
    }

    function waypointFromNav(gx, gy, nav) {
        if (clearLine(self.x, self.y, gx, gy, TANK_R + 2.5)) return { x: gx, y: gy };
        let u = cellOf(gx, gy);
        while (u !== nav.start && nav.prev[u] !== -1) {
            const cx = cellCX[u], cy = cellCY[u];
            if (clearLine(self.x, self.y, cx, cy, TANK_R + 2.5)) return { x: cx, y: cy };
            u = nav.prev[u];
        }
        return { x: cellCX[nav.start], y: cellCY[nav.start] };
    }

    function chooseGoal(o, aim, nav, threats) {
        const nE = enemies.length;
        const myCell = nav.start;
        const timeUrgent = o.timeLeft !== null && o.timeLeft < 28;
        const hasBeamKill = aim && isBeam(curWeapon());
        const quietTooLong = (curTick - lastElimTick) > 420;
        ffaPatience = (nE >= 2) && !self.skill && !self.chainLeft && !timeUrgent && !quietTooLong;

        let bestP = null, bestPSc = -Infinity;
        if (!self.skill && !self.chainLeft && o.pickups.length) {
            const valMap = { chain: P.pickupChain, laser: P.pickupLaser, scatter: P.pickupScatter, frag: P.pickupFrag, homing: P.pickupHoming };
            for (let i = 0; i < o.pickups.length; i++) {
                const p = o.pickups[i];
                const pc = cellOf(p.x, p.y);
                const mySteps = cellDist[myCell * NCELLS + pc];
                let minESteps = 99;
                for (let j = 0; j < nE; j++) {
                    const e = enemies[j];
                    if (e.skill || e.chainLeft) continue;
                    const es = cellDist[cellOf(e.x, e.y) * NCELLS + pc];
                    if (es < minESteps) minESteps = es;
                }
                const adv = minESteps - mySteps;
                if (adv <= -2 && mySteps >= 3) continue;
                const val = valMap[p.type] || 1.1;
                const sc = val * 175 + adv * 35 - nav.dCost[pc] * 24 - dist(self.x, self.y, p.x, p.y) * 0.12;
                if (sc > bestPSc) { bestPSc = sc; bestP = p; }
            }
        }
        if (bestP && !hasBeamKill && (!aim || bestPSc > (ffaPatience ? 50 : P.pickupThresh) || dist(self.x, self.y, bestP.x, bestP.y) < 220)) {
            return { x: bestP.x, y: bestP.y, mode: 'pickup', pickupType: bestP.type, target: aim ? aim.enemy : enemies[0] };
        }

        // GHOST APEX PREDATOR: in 3P/4P FFA without a skill orb yet, hold safe high-connectivity central overwatch
        // instead of charging head-first into early 4-way bullet chaos! Still fights/snipes anyone who enters aim!
        if (ffaPatience) {
            const mapCx = WIDTH * 0.5, mapCy = HEIGHT * 0.5;
            let bestSanct = -1, bestSanctSc = -Infinity;
            for (let ci = 0; ci < NCELLS; ci++) {
                let minESteps = 99, sumESteps = 0;
                for (let ei = 0; ei < nE; ei++) {
                    const es = cellDist[cellOf(enemies[ei].x, enemies[ei].y) * NCELLS + ci];
                    if (es < minESteps) minESteps = es;
                    sumESteps += min(es, 5);
                }
                // Balance: stay safe (3 steps) from enemies, zero LOS, low bullet heat, high mobility (deg>=3), near center for orb spawns!
                const safeDistBonus = min(minESteps, 3) * 56 + sumESteps * 7;
                const degBonus = cellDeg[ci] === 1 ? -105 : (cellDeg[ci] >= 3 ? 44 : 16);
                const centerBonus = -dist(cellCX[ci], cellCY[ci], mapCx, mapCy) * 0.095;
                const travelCost = nav.dCost[ci] * 14;
                const sc = safeDistBonus + degBonus + centerBonus - travelCost
                    - nav.cellLOS[ci] * 82 - nav.cellBeam[ci] * 52 - threats.cellBulletHeat[ci] * 48;
                if (sc > bestSanctSc) { bestSanctSc = sc; bestSanct = ci; }
            }
            if (bestSanct !== -1 && (bestSanct !== myCell || dist(self.x, self.y, cellCX[myCell], cellCY[myCell]) > 24)) {
                return { x: cellCX[bestSanct], y: cellCY[bestSanct], mode: 'sanctuary', target: aim ? aim.enemy : enemies[0] };
            }
        }

        if (nE >= 2 && !timeUrgent && !hasBeamKill && nav.cellLOS[myCell] >= 2) {
            let bestC = -1, bestCSc = -Infinity;
            for (let ci = 0; ci < NCELLS; ci++) {
                const steps = cellDist[myCell * NCELLS + ci];
                if (steps === 0 || steps > 3) continue;
                const sc = -nav.cellLOS[ci] * 90 - nav.cellBeam[ci] * 40 - nav.dCost[ci] * 18 + (cellDeg[ci] >= 2 ? 25 : -40);
                if (sc > bestCSc) { bestCSc = sc; bestC = ci; }
            }
            if (bestC !== -1) return { x: cellCX[bestC], y: cellCY[bestC], mode: 'cover', target: aim ? aim.enemy : enemies[0] };
        }

        let target = aim ? aim.enemy : enemies[0];
        if (!aim && nE >= 2) {
            let bestSc = -Infinity;
            for (let i = 0; i < nE; i++) {
                const e = enemies[i];
                const ec = cellOf(e.x, e.y);
                let sc = -nav.dCost[ec] * 18 - dist(self.x, self.y, e.x, e.y) * 0.08;
                if ((e.skill === 'chain' || e.skill === 'laser' || e.chainLeft) && !self.skill) sc -= 65;
                for (let j = 0; j < nE; j++) {
                    if (i === j) continue;
                    if (cellDist[ec * NCELLS + cellOf(enemies[j].x, enemies[j].y)] <= 2) sc += 14;
                }
                if (sc > bestSc) { bestSc = sc; target = e; }
            }
        }

        if (prevSelf && prevSelf.moving && dist(self.x, self.y, prevSelf.x, prevSelf.y) < 1.1) blockedTicks++;
        else blockedTicks = 0;
        if (blockedTicks >= 3) recoverUntil = curTick + 12;
        if (curTick < recoverUntil) return { x: cellCX[myCell], y: cellCY[myCell], mode: 'recover', target };

        return { x: target.x, y: target.y, mode: aim ? 'duel' : 'hunt', target };
    }

    function planShot(type, selfPath) {
        const pad = pRadius(type);
        const beam = isBeam(type);
        const range = beam ? C.laserRange : (type === 'scatter' ? 350 : type === 'frag' ? 340 : 660);
        const planes = getMirrorPlanes(pad);
        const hitShrink = beam ? 1.8 : 0.0;

        const chainPulseIdx = (self.chainLeft > 0 && self.chainAt >= curTick && self.chainAt <= curTick + 2)
            ? (self.chainAt - curTick + 1) : -1;
        const chainMaxReach = chainPulseIdx > 0 ? TURN_STEP * chainPulseIdx + 0.03 : Infinity;

        let best = null, bestScore = Infinity;
        const baseTargets = enemies.map(e => beam ? predictEnemy(e, max(1, chainPulseIdx), 0.8) : { x: e.x, y: e.y, id: e.id });

        for (let ei = 0; ei < enemies.length; ei++) {
            const e = enemies[ei];
            const dDirect = dist(self.x, self.y, e.x, e.y);
            if (dDirect > range && !beam) continue;

            const eLookingAway = abs(wrap(atan2(self.y - e.y, self.x - e.x) - e.angle)) > 0.9 ? P.ffaTargetBonus : 0;
            const ePriority = (e.skill === 'chain' || e.skill === 'laser') ? P.ffaTargetBonus : 0;
            const ffaBonus = eLookingAway + ePriority;

            const consider = (imgX, imgY, banks, targetPos, bonus) => {
                const length = dist(self.x, self.y, imgX, imgY);
                if (length < 18 || length > range) return;
                if (banks > 0 && length < 46) return;
                const ang = atan2(imgY - self.y, imgX - self.x);
                const angErr = abs(wrap(ang - self.angle));
                const unreach = (chainPulseIdx > 0 && angErr > chainMaxReach) ? 350 : 0;
                const score = angErr * 90 + unreach + banks * (beam ? 16 : 30) + length * (beam ? 0.05 : 0.56) - bonus - ffaBonus;
                if (score >= bestScore) return;

                const targets = baseTargets.map((bt, idx) => idx === ei ? targetPos : bt);
                const shot = inspectShot(self.x, self.y, ang, type, targets, selfPath, hitShrink, 0);
                if (shot.blocked || shot.unsafe || !shot.hit || shot.hit.id !== e.id || shot.banks !== banks || shot.travel > length + 8) return;

                bestScore = score;
                best = { angle: ang, imgX, imgY, enemy: e, targetPos, banks, travel: shot.travel, isFragCorner: false };
            };

            if (beam) {
                const tp = baseTargets[ei];
                consider(tp.x, tp.y, 0, tp, 25);
                if (!best) consider(e.x, e.y, 0, { x: e.x, y: e.y, id: e.id }, 15);
            } else {
                const spd = pSpeed(type);
                let pred = { x: e.x, y: e.y, id: e.id };
                for (let k = 0; k < 2; k++) {
                    const ft = max(0, dist(self.x, self.y, pred.x, pred.y) - MUZZLE_DIST) * C.hz / spd;
                    pred = predictEnemy(e, ft + 1, P.leadDamp);
                }
                consider(pred.x, pred.y, 0, pred, 20);
                if (!best || best.enemy !== e) consider(e.x, e.y, 0, { x: e.x, y: e.y, id: e.id }, 10);
            }

            if (type === 'laser') continue;

            if (beam || dDirect * 0.56 + 30 - ffaBonus < bestScore) {
                for (let fi = 0; fi < planes.length; fi++) {
                    const f = planes[fi];
                    const sc = f.axis === 0 ? self.x : self.y;
                    const ec = f.axis === 0 ? e.x : e.y;
                    if ((sc - f.at) * (ec - f.at) <= 0) continue;
                    const dAxis = abs(sc - f.at) + abs(ec - f.at);
                    if (dAxis > range || (!beam && dAxis * 0.56 + 30 - ffaBonus >= bestScore)) continue;

                    const rx = f.axis === 0 ? 2 * f.at - e.x : e.x;
                    const ry = f.axis === 1 ? 2 * f.at - e.y : e.y;
                    const tCross = (f.at - sc) / ((f.axis === 0 ? rx : ry) - sc);
                    if (tCross <= 0 || tCross >= 1) continue;
                    const cOther = f.axis === 0 ? (self.y + (ry - self.y) * tCross) : (self.x + (rx - self.x) * tCross);
                    if (!planeCovers(f, cOther)) continue;

                    if (!beam) {
                        const ed = dist(self.x, self.y, rx, ry);
                        if (ed <= range) {
                            const pred = predictEnemy(e, max(0, ed - MUZZLE_DIST) * C.hz / pSpeed(type) + 1, 0.65);
                            consider(f.axis === 0 ? 2 * f.at - pred.x : pred.x, f.axis === 1 ? 2 * f.at - pred.y : pred.y, 1, pred, 5);
                        }
                    } else {
                        const tp = baseTargets[ei];
                        consider(f.axis === 0 ? 2 * f.at - tp.x : tp.x, f.axis === 1 ? 2 * f.at - tp.y : tp.y, 1, tp, 12);
                    }
                    consider(rx, ry, 1, { x: e.x, y: e.y, id: e.id }, 0);
                }
            }

            if (type === 'homing' || type === 'scatter') continue;
            if (!beam && (ei >= 2 || bestScore < dDirect * 0.56 + 60 - ffaBonus)) continue;
            const max2R = beam ? C.laserRange : 560;
            const tp = beam ? baseTargets[ei] : { x: e.x, y: e.y, id: e.id };
            for (let si = 0; si < planes.length; si++) {
                const sec = planes[si];
                const eSec = sec.axis === 0 ? tp.x : tp.y;
                if (abs(sec.at - eSec) > max2R * 0.7) continue;
                const i1x = sec.axis === 0 ? 2 * sec.at - tp.x : tp.x;
                const i1y = sec.axis === 1 ? 2 * sec.at - tp.y : tp.y;
                for (let fi = 0; fi < planes.length; fi++) {
                    if (fi === si) continue;
                    const fst = planes[fi];
                    const sFst = fst.axis === 0 ? self.x : self.y;
                    const i1Fst = fst.axis === 0 ? i1x : i1y;
                    if ((sFst - fst.at) * (i1Fst - fst.at) <= 0) continue;
                    if (fst.axis === sec.axis && (fst.at - sec.at) * (eSec - sec.at) <= 0) continue;
                    const i2x = fst.axis === 0 ? 2 * fst.at - i1x : i1x;
                    const i2y = fst.axis === 1 ? 2 * fst.at - i1y : i1y;
                    const dx = i2x - self.x, dy = i2y - self.y;
                    const l2 = dx * dx + dy * dy;
                    if (l2 > max2R * max2R || (!beam && sqrt(l2) * 0.56 + 60 - ffaBonus >= bestScore)) continue;
                    const t1 = (fst.at - sFst) / ((fst.axis === 0 ? i2x : i2y) - sFst);
                    if (t1 <= 0 || t1 >= 1) continue;
                    const c1 = fst.axis === 0 ? (self.y + dy * t1) : (self.x + dx * t1);
                    if (!planeCovers(fst, c1)) continue;
                    consider(i2x, i2y, 2, tp, 0);
                }
            }
        }

        if (!best && type === 'frag') {
            for (let ei = 0; ei < enemies.length; ei++) {
                const e = enemies[ei];
                if (dist(self.x, self.y, e.x, e.y) > 290) continue;
                const nbrs = cellAdj[cellOf(e.x, e.y)];
                for (let ni = 0; ni < nbrs.length; ni++) {
                    const nc = nbrs[ni];
                    const gx = cellCX[nc], gy = cellCY[nc];
                    const dg = dist(self.x, self.y, gx, gy);
                    if (dg < 80 || dg > 260) continue;
                    if (clearLine(self.x, self.y, gx, gy, C.fragRadius) && clearLine(gx, gy, e.x, e.y, C.shrapnelRadius)) {
                        const ang = atan2(gy - self.y, gx - self.x);
                        const shot = inspectShot(self.x, self.y, ang, 'frag', [], selfPath, 0, 0);
                        if (!shot.blocked && !shot.unsafe) {
                            best = { angle: ang, imgX: gx, imgY: gy, enemy: e, targetPos: { x: gx, y: gy, id: e.id }, banks: 0, travel: dg, isFragCorner: true };
                            break;
                        }
                    }
                }
                if (best) break;
            }
        }
        return best;
    }

    function decideFire(o, poses, aim, navPoint, selfPath) {
        const fragDet = evaluateFragDetonation(o, poses[1]);
        if (fragDet !== null) return fragDet ? 260 : 0;
        if (self.chainLeft > 0 || self.cooldown > P.maxFireCd) return 0;

        const fireIdx = self.cooldown <= 1 ? 1 : self.cooldown;
        const tickShift = fireIdx - 1;
        const pose = poses[fireIdx];
        const type = curWeapon();
        const beam = isBeam(type);
        const targets = aim
            ? enemies.map(e => e.id === aim.enemy.id ? aim.targetPos : (beam ? predictEnemy(e, fireIdx, 0.8) : { x: e.x, y: e.y, id: e.id }))
            : enemies.map(e => beam ? predictEnemy(e, fireIdx, 0.8) : { x: e.x, y: e.y, id: e.id });

        const hitShrink = beam ? 1.8 : 0.0;
        const shot = inspectShot(pose.x, pose.y, pose.angle, type, targets, selfPath, hitShrink, tickShift);
        if (shot.blocked || shot.unsafe) return 0;

        if (type === 'scatter') {
            let hits = (shot.hit && shot.travel < 340) ? 1 : 0;
            let bestT = shot.hit ? shot.travel : Infinity;
            for (let k = -2; k <= 2; k++) {
                if (k === 0) continue;
                const s = inspectShot(pose.x, pose.y, pose.angle + k * C.scatterSpread, 'scatter', targets, selfPath, 0.5, tickShift);
                if (s.unsafe) return 0;
                if (!s.blocked && s.hit && s.travel < 320) {
                    hits++;
                    if (s.travel < bestT) bestT = s.travel;
                }
            }
            if (hits >= 2 || (hits >= 1 && bestT < 255)) return P.fireScatter + hits * 35;
            return 0;
        }

        if (type === 'frag') {
            if (shot.hit && shot.travel < 320 && shot.banks <= 2) return P.fireFrag;
            if (aim && aim.isFragCorner && abs(wrap(aim.angle - pose.angle)) < 0.08) return P.fireFrag * 0.85;
            return 0;
        }

        if (beam) {
            if (shot.hit && shot.banks <= (type === 'chain' ? C.chainBounces : 0)) return P.fireBeam;
            return 0;
        }

        if (type === 'homing') {
            if (shot.hit && shot.banks <= 2 && shot.travel < 540) return P.fireHoming;
            const ne = enemies[0];
            if (ne && dist(pose.x, pose.y, ne.x, ne.y) < 380) {
                rayCast(pose.x, pose.y, cos(pose.angle), sin(pose.angle), C.bulletRadius, 145);
                const navErr = abs(wrap(atan2(navPoint.y - pose.y, navPoint.x - pose.x) - pose.angle));
                const eErr = abs(wrap(atan2(ne.y - pose.y, ne.x - pose.x) - pose.angle));
                if (rayT > 95 && navErr < 0.28 && eErr < 1.35) return P.fireHoming * 0.75;
            }
            return 0;
        }

        if (shot.hit && shot.banks <= 2 && shot.travel < 680) {
            return P.fireShell + max(0, (420 - shot.travel) * 0.08) - shot.banks * 8;
        }
        return 0;
    }

    const MAX_H = 28;
    const pathBuf = Array.from({ length: MAX_H }, () => ({ x: 0, y: 0, angle: 0 }));
    const bestPathBuf = Array.from({ length: MAX_H }, () => ({ x: 0, y: 0, angle: 0 }));

    function chooseManeuver(o, aim, goal, navPoint, nav, threats) {
        const H1 = P.h1, H = H1 + P.h2;
        const target = goal.target || enemies[0];
        const dTarget = dist(self.x, self.y, target.x, target.y);
        const type = curWeapon();
        const beam = isBeam(type);
        const nE = enemies.length;
        const caution = nE >= 3 ? P.caution3 : nE === 2 ? P.caution2 : P.caution1;

        const wantHighPickup = goal.mode === 'pickup' && (goal.pickupType === 'chain' || goal.pickupType === 'laser') && dTarget > 145;
        const isDuel = aim !== null && !wantHighPickup && (beam || (goal.mode !== 'pickup' && (goal.mode !== 'sanctuary' || dTarget < 275 || aim.banks > 0)) || dTarget < 235);
        const navErr = wrap(atan2(navPoint.y - self.y, navPoint.x - self.x) - self.angle);
        const desiredErr = isDuel ? wrap(aim.angle - self.angle) : navErr;

        const baseTurns = [];
        const addTurn = (arr, v) => {
            const c = clamp(v, -1, 1);
            for (let i = 0; i < arr.length; i++) if (abs(arr[i] - c) < 0.03) return;
            arr.push(c);
        };
        addTurn(baseTurns, desiredErr / (TURN_STEP * 3));
        addTurn(baseTurns, 0);
        addTurn(baseTurns, 1);
        addTurn(baseTurns, -1);
        if (isDuel) addTurn(baseTurns, navErr / (TURN_STEP * 3));

        const fireIdx = self.chainLeft > 0
            ? ((self.chainAt >= curTick && self.chainAt <= curTick + 2) ? (self.chainAt - curTick + 1) : -1)
            : (self.cooldown <= P.maxFireCd ? (self.cooldown <= 1 ? 1 : self.cooldown) : -1);

        if (isDuel && fireIdx > 0 && abs(desiredErr) <= TURN_STEP * fireIdx + 0.04) {
            addTurn(baseTurns, desiredErr / (TURN_STEP * fireIdx));
        }

        const chainPulseIdx = (self.chainLeft > 0 && self.chainAt >= curTick && self.chainAt <= curTick + 2)
            ? (self.chainAt - curTick + 1) : -1;
        const chainTargets = chainPulseIdx > 0 ? enemies.map(e => predictEnemy(e, chainPulseIdx, 0.8)) : null;

        const targetAimErr = abs(wrap(atan2(self.y - target.y, self.x - target.x) - target.angle));
        const enemyAiming = targetAimErr < 0.36 && dTarget < 460 && clearLine(target.x, target.y, self.x, self.y, 4);

        // CRITICAL: includes [0, 0] (stop in safe pocket!) + all 6 drive/turn escapes!
        const stage2 = threats.anyNearThreat
            ? [[1, 0], [-1, 0], [1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]]
            : [[1, 0]];

        pathBuf[0].x = self.x; pathBuf[0].y = self.y; pathBuf[0].angle = self.angle;
        bestPathBuf[0].x = self.x; bestPathBuf[0].y = self.y; bestPathBuf[0].angle = self.angle;

        let bestScore = -Infinity;
        let bestMove = { throttle: 0, turn: 0, fire: false };
        const throttles = [1, -1, 0];
        const tmpPose = { x: 0, y: 0, angle: 0 };

        for (let vi = 0; vi < 3; vi++) {
            const throttle = throttles[vi];
            const turns = baseTurns.slice();
            if (P.movingSnap && isDuel && fireIdx > 0 && aim) {
                const estT = clamp(desiredErr / (TURN_STEP * fireIdx), -1, 1);
                tmpPose.x = self.x; tmpPose.y = self.y; tmpPose.angle = self.angle;
                for (let k = 0; k < fireIdx; k++) {
                    driveStep(tmpPose.x, tmpPose.y, tmpPose.angle, throttle, estT, tmpPose);
                }
                const exactErr = wrap(atan2(aim.imgY - tmpPose.y, aim.imgX - tmpPose.x) - self.angle);
                if (abs(exactErr) <= TURN_STEP * fireIdx + 0.04) {
                    addTurn(turns, exactErr / (TURN_STEP * fireIdx));
                }
            }

            for (let ti = 0; ti < turns.length; ti++) {
                const turn = turns[ti];
                let risk1 = 0, dead1 = false;
                for (let t = 1; t <= H1; t++) {
                    const prevP = pathBuf[t - 1];
                    driveStep(prevP.x, prevP.y, prevP.angle, throttle, turn, pathBuf[t]);
                    lastStepDead = false;
                    risk1 += stepDanger(threats, pathBuf[t].x, pathBuf[t].y, t);
                    if (lastStepDead) dead1 = true;
                }

                let bestRisk2 = Infinity, secondRisk2 = Infinity, safeCount = 0;
                for (let t = 1; t <= H1; t++) {
                    bestPathBuf[t].x = pathBuf[t].x; bestPathBuf[t].y = pathBuf[t].y; bestPathBuf[t].angle = pathBuf[t].angle;
                }

                // Always run pi=0 as clean nominal continuation of (throttle, turn) saving t=12 for duel range/strafe!
                const nomMid = tmpPose;
                const nS2 = dead1 ? 1 : stage2.length + 1;
                for (let pi = 0; pi < nS2; pi++) {
                    const s2v = pi === 0 ? throttle : stage2[pi - 1][0];
                    const s2r = pi === 0 ? turn : stage2[pi - 1][1];
                    let r2 = 0, dead2 = false;
                    for (let t = H1 + 1; t <= H; t++) {
                        const prevP = pathBuf[t - 1];
                        driveStep(prevP.x, prevP.y, prevP.angle, s2v, t <= (pi === 0 ? 6 : 9) ? s2r : 0, pathBuf[t]);
                        lastStepDead = false;
                        r2 += stepDanger(threats, pathBuf[t].x, pathBuf[t].y, t);
                        if (lastStepDead) dead2 = true;
                        if (pi > 0 && r2 > bestRisk2 + 2500) break;
                    }
                    if (pi === 0) {
                        const mIdx = min(12, H);
                        nomMid.x = pathBuf[mIdx].x; nomMid.y = pathBuf[mIdx].y; nomMid.angle = pathBuf[mIdx].angle;
                    }
                    if (threats.homingBullets.length && r2 < bestRisk2 + 2500) {
                        lastStepDead = false;
                        r2 += homingRolloutRisk(threats.homingBullets, pathBuf, H);
                        if (lastStepDead) dead2 = true;
                    }
                    if (!dead1 && !dead2 && r2 < 120) safeCount++;
                    if (r2 < bestRisk2) {
                        secondRisk2 = bestRisk2;
                        bestRisk2 = r2;
                        for (let t = H1 + 1; t <= H; t++) {
                            bestPathBuf[t].x = pathBuf[t].x; bestPathBuf[t].y = pathBuf[t].y; bestPathBuf[t].angle = pathBuf[t].angle;
                        }
                    } else if (r2 < secondRisk2) {
                        secondRisk2 = r2;
                    }
                }

                let risk2 = bestRisk2;
                if (P.backupWeight > 0 && nS2 >= 2 && secondRisk2 < Infinity) {
                    const capped2 = min(secondRisk2, bestRisk2 + 400);
                    risk2 = bestRisk2 * (1 - P.backupWeight) + capped2 * P.backupWeight;
                }

                const p3 = pathBuf[H1];
                let score = -(risk1 + risk2) * caution;
                if (threats.anyNearThreat) score += safeCount * P.safeBranchBonus * caution;

                if (P.wallPinPen > 0 && threats.anyNearThreat) {
                    const clr = wallClearance(p3.x, p3.y);
                    if (clr < 8) score -= ((8 - clr) / 8) * P.wallPinPen * caution;
                }

                const postErr = abs(wrap(desiredErr - turn * TURN_STEP * 3));
                score -= (isDuel ? P.angleDuel : P.angleNav) * postErr;

                // Use nomMid (t=12) for duel range/strafe leverage, and p3 (t=3) for waypoint nav so we NEVER overshoot corners!
                if (isDuel) {
                    const newD = dist(nomMid.x, nomMid.y, target.x, target.y);
                    const prefD = beam ? P.prefBeam
                        : (ffaPatience ? (enemyAiming ? 245 : 205)
                        : (enemyAiming ? P.prefIncoming : (type === 'scatter' ? P.prefScatter : P.prefClose)));
                    score += (ffaPatience ? 0.65 : P.rangeWeight) * (abs(dTarget - prefD) - abs(newD - prefD));
                    if (goal.mode === 'sanctuary') {
                        const sGain = dist(self.x, self.y, navPoint.x, navPoint.y) - dist(p3.x, p3.y, navPoint.x, navPoint.y);
                        score += sGain * 1.1;
                    }
                    if (enemyAiming) {
                        const perp = abs((nomMid.x - target.x) * sin(target.angle) - (nomMid.y - target.y) * cos(target.angle));
                        score += min(42, perp) * P.strafeGain;
                    }
                    const c3 = cellOf(p3.x, p3.y);
                    if (nE >= 2 && nav.cellLOS[c3] >= 2) score -= P.crossfirePen;
                } else {
                    const gain = dist(self.x, self.y, navPoint.x, navPoint.y) - dist(p3.x, p3.y, navPoint.x, navPoint.y);
                    score += gain * P.progressNav;
                    if (abs(navErr) > 1.15 && throttle > 0) score -= 14;
                    if (abs(navErr) > 2.35 && throttle < 0) score += 8;
                }

                const endCell = cellOf(p3.x, p3.y);
                if (cellDeg[endCell] === 1 && goal.mode !== 'pickup' && dTarget < 320) score -= P.deadEndPen;

                for (let ei = 0; ei < nE; ei++) {
                    if (dist(p3.x, p3.y, enemies[ei].x, enemies[ei].y) < TANK_R * 2 + 4) score -= 90;
                }

                if (chainPulseIdx > 0) {
                    const cp = pathBuf[chainPulseIdx];
                    const pulse = inspectShot(cp.x, cp.y, cp.angle, 'chain', chainTargets, null, 2.0, 0);
                    if (pulse.unsafe) score -= P.chainSelfPen;
                    else if (pulse.hit) score += P.chainHitBonus;
                }

                const fireBonus = decideFire(o, pathBuf, aim, navPoint, bestPathBuf);
                const doFire = fireBonus > 0;
                if (doFire) score += fireBonus;
                if (throttle !== 0 && enemyAiming) score += 3;

                if (score > bestScore) {
                    bestScore = score;
                    bestMove = { throttle, turn, fire: doFire };
                }
            }
        }
        return bestMove;
    }

    return {
        step(o) {
            if (!init) initArena(o);
            updateMemory(o);
            if (!enemies.length) return { throttle: 0, turn: 0, fire: false };

            const threats = forecastThreats(o, P.h1 + P.h2);
            const nav = computeTacticalMap(o, threats);

            const nom1 = { x: 0, y: 0, angle: 0 };
            driveStep(self.x, self.y, self.angle, 0, 0, nom1);
            const aim = planShot(curWeapon(), [{ x: self.x, y: self.y }, nom1]);
            const goal = chooseGoal(o, aim, nav, threats);
            const navPoint = waypointFromNav(goal.x, goal.y, nav);
            const move = chooseManeuver(o, aim, goal, navPoint, nav, threats);

            prevSelf = { x: self.x, y: self.y, moving: abs(move.throttle) > 0.4 };
            return move;
        }
    };
}
