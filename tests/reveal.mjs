// Run with Node 20+ using node tests/reveal.mjs [path/to/TRANSIT-100.html]
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';

const file = process.argv[2] ? pathToFileURL(process.argv[2]) : new URL('../TRANSIT-100.html', import.meta.url);
const read = path => readFileSync(new URL(path, file));
const sha = data => createHash('sha256').update(data).digest('hex');
assert.equal(sha(read('TRANSIT-100-Classic.html')), '9d4b26bdeba7a8bce309f9f990ab7026c7e97117967c3f06044fc9788d51c16e', 'Classic changed');

// Execute the shipped game. Substitute the shell, renderer and clock, leaving the real round logic intact.
const script = read(file).toString().match(/<script>([\s\S]*?)<\/script>/)[1];
let now, progress;
const celebrations = [], showers = [], frames = new Set(), noop = () => {};
function confettiCanvas() {
  const c = {setAttribute: noop, remove() { this.isConnected = false; }, fills: 0};
  const context = {scale: noop, clearRect: noop, save: noop, restore: noop, translate: noop,
    rotate: noop, fillRect() { c.fills++; }};
  c.getContext = () => context;
  showers.push(c);
  return c;
}
const { transit, mm, equation, pairFact, REVEAL_MS, revealEase, closeView, gapRatio, homePoster, images, geometry, render } =
  runInNewContext(script + `
    Math.random = () => .75;
    warm = k => ({width: images[k].w, height: images[k].h});
    ahead = () => {};
    const render = paint;
    paint = recordFrame;
    soundBank = audioSpy;
    ({transit, mm, equation, pairFact, REVEAL_MS, revealEase, closeView, gapRatio, homePoster, images, geometry, render})
  `, {
    window: {}, AynShell: {create: cfg => cfg}, devicePixelRatio: 1,
    ResizeObserver: class { observe() {} disconnect() {} },
    document: {createElement: confettiCanvas}, performance: {now: () => now},
    requestAnimationFrame: f => { frames.add(f); return f; }, cancelAnimationFrame: f => frames.delete(f),
    recordFrame: (c, h, pair, units, p) => { progress = p; return 180; },
    audioSpy: {tick: noop, verdict: noop, stop: noop, celebrate: final => celebrations.push(!!final)}
  });
const {levels, defaults, game} = transit;
assert.deepEqual([...homePoster().matchAll(/<image href="([^"]+)"/g)].map(m => m[1]),
  [images.b.src, images.g.src], 'Home poster should reuse the in-game bus and giraffe');
// Same scale, separate reference planes. Read the real SVG viewBoxes so
// transparent padding or a stale aspect ratio cannot silently shrink an object.
const poster = homePoster();
assert.match(poster, /id="open-hatch"/);
assert.match(poster, /clip-path="url\([^)]*#passenger\)"/);
const [busBox, giraffeBox] = Array.from(poster.matchAll(/<image\b[^>]+>/g), m =>
  Object.fromEntries([...m[0].matchAll(/\b(x|y|width|height)="([\d.]+)"/g)].map(q => [q[1], Number(q[2])])));
const near = (a, b, name) => assert.ok(Math.abs(a-b) < 1e-6, name);
near(giraffeBox.height / busBox.height, mm('g') / mm('b'), 'Preserve the level 5 scale');
near(giraffeBox.y + giraffeBox.height, busBox.y + 149, 'Passenger stands on the lower deck above the tires');
for (const [k, box] of [['b', busBox], ['g', giraffeBox]]) {
  const src=images[k].src;
  const asset = src.startsWith('data:') ? Buffer.from(src.split(',')[1], 'base64') : read('wib/'+src.split('?')[0]);
  const [,w,h] = asset.toString().match(/viewBox="0 0 (\d+) (\d+)"/);
  near(box.width / box.height, w/h, k + ' must retain its native proportions');
  if (k === 'b') {
    const svg = asset.toString();
    const tires = [...svg.matchAll(/href="#wheel" x="(\d+)" y="(\d+)"/g)];
    assert.equal(tires.length, 2);
    const radius = +svg.match(/id="wheel"[\s\S]*?<circle r="(\d+)"/)[1];
    tires.forEach(tire=>near(+tire[2] + radius, +h, 'Each tire touches the baseline'));
    assert.ok(giraffeBox.x > busBox.x + (+tires[0][1]+radius)*box.width/w);
    assert.ok(giraffeBox.x+giraffeBox.width < busBox.x + (+tires[1][1]-radius)*box.width/w);
  }
}
assert.equal(levels.length, 100);
// Fingerprint IDs, order, and millimeter values. This deliberately ignores jokes and side randomization.
assert.equal(sha(JSON.stringify(levels.map(p => p.map(k => [k, mm(k)])))),
  '57c65dde48e2ec5713bc252a4a10984efd8244176883c25935eb3872c312b69c', 'Question or measurement changed');
