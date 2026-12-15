'use strict';

function createSound(env = globalThis) {
    let context, master, noise, muted = false, voices = 0;
    const last = new Map();

    function unlock() {
        const Audio = env.AudioContext || env.webkitAudioContext;
        if (muted || !Audio) return;
        try {
            if (!context) {
                context = new Audio();
                master = context.createGain();
                master.gain.value = .28;
                master.connect(context.destination);
                noise = context.createBuffer(1, Math.ceil(context.sampleRate * .35), context.sampleRate);
                const data = noise.getChannelData(0);
                let seed = 17;
                for (let i = 0; i < data.length; i++) {
                    seed = Math.imul(seed, 1664525) + 1013904223 | 0;
                    data[i] = seed / 2147483648;
                }
            }
            if (context.state === 'suspended') context.resume().catch(() => {});
        } catch {
            context = null;
        }
    }

    function toggle() {
        muted = !muted;
        if (!muted) unlock();
        if (context) master.gain.setTargetAtTime(muted ? 0 : .28, context.currentTime, .008);
        return muted;
    }

    function play(events, done, winner) {
        if (muted || context?.state !== 'running') return;
        const now = context.currentTime;
        function ready(key, interval) {
            if (now - last.get(key) < interval) return false;
            last.set(key, now);
            return true;
        }
        // Reserve voices for eliminations and the result even during a dense volley.
        let limit = 14;
        function note(from, to, duration, level, wave = 'sine', delay = 0) {
            if (voices >= limit) return;
            const start = now + delay, end = start + duration;
            const gain = context.createGain();
            gain.gain.setValueAtTime(0, start);
            gain.gain.linearRampToValueAtTime(level, start + .004);
            gain.gain.exponentialRampToValueAtTime(.0001, end);
            gain.connect(master);
            let source;
            if (wave === 'noise') {
                source = context.createBufferSource();
                source.buffer = noise;
                const filter = context.createBiquadFilter();
                filter.type = 'lowpass';
                filter.frequency.setValueAtTime(from, start);
                filter.frequency.exponentialRampToValueAtTime(to, end);
                source.connect(filter).connect(gain);
            } else {
                source = context.createOscillator();
                source.type = wave;
                source.frequency.setValueAtTime(from, start);
                source.frequency.exponentialRampToValueAtTime(to, end);
                source.connect(gain);
            }
            voices++;
            source.onended = () => voices--;
            source.start(start);
            source.stop(end);
        }
        for (const e of events) {
            if (e.type === 'fire' && ready(e.weapon, .035)) {
                switch (e.weapon) {
                case 'chain':
                case 'laser':
                    note(e.weapon === 'chain' ? 960 : 1250, 230, .14, .24, 'triangle');
                    note(480, 150, .11, .17);
                    break;
                case 'scatter':
                    note(280, 95, .13, .36, 'triangle');
                    note(4100, 650, .16, .38, 'noise');
                    note(2300, 500, .09, .23, 'noise', .024);
                    break;
                case 'homing':
                    note(340, 720, .14, .25, 'triangle');
                    note(1200, 420, .13, .22, 'noise');
                    break;
                case 'frag':
                    note(125, 40, .24, .65);
                    note(430, 95, .1, .17, 'triangle');
                    break;
                default:
                    note(185, 48, .16, .52);
                    note(1850, 360, .095, .29, 'noise');
                }
            } else if (e.type === 'frag' && ready('burst', .05)) {
                note(240, 50, .22, .55, 'triangle');
                note(3600, 280, .23, .54, 'noise');
            } else if (e.type === 'bounce' && ready('bounce', .055)) {
                const pitch = ({ frag: 240, scatter: 680, shrapnel: 760, homing: 510 })[e.bulletType] || 420;
                note(pitch, pitch * .58, .068, .14, 'triangle');
            } else if (e.type === 'pickup' && ready('pickup', .06)) {
                note(660, 660, .12, .18);
                note(990, 990, .16, .19, 'sine', .068);
            }
        }
        limit = 20;
        if (events.some(e => e.type === 'eliminated') && ready('out', .07)) {
            note(145, 30, .44, .75);
            note(1900, 140, .34, .65, 'noise');
        }
        if (done) {
            const chord = winner === null ? [293.66, 440] : [329.63, 415.3, 493.88];
            chord.forEach((hz, i) => note(hz, hz, .51, .16, 'sine', .16 + .044 * i));
        }
    }
    return { unlock, toggle, play };
}

if (typeof module === 'object') module.exports = { createSound };
