'use strict';

function createEffects(ctx, engine, colors, skillColors) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let active = [];

  function capture(state) {
    for (const e of state.events) {
      if (e.type === 'laser') {
        active.push({ ...e, age: 0, life: 230 });
      } else if (e.type === 'eliminated') {
        const rand = engine.rng(state.seed ^ Math.imul(state.tick, 2654435761) ^ e.target);
        const bits = Array.from({ length: reduced ? 6 : 26 }, (_, i) => {
          const angle = (i + rand()) * 2.4, distance = 22 + rand() * 40;
          return {
            dx: Math.cos(angle) * distance, dy: Math.sin(angle) * distance,
            spin: rand() * 10 - 5, angle, size: 1.4 + rand() * 2.2,
            life: 0.52 + rand() * 0.48, shard: i < 7,
            color: [colors[e.target], '#202428', '#f48432', '#ffbd50'][i % 4]
          };
        });
        active.push({ ...e, bits, age: 0, life: reduced ? 230 : 700 });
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
      for (const seg of segments) {
        ctx.beginPath();
        ctx.arc(seg.x2, seg.y2, 2.6, 0, 2 * Math.PI);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function burst(e, p) {
    ctx.save();
    ctx.translate(e.x, e.y);
    if (p < .48 && !reduced) {
      const q = p / .48;
      ctx.globalAlpha = 1 - q;
      ctx.strokeStyle = '#ef8738';
      ctx.lineWidth = 4 - 3 * q;
      ctx.beginPath();
      ctx.arc(0, 0, 8 + 38 * (1 - (1 - q) ** 2), 0, 2 * Math.PI);
      ctx.stroke();
      ctx.fillStyle = '#ffc449';
      ctx.beginPath();
      ctx.arc(0, 0, 17 * (1 - q), 0, 2 * Math.PI);
      ctx.fill();
    }
    for (const bit of e.bits) {
      const u = p / bit.life;
      if (u >= 1) continue;
      const travel = (reduced ? .25 : 1) * (1 - (1 - u) ** 3);
      const size = bit.size * (1 - u * .7);
      ctx.save();
      ctx.translate(bit.dx * travel, bit.dy * travel + (reduced ? 0 : 10 * u * u));
      ctx.globalAlpha = 1 - u * u;
      ctx.fillStyle = bit.color;
      if (bit.shard) {
        ctx.rotate(bit.angle + bit.spin * u);
        ctx.fillRect(-size * 1.7, -size, size * 3.4, size * 2);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, size, 0, 2 * Math.PI);
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  return {
    capture,
    clear() { active = []; },
    guides(state) {
      if (state.done) return;
      for (const t of state.tanks) {
        beam(engine.previewLaser(state, t), t.skill === 'chain' || t.chainLeft > 0, true);
      }
    },
    advance(ms) {
      if (!active.length) return false;
      for (const e of active) e.age += ms;
      active = active.filter(e => e.age < e.life);
      return true;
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