assert.match(equation(levels[1], 1), /227\.27 footballs/);
assert.match(pairFact(levels[1]), /6 cm/);
assert.equal(REVEAL_MS, 3000);
assert.equal(defaults.timed, true);
assert.equal(revealEase(0), 0);
assert.equal(revealEase(1), 1);
assert.equal(revealEase(.25), .15625, 'Expected cubic smoothstep');
for (let n = 1; n <= 100; n++) assert.ok(revealEase(n/100) > revealEase((n-1)/100));
assert.ok(revealEase(1e-5) < 1e-9 && 1 - revealEase(1 - 1e-5) < 1e-9, 'Ease at both endpoints');
assert.ok(!/Speed up|\.onclick\s*=\s*quick|tap to speed/i.test(script), 'Tap-to-skip shortcut returned');

// Run the level 5 renderer. Track translations and rectangular clips in canvas coordinates.
function checkBus(pair, height, t) {
  const stack = [], art = [];
  let state = {x: 0, y: 0, left: 0, right: 360, top: 0, bottom: height}, rect, from, floor;
  const canvas = new Proxy({
    save() { stack.push({...state}); }, restore() { state = stack.pop(); },
    translate(x, y) { state.x += x; state.y += y; },
    rect(x, y, w, h) { rect = [state.x+x, state.y+y, w, h]; },
    clip() {
      const [x, y, w, h] = rect;
      state.left = Math.max(state.left, x); state.right = Math.min(state.right, x+w);
      state.top = Math.max(state.top, y); state.bottom = Math.min(state.bottom, y+h);
    },
    moveTo(x, y) { from = [x, y]; },
    lineTo(x, y) { if (from[0] <= 24 && x >= 336 && from[1] === y) floor = y + state.y; },
    drawImage(img, x, y, w, h) { art.push({...state, img, x: state.x+x, y: state.y+y, w, h}); },
    measureText: () => ({width: 0})
  }, {get: (obj, key) => obj[key] ?? noop});
  const bus = {width: 384, height: 183}, giraffe = {width: 242, height: 436};
  const units = pair.map(k => geometry(k, k === 'b' ? bus : giraffe, false));
  const ruler = render(canvas, height, pair, units, t, t * REVEAL_MS, -1, 0);
  const frame = art.find(a => a.img === bus && Math.abs(a.y + a.h - floor) < .01);
  const label = `Level 5 ${pair} at 360×${height}, t=${t}`;
  assert.equal(art.length, 2, label + ': no partial copy above the smaller object');
  assert.ok(frame, label + ': bus must meet the baseline');
  const {x, w, h, left, right, top, bottom} = frame, onLeft = pair[0] === 'b';
  const edge = onLeft ? x + w : x;
  // The tire radius is 26 SVG units. Reserve 6 extra units so it clears the screen edge.
  const wheel = x + (onLeft ? 320 : 60) * w / 384, radius = 32 * w / 384;
  assert.ok(edge >= left - .01 && edge <= right + .01 && (onLeft ? edge < ruler : edge > ruler), label + ': bus edge');
  assert.ok(wheel-radius >= left && wheel+radius <= right && floor <= bottom + .01 && floor-64*h/183 >= top,
    label + ': keep the wheel next to the ruler fully visible with clearance');
}
for (const pair of [levels[4], [...levels[4]].reverse()]) {
  for (const h of [355, 460, 600]) for (let i = 0; i <= 20; i++) checkBus(pair, h, i / 20);
}

