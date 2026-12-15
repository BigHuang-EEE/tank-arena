'use strict';

function createInterpolator(engine) {
  let tanks = [], bullets = new Map();
  function blend(before, after, alpha) {
    return {
      ...after,
      x: before.x + (after.x - before.x) * alpha,
      y: before.y + (after.y - before.y) * alpha
    };
  }
  return {
    capture(state) {
      tanks = state.tanks.map(({ x, y, angle }) => ({ x, y, angle }));
      // The engine keeps surviving bullet objects even when array indices change.
      bullets.clear();
      for (const b of state.bullets) bullets.set(b, { x: b.x, y: b.y, bounces: b.bounces });
    },
    previousTanks() { return tanks; },
    clear() { tanks = []; bullets.clear(); },
    sample(state, alpha) {
      if (!tanks.length || alpha >= 1) return state;
      return {
        ...state,
        tanks: state.tanks.map(t => {
          const prev = tanks[t.id];
          if (!t.alive || !prev) return t;
          const pose = blend(prev, t, alpha);
          pose.angle = prev.angle + engine.angle(t.angle - prev.angle) * alpha;
          return pose;
        }),
        bullets: state.bullets.map(b => {
          const prev = bullets.get(b);
          return prev && b.bounces === prev.bounces ? blend(prev, b, alpha) : b;
        })
      };
    }
  };
}

