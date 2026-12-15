const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/engine');
const { createInterpolator, createEffects } = require('../src/effects');
const { createSound } = require('../src/sound');

test('DOM-free interpolation follows the short arc and surviving unreflected bullets only', () => {
    const state = A.create(), poses = createInterpolator(A);
    const tank = state.tanks[0];
    Object.assign(tank, { x: 100, y: 80, angle: Math.PI - .05 });
    const moving = { x: 20, y: 30, bounces: 0 }, bounced = { x: 40, y: 20, bounces: 1 };
    state.bullets = [{ x: 0, y: 60, bounces: 0 }, moving, bounced];
    poses.capture(state);
    Object.assign(tank, { x: 104, y: 82, angle: .05 - Math.PI });
    moving.x = 28;
    bounced.y = 23;
    bounced.bounces++;
    const spawned = { x: 50, y: 50, bounces: 0 };
    state.bullets = [moving, bounced, spawned];
    const before = JSON.stringify(state);
    const view = poses.sample(state, .5);
    assert.equal(view.tanks[0].x, 102);
    assert.equal(view.tanks[0].y, 81);
    assert(Math.abs(view.tanks[0].angle - Math.PI) < 1e-10);
    assert.deepEqual(view.bullets, [{ ...moving, x: 24 }, bounced, spawned]);
    assert.equal(JSON.stringify(state), before);
    assert.equal(poses.sample(state, 1), state);
    poses.clear();
    assert.equal(poses.sample(state, 0), state);
    const effects = createEffects({}, A, [], {});
    effects.capture(state);
    assert.equal(effects.advance(16), false);
});

test('sound is a silent no-op without a DOM or an available audio device', () => {
    for (const sound of [createSound(), createSound({ AudioContext: class { constructor() { throw Error(); } } })]) {
        sound.unlock();
        sound.play([{ type: 'fire', weapon: 'scatter' }], true, 0);
        assert.equal(sound.toggle(), true);
        assert.equal(sound.toggle(), false);
    }
});

test('audio starts on unlock, throttles ricochets, caps concurrent voices and respects mute', () => {
    const sources = [];
    let audio;
    const param = () => ({
        setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}
    });
    const node = () => ({ connect: other => other, gain: param(), frequency: param() });
    const source = () => ({ ...node(), start() { sources.push(this); }, stop() {} });
    class AudioContext {
        constructor() {
            audio = this;
            this.sampleRate = 44100;
            this.currentTime = 0;
            this.state = 'running';
        }
        createBuffer() { return { getChannelData: () => new Float32Array(10) }; }
        createOscillator() { return source(); }
        createBufferSource() { return source(); }
        createGain() { return node(); }
        createBiquadFilter() { return node(); }
    }
    const sound = createSound({ AudioContext });
    const bounces = Array(20).fill({ type: 'bounce', bulletType: 'scatter' });
    sound.play(bounces);
    assert.equal(audio, undefined);
    sound.unlock();
    sound.play(bounces);
    assert.equal(sources.length, 1);
    audio.currentTime = .025;
    sound.play(bounces);
    assert.equal(sources.length, 1);
    audio.currentTime = .1;
    sound.play(bounces);
    assert.equal(sources.length, 2);
    sound.toggle();
    sound.play([{ type: 'pickup' }], true, null);
    assert.equal(sources.length, 2);
    sound.toggle();
    const shots = ['shell', 'laser', 'chain', 'scatter', 'frag'].map(weapon => ({ type: 'fire', weapon }));
    for (let i = 0; i < 10; i++) {
        audio.currentTime += .2;
        sound.play([...shots, { type: 'pickup' }, { type: 'frag' }, { type: 'eliminated' }], true, 1);
    }
    assert.equal(sources.length, 20);
    sources.forEach(s => s.onended());
    audio.currentTime += .2;
    sound.play([{ type: 'frag' }]);
    assert.equal(sources.length, 22);
});