function tick(t) {
  now = t;
  const callbacks = [...frames]; frames.clear();
  for (const render of callbacks) render(now);
}
async function exercise(levelIndex, {calm = false, stall = false, pause = false} = {}) {
  const pair = levels[levelIndex];
  const winner = Number(mm(pair[1]) > mm(pair[0])), tough = levelIndex % 5 === 4;
  const claps = celebrations.length, sprays = showers.length;
  assert.equal(closeView(pair), gapRatio(pair) < 1.35);
  const buttons = [{}, {}], nodes = {};
  const stage = {
    offsetHeight: 460, appendChild(canvas) { canvas.isConnected = true; },
    dataset: {}, closest: () => stage, querySelectorAll: () => buttons,
    querySelector: key => nodes[key] ??= {...stage}, setAttribute: noop,
    style: {setProperty: noop, getPropertyValue: noop}, classList: {add: noop, remove: noop, toggle: noop},
    getBoundingClientRect: () => ({width: 360}), getContext: () => ({setTransform: noop})
  };
  now = 0;
  const settings = stall ? {...defaults, speed: 200, notes: true} : defaults;
  let advance, advanced = false;
  const launch = () => game.start(stage, {levelIndex, settings, store: {}, calm: () => calm,
    primary: (_, action) => advance = action, complete: noop, save: noop, haptic: noop,
    next: () => { advanced = true; session.destroy(); }});
  if (!levelIndex || levelIndex === 4) {
    const timeout = launch();
    await new Promise(setImmediate);
    tick(6999); assert.equal(stage.dataset.phase, 'ask');
    tick(7000); assert.equal(stage.dataset.phase, 'timeout');
    timeout.destroy(); now = 0;
    const miss = launch();
    await new Promise(setImmediate);
    buttons[1 - winner].onclick();
    for (let i = 0; i < 60; i++) tick(now + 50);
    assert.equal(stage.dataset.phase, 'done');
    miss.destroy(); now = 0;
    assert.equal(celebrations.length, claps, 'No applause on timeout or miss');
    assert.equal(showers.length, sprays, 'No confetti on timeout or miss');
  }
  const session = launch();
  await new Promise(setImmediate);
  buttons[winner].onclick();
  const checkEffects = () => {
    assert.equal(celebrations.length, claps + Number(tough), 'Clap once on the correct tough tap');
    assert.equal(showers.length, sprays + Number(tough && !calm), 'Confetti once on tap unless calm');
  };
  checkEffects();
  const shower = showers[sprays];
  if (shower) assert.ok(shower.fills > 0, 'Confetti painted in the tap frame');
  buttons[winner].onclick();
  checkEffects();
  assert.ok(!nodes['.fast']?.onclick, 'Unexpected fast-forward control');
  for (const key of ['Enter', ' ']) session.key({key, target: {matches: () => false}, preventDefault: noop});
  if (stall) {
    tick(510);
    assert.equal(progress, 80 / 3000, 'A stalled frame should advance only 80 ms');
  }
  for (let t = stall ? 90 : 10; t < 3000; t += 10) {
    tick(now + 10);
    if (pause && t === 750) {
      session.pause();
      assert.equal(frames.size, 0);
      assert.equal(shower.isConnected, false);
      session.resume();
      assert.equal(shower.isConnected, levelIndex === 99, 'Only finale keeps its original particles');
      checkEffects();
    }
    const expected = calm ? Math.floor(t / 750) / 4 : t / 3000;
    assert.equal(progress, expected, `Level ${levelIndex+1} at ${t} ms`);
    if (t % 750 === 0) assert.equal(nodes['.formula'].textContent, equation(pair, revealEase(progress)));
  }
  tick(now + 9); // 2,999 ms of visible motion
  assert.equal(stage.dataset.phase, 'move');
  tick(now + 1);
  assert.equal(stage.dataset.phase, 'done');
  assert.equal(progress, 1);
  assert.equal(nodes['.formula'].textContent, equation(pair, 1));
  if (pause) { session.pause(); session.resume(); }
  checkEffects();
  if (shower && !pause && (levelIndex === 4 || levelIndex === 99)) {
    tick(5299); assert.ok(shower.isConnected);
    tick(5300); assert.equal(shower.isConnected, levelIndex === 99, 'Only finale continues after 5.3s');
  }
  advance();
  assert.ok(advanced);
  if (shower) assert.equal(shower.isConnected, false, 'Next or Home clears confetti');
  assert.equal(frames.size, 0, 'No stale frames after Next or Home');
}
for (const index of levels.keys()) await exercise(index);
await exercise(1, {calm: true});
await exercise(1, {stall: true});
assert.deepEqual(celebrations, [...Array(19).fill(false), true], 'Celebrate tough wins, flag the finale');
await exercise(4, {calm: true});
await exercise(4, {pause: true});
await exercise(99, {pause: true});

// Verify what the real audio engine starts, with a silent test output and music disabled.
const played = [];
class AudioContext {
  currentTime = 0; sampleRate = 32000; state = 'running';
  createGain() { return {connect: noop, gain: {setTargetAtTime: noop, cancelScheduledValues: noop}}; }
  createBuffer(_, n, rate) { const data = new Float32Array(n); return {duration: n / rate, getChannelData: () => data}; }
  createBufferSource() {
    return {connect: noop, stop: noop, start(t) {
      assert.ok(t <= .025, 'No delayed applause');
      assert.equal(this.buffer.duration, 2, 'Preserve the full approved clip');
      played.push(sha(this.buffer.getChannelData(0)));
    }};
  }
}
const score = runInNewContext(read('wib/audio.js') + '\nscore', {AudioContext, atob, setTimeout: noop, clearInterval: noop});
score.configure({music: false}); score.unlock();
score.begin?.(3000);
for (let t = 0; t < 3000; t += 10) score.frame?.(t);
score.end?.(); score.preview('notes');
assert.equal(played.length, 0, 'Silent reveal');
score.preview('C'); score.preview('D');
const [C, D] = played;
assert.ok(C && D && C !== D);
for (const final of [false, false, true]) score.celebrate(final);
score.configure({sound: false}); score.celebrate();
score.configure({sound: true, fxVolume: 0}); score.celebrate(true);
assert.deepEqual(played, [C, D, C, D, D], 'Alternate C/D and always end on D');
console.log('Passed: Classic, cover art, 100 questions, timer, three-second reveal, calm, stalls, bus framing and applause.');