function createEffects(ctx, engine, colors, skillColors) {
  const motion = globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)');
  const tau = 2 * Math.PI, { C, clamp } = engine;
  const tracks = [], recoil = [];
  let active = [], time = 0, cursor = 0, shakeUntil = 0;
  const wave = period => motion?.matches ? 0 : Math.sin(time * tau / period);

  function circle(x, y, r, fill, stroke, width = 1) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, tau);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }
  function line(points) {
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.stroke();
  }
  function normal(state, e) {
    let nearest = Infinity, heading = 0;
    for (const w of state.walls) {
      const dx = e.x - clamp(e.x, w.x, w.x + w.w), dy = e.y - clamp(e.y, w.y, w.y + w.h);
      if (dx * dx + dy * dy < nearest) {
        nearest = dx * dx + dy * dy;
        heading = Math.atan2(dy, dx);
      }
    }
    return heading;
  }
  function particles(state, e, reduced) {
    const rand = engine.rng(state.seed ^ Math.imul(state.tick, 2654435761) ^ (e.target ?? e.owner ?? 0) ^ active.length);
    const wreck = e.type === 'eliminated', large = wreck || e.type === 'frag';
    const count = large ? (reduced ? 6 : wreck ? 36 : 22) : 6;
    const palette = wreck ? [colors[e.target], '#202428', '#f48432', '#ffbd50']
      : e.type === 'frag' ? ['#c9421a', '#f26a22', '#ffb94b'] : ['#ed9027', '#ffbc48', '#b96018'];
    const heading = e.type === 'bounce' ? normal(state, e) : e.angle;
    const bits = Array.from({ length: count }, (_, i) => {
      const angle = large ? (i + rand()) * tau / count : heading + (rand() - .5) * 2.25;
      const distance = large ? 23 + rand() * 46 : 6 + rand() * 12;
      return {
        dx: Math.cos(angle) * distance, dy: Math.sin(angle) * distance,
        spin: rand() * 10 - 5, angle, size: large ? 1.4 + rand() * 2.3 : .65 + rand() * .45,
        life: .52 + rand() * .48, shard: !large || i < 10, color: palette[i % palette.length]
      };
    });
    return { ...e, bits, large, age: 0, life: large ? (reduced ? 230 : wreck ? 700 : 430) : 135 };
  }
  function capture(state, previous = []) {
    const reduced = motion?.matches;
    if (!reduced && state.tick % 2 === 0) {
      for (const t of state.tanks) {
        const p = previous[t.id];
        if (!p || !t.alive || (p.x === t.x && p.y === t.y)) continue;
        tracks[cursor] = { ...p, born: time };
        cursor = (cursor + 1) % 192;
      }
    }
    for (const e of state.events) {
      if (e.type === 'laser') {
        active.push({ ...e, age: 0, life: reduced ? 110 : 230 });
      } else if (e.type === 'eliminated' || e.type === 'frag') {
        active.push(particles(state, e, reduced));
        if (!reduced && e.type === 'eliminated') shakeUntil = time + 145;
      } else if (!reduced && (e.type === 'fire' || e.type === 'bounce')) {
        if (e.type === 'fire') recoil[e.owner] = time + 125;
        if (active.length < 96) active.push(particles(state, e, false));
      }
    }
  }

  function beam(segments, chain, dashed, fade = 1) {
    if (!segments.length) return;
    ctx.save();
    ctx.strokeStyle = ctx.fillStyle = chain ? skillColors.chain : skillColors.laser;
    ctx.globalAlpha = dashed ? .85 : fade;
    if (dashed) {
      ctx.setLineDash([7, 5]);
      ctx.lineWidth = 2;
    } else {
      ctx.shadowBlur = 7;
      ctx.shadowColor = ctx.strokeStyle;
      ctx.lineWidth = 1 + 4 * fade;
    }
    ctx.beginPath();
    ctx.moveTo(segments[0].x1, segments[0].y1);
    for (const seg of segments) ctx.lineTo(seg.x2, seg.y2);
    ctx.stroke();
    if (dashed) {
      for (const seg of segments) circle(seg.x2, seg.y2, 2.6, ctx.strokeStyle);
    }
    ctx.restore();
  }

  function burst(e, p) {
    const reduced = motion?.matches;
    ctx.save();
    ctx.translate(e.x, e.y);
    if (p < .48 && !reduced) {
      const q = p / .48;
      ctx.globalAlpha = 1 - q;
      if (e.large) {
        circle(0, 0, 8 + 40 * (1 - (1 - q) ** 2), null, '#eb7231', 4 - 3 * q);
        circle(0, 0, 18 * (1 - q), '#ffc449');
      } else if (e.type === 'fire') {
        circle(0, 0, 7 * (1 - q), '#ffa637');
        circle(0, 0, 4 * (1 - q), '#fff7d1');
      }
    }
    for (const bit of e.bits) {
      const u = p / bit.life;
      if (u >= 1) continue;
      const travel = (reduced ? .25 : 1) * (1 - (1 - u) ** 3);
      const size = bit.size * (1 - u * .7);
      ctx.save();
      ctx.translate(bit.dx * travel, bit.dy * travel + (reduced || !e.large ? 0 : 10 * u * u));
      ctx.globalAlpha = 1 - u * u;
      if (bit.shard) {
        ctx.fillStyle = bit.color;
        ctx.rotate(bit.angle + (e.large ? bit.spin * u : 0));
        ctx.fillRect(-size * 1.8, -size, size * 3.6, size * 2);
      } else circle(0, 0, size, bit.color);
      ctx.restore();
    }
    ctx.restore();
  }

  function ground(state) {
    ctx.save();
    if (!motion?.matches) {
      ctx.fillStyle = '#181818';
      for (const mark of tracks) {
        const age = time - mark.born;
        if (age > 2500) continue;
        ctx.save();
        ctx.translate(mark.x, mark.y);
        ctx.rotate(mark.angle);
        ctx.globalAlpha = .105 * (1 - age / 2500);
        ctx.fillRect(-2, -12, 4, 3);
        ctx.fillRect(-2, 9, 4, 3);
        ctx.restore();
      }
    }
    for (const t of state.tanks) {
      if (t.alive) continue;
      for (let i = 0; i < 10; i++) {
        const r = 3 + i * 1.8;
        circle(t.x + r * Math.cos(i * 2.4), t.y + r * Math.sin(i * 2.4), 16 - i, '#1917150c');
      }
    }
    ctx.restore();
  }

  function icon(type, color) {
    ctx.strokeStyle = color;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.lineWidth = 2;
    if (type === 'laser') {
      line([-6, 6, 6, -6]);
      line([1, -6, 6, -6, 6, -1]);
    } else if (type === 'chain') {
      for (const y of [-4, 0, 4]) line([-6, y + 1, 0, y - 2, 6, y + 1]);
    } else if (type === 'homing') {
      circle(0, 0, 5, null, color, 1.8);
      line([0, -7, 0, -4]);
      line([0, 7, 0, 4]);
      line([-7, 0, -4, 0]);
      line([7, 0, 4, 0]);
      circle(0, 0, 1.7, color);
    } else if (type === 'scatter') {
      for (const x of [-6, 0, 6]) {
        line([x * .25, 5, x * .67, 0]);
        circle(x, x ? -4 : -6, 1.7, color);
      }
    } else {
      circle(0, 0, 3, color);
      for (let i = 0; i < 8; i++) {
        const x = Math.cos(i * tau / 8), y = Math.sin(i * tau / 8);
        line([x * 5.5, y * 5.5, x * 7.5, y * 7.5]);
      }
    }
  }
  function pickup(p) {
    const color = skillColors[p.type];
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.globalAlpha = .14 + .04 * wave(1650);
    circle(0, 0, 17 + 1.4 * wave(1650), color);
    ctx.globalAlpha = 1;
    circle(0, 0, C.pickupRadius, '#fff', color, 2.3);
    icon(p.type, color);
    ctx.restore();
  }
  function bullet(b) {
    const color = skillColors[b.type] || (b.type === 'shrapnel' ? skillColors.frag : '#171717');
    const radius = C[b.type + 'Radius'] || C.bulletRadius;
    ctx.save();
    ctx.translate(b.x, b.y);
    if (b.ttl < 36 && !motion?.matches) ctx.globalAlpha = .78 + .22 * wave(300);
    if (b.type === 'homing') {
      ctx.rotate(Math.atan2(b.vy, b.vx));
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ed9a2880';
      line([-18, 0, 0, 0]);
      ctx.strokeStyle = '#ed9a28';
      ctx.lineWidth = 1.6;
      line([-10, 0, 0, 0]);
      for (const y of [-1, 1]) line([2, y * 7, 6, y * 7, 6, y * 3]);
    } else if (b.type === 'scatter' || b.type === 'shrapnel') {
      ctx.rotate(Math.atan2(b.vy, b.vx));
      ctx.lineWidth = 2;
      ctx.strokeStyle = b.type === 'scatter' ? '#257dc055' : '#e3592766';
      line([-10, 0, 0, 0]);
    } else if (b.type === 'frag') {
      const armed = b.age >= C.fragArmTicks;
      circle(0, 0, 9.5 + 1.6 * wave(armed ? 260 : 550), null, armed ? '#e35927cc' : '#ec59296e', armed ? 2 : 1.4);
    }
    circle(0, 0, radius, color, b.type === 'frag' ? '#292220' : null, 1.5);
    if (b.type === 'frag' || b.type === 'homing') circle(-1, -1, 1.65, '#fff5dd');
    else if (b.type === 'shell') circle(-1.1, -1.1, 1.1, '#ffffff80');
    ctx.restore();
  }
  function tank(t) {
    const color = colors[t.id], ink = '#181818';
    const skill = t.chainLeft ? 'chain' : t.skill;
    const kick = motion?.matches ? 0 : 4 * Math.max(0, (recoil[t.id] || 0) - time) / 125;
    ctx.save();
    ctx.translate(t.x, t.y);
    circle(1, 3, 16, '#15151216');
    ctx.rotate(t.angle);
    ctx.lineWidth = 2;
    ctx.strokeStyle = ink;
    ctx.fillStyle = color;
    ctx.fillRect(-14, -11, 28, 22);
    ctx.strokeRect(-14, -11, 28, 22);
    ctx.fillStyle = '#ffffff61';
    ctx.fillRect(-12, -8, 24, 2);
    ctx.fillStyle = '#00000030';
    ctx.fillRect(-12, 6, 24, 2);
    for (const y of [-13, 9]) {
      ctx.fillStyle = ink;
      ctx.fillRect(-15, y, 30, 4);
      ctx.fillStyle = '#ffffff38';
      for (let x = -13; x < 15; x += 5) ctx.fillRect(x, y, 2, 3);
    }
    ctx.fillStyle = skill ? skillColors[skill] : color;
    if (skill === 'scatter') {
      ctx.beginPath();
      ctx.moveTo(0, -3.5);
      ctx.lineTo(15 - kick, -3.5);
      ctx.lineTo(22 - kick, -6);
      ctx.lineTo(22 - kick, 6);
      ctx.lineTo(15 - kick, 3.5);
      ctx.lineTo(0, 3.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (skill === 'frag') {
      ctx.fillRect(0, -4.8, 20 - kick, 9.6);
      ctx.strokeRect(0, -4.8, 20 - kick, 9.6);
      ctx.fillStyle = '#241f1d';
      ctx.fillRect(14 - kick, -3.8, 2.5, 7.6);
    } else {
      ctx.fillRect(0, -3.5, 22 - kick, 7);
      ctx.strokeRect(0, -3.5, 22 - kick, 7);
      if (skill === 'homing') {
        ctx.fillStyle = ink;
        ctx.fillRect(12 - kick, -5.5, 5, 2);
        ctx.fillRect(12 - kick, 3.5, 5, 2);
      } else if (skill) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(14 - kick, -1.5, 6, 3);
      }
    }
    circle(0, 0, skill ? 9 : 7, '#fff', ink, 2);
    if (skill) {
      ctx.rotate(-t.angle);
      icon(skill, skillColors[skill]);
    } else {
      circle(0, 0, 3.5, color);
      circle(-1, -1, 1.25, '#ffffffa8');
    }
    ctx.restore();
  }
  return {
    capture, ground, pickup, bullet, tank,
    clear() {
      active = [];
      recoil.length = tracks.length = 0;
      time = cursor = shakeUntil = 0;
    },
    shake() {
      if (motion?.matches || time >= shakeUntil) return;
      const offset = 2 * (shakeUntil - time) / 145;
      ctx.translate(offset * Math.cos(time * .13), offset * Math.sin(time * .18));
    },
    guides(state) {
      if (state.done) return;
      for (const t of state.tanks) {
        beam(engine.previewLaser(state, t), t.skill === 'chain' || t.chainLeft > 0, true);
      }
    },
    advance(ms) {
      time += ms;
      const fading = active.length || tracks.some(t => time - t.born < 2500 + ms);
      for (const e of active) e.age += ms;
      if (active.length) active = active.filter(e => e.age < e.life);
      return !!fading;
    },
    draw() {
      for (const e of active) {
        const p = e.age / e.life;
        if (e.type === 'laser') beam(e.segments, e.chain, false, 1 - p);
        else burst(e, p);
      }
    }
  };
}

if (typeof module === 'object') module.exports = { createInterpolator, createEffects };
