// Infinity Snip3 — giant maps + shrinking circle test harness (Node, no browser needed).
//
// Gary 2026-12-06: PvP pie slices scale to any player count — up to 99
// opponents, and you make 100 for battle royale. Each player spawns in
// their own equal slice behind their own barrier; as players die the pie
// death takes away their wall; survivors keep original slices.
//
// Usage:  node tests/royale-mode.test.js
// Exits 0 when every check passes, 1 otherwise.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const lines = html.split('\n');
// Main inline script: <script> is line 94; find its closing </script> dynamically
// (line numbers shift as the file is edited — never hardcode the end).
let scriptEnd = -1;
for (let i = 93; i < lines.length; i++) {
  if (lines[i].includes('</script>')) { scriptEnd = i; break; }
}
if (scriptEnd < 0) throw new Error('main </script> not found');
const mainJs = lines.slice(94, scriptEnd).join('\n');

// ---------------------------------------------------------------------------
// Controllable clock + timers (the game uses performance.now + setTimeout).
// ---------------------------------------------------------------------------
let nowMs = 0;
let timerSeq = 0;
const timers = new Map(); // id -> { at, fn, args, repeatMs|null }
function fakeSetTimeout(fn, ms, ...args) {
  const id = ++timerSeq;
  timers.set(id, { at: nowMs + (ms || 0), fn, args, repeatMs: null });
  return id;
}
function fakeClearTimeout(id) { timers.delete(id); }
function fakeSetInterval(fn, ms, ...args) {
  const id = ++timerSeq;
  timers.set(id, { at: nowMs + (ms || 0), fn, args, repeatMs: ms || 0 });
  return id;
}
function fakeClearInterval(id) { timers.delete(id); }
function advanceClock(ms) {
  const target = nowMs + ms;
  for (;;) {
    let next = null; let nextId = null;
    for (const [id, t] of timers) {
      if (t.at <= target && (next === null || t.at < next.at)) { next = t; nextId = id; }
    }
    if (!next) break;
    nowMs = next.at;
    if (next.repeatMs === null) timers.delete(nextId);
    else next.at = nowMs + next.repeatMs;
    next.fn(...next.args);
  }
  nowMs = target;
}

// ---------------------------------------------------------------------------
// Browser stubs.
// ---------------------------------------------------------------------------
function makeGradient() { return { addColorStop() {} }; }
function makeCtx2d(canvasEl) {
  return new Proxy({}, {
    get(_t, prop) {
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => makeGradient();
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'getImageData') return () => ({ data: new Uint8Array(4), width: 1, height: 1 });
      if (prop === 'canvas') return canvasEl;
      return () => {};
    },
    set() { return true; },
  });
}
function makeElement(id) {
  const listeners = {};
  const el = {
    id, style: {}, textContent: '', innerHTML: '', value: '1',
    width: 0, height: 0, scrollTop: 0, scrollHeight: 0,
    paused: true, currentTime: 0, duration: NaN, volume: 1, loop: false,
    src: '', preload: '', onended: null, onloadedmetadata: null,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
    removeEventListener() {},
    appendChild(child) { return child; },
    remove() {},
    click() {},
    play() { el.paused = false; return Promise.resolve(); },
    pause() { el.paused = true; },
    load() {},
    getContext(kind) { return kind === '2d' ? el._ctx2d : null; },
    toBlob(cb) { if (cb) cb(null); },
    getBoundingClientRect() { return { left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720 }; },
    _listeners: listeners,
  };
  el._ctx2d = makeCtx2d(el);
  return el;
}

class FakeAudio {
  constructor(src) {
    this.src = src || '';
    this.preload = ''; this.loop = false; this.volume = 1;
    this.paused = true; this.currentTime = 0; this.duration = NaN;
    this.onended = null; this.onloadedmetadata = null;
    this._listeners = {};
  }
  addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
  removeEventListener() {}
  play() { this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() {}
}

const elements = {};
function getElementById(id) {
  if (!elements[id]) {
    elements[id] = makeElement(id);
    if (id === 'c') { elements[id].width = 1280; elements[id].height = 720; }
    if (id === 'playerCount') elements[id].value = '1';
  }
  return elements[id];
}

const windowListeners = {};
function windowAddEventListener(type, fn) {
  (windowListeners[type] = windowListeners[type] || []).push(fn);
}
function dispatchWindowEvent(type, ev) {
  for (const fn of (windowListeners[type] || [])) fn(ev);
}

// requestAnimationFrame: capture the callback; the harness pumps frames.
let rafCallback = null;
function fakeRAF(cb) { rafCallback = cb; return 1; }
function pumpFrames(n, msPerFrame = 16) {
  for (let i = 0; i < n; i++) {
    advanceClock(msPerFrame);
    const cb = rafCallback;
    rafCallback = null;
    if (!cb) throw new Error('frame loop stopped requesting frames (rAF callback missing)');
    cb(nowMs);
  }
}

const storeMap = new Map();
const localStorageStub = {
  getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
  setItem: (k, v) => { storeMap.set(k, String(v)); },
  removeItem: (k) => { storeMap.delete(k); },
  clear: () => { storeMap.clear(); },
};

const sandbox = {
  console,
  addEventListener: windowAddEventListener,
  removeEventListener: () => {},
  performance: { now: () => nowMs },
  setTimeout: fakeSetTimeout,
  clearTimeout: fakeClearTimeout,
  setInterval: fakeSetInterval,
  clearInterval: fakeClearInterval,
  requestAnimationFrame: fakeRAF,
  cancelAnimationFrame: () => {},
  localStorage: localStorageStub,
  navigator: { userAgent: 'node-harness', platform: 'Linux x86_64', onLine: false, getGamepads: () => [] },
  document: {
    getElementById,
    createElement: (tag) => makeElement(tag),
    body: { appendChild() {}, removeChild() {} },
    addEventListener: windowAddEventListener,
  },
  Audio: FakeAudio,
  AudioContext: undefined,
  webkitAudioContext: undefined,
  Blob: class { constructor(parts) { this.parts = parts; } },
  URL: { createObjectURL: () => 'blob:fake', revokeObjectURL() {} },
  fetch: () => Promise.reject(new Error('network disabled in harness')),
  prompt: () => null, // cancel by default; tests override via sandbox.__promptValue
  alert: (msg) => { sandbox.__alerts.push(String(msg)); },
  innerWidth: 1280,
  innerHeight: 720,
  devicePixelRatio: 1,
  location: { href: 'http://localhost/', search: '', reload() { sandbox.__reloads++; } },
  __alerts: [],
  __reloads: 0,
  __promptValue: null,
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;

const context = vm.createContext(sandbox);
// The whole game is wrapped in an arrow-function IIFE (index.html:190–4795),
// so its top-level lexicals are NOT global. Inject the eval bridge just
// before the IIFE's closing `})();` so direct eval runs inside the game's
// own scope and can see every lexical (appMode, players, barriers,
// setPlayerCount, menuItems, ...). The harness inspects the game
// exclusively through this bridge.
const closeIdx = mainJs.lastIndexOf('})();');
if (closeIdx < 0) throw new Error('main IIFE close not found');
const bridgedJs = mainJs.slice(0, closeIdx)
  + '\n;window.__TEST_EVAL = function(code){ return eval(code); };\n'
  + mainJs.slice(closeIdx);
vm.runInContext(bridgedJs, context, { filename: 'index-inline-script.js' });

function ev(code) { return sandbox.__TEST_EVAL(code); }
function keyEvent(key, code) {
  return {
    key, code: code || key,
    preventDefault() {},
    getModifierState() { return false; },
  };
}
function dispatchKey(key) { dispatchWindowEvent('keydown', keyEvent(key)); }
function dispatchKeyUp(key) { dispatchWindowEvent('keyup', keyEvent(key)); }
function pressKey(key) { dispatchKey(key); dispatchKeyUp(key); }

// ---------------------------------------------------------------------------
// Checks.
// ---------------------------------------------------------------------------
let passed = 0;
let failed = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) { passed++; console.log(`  PASS  ${name}`); }
  else { failed++; failures.push(name); console.log(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}
function section(name) { console.log(`\n== ${name} ==`); }

const NEO = sandbox.NEOVECTR;
if (!NEO) { console.error('FATAL: window.NEOVECTR not defined — script failed to load'); process.exit(2); }


function bootToMenu() {
  pressKey('Enter'); // firstInteraction -> startBoot
  advanceClock(21000); // boot fail-safe (20s) fires -> goMenu
}



section('0. Giant map spawns');
bootToMenu();
NEO.game.start('ROYALE',{royalePlayers:100, royaleMap:'giant', royaleShrink:0.03});
check('giant map active 12x', ev('royaleMap.name')==='Giant' && ev('royaleMap.worldScale')===12);
check('arena radius 12x tiniest', Math.abs(ev('arena().r') - 12*ev('tiniestR()')) < 1e-6, ev('arena().r')+' vs '+ev('tiniestR()'));
check('100 players/barriers', ev('players.length')===100 && ev('barriers.length')===100);
check('spawn behind barrier in giant world', ev(`players.every(p=>{const a=arena();return Math.hypot(p.x-a.cx,p.y-a.cy)>barriers[p.sliceIndex].r;})`));
check('spawn inside own slice', ev(`players.every(p=>{const a=arena();let ang=Math.atan2(p.y-a.cy,p.x-a.cx);const c=(p.angMin+p.angMax)/2;ang=c+wrapToPi(ang-c);return ang>=p.angMin-1e-9&&ang<=p.angMax+1e-9;})`));
check('circle starts full', Math.abs(ev('circleR()')-ev('arena().r'))<1e-6);
pumpFrames(220); // countdown
check('countdown done', ev('royaleCountdown')===0);
ev('updateCamera()');
check('camera follows P1, zoomed out', ev('cam.zoom')<0.6 && Math.hypot(ev('cam.x')-ev('players[0].x'), ev('cam.y')-ev('players[0].y'))<200,
  'zoom='+ev('cam.zoom'));
const slicesBefore = ev('JSON.stringify(players.map(p=>[p.angMin,p.angMax,p.sliceIndex]))');

section('1. Circle shrinks as players die, floor Tiniest');
ev("players.filter(p=>p.alive&&p.id!==1).slice(0,50).forEach(p=>eliminatePlayer(p,p.x,p.y,0))");
check('walls taken away on death', ev('barriers.filter(B=>B.occupied===false).length')===50);
check('target proportional to alive (50/100)', Math.abs(ev('circleTargetR()')-0.5*ev('arena().r'))<1e-6, ev('circleTargetR()'));
const r0=ev('circleR()');
pumpFrames(120); // ~2s realtime shrink at 3%/s
const r1=ev('circleR()');
check('circle shrinks slowly in realtime', r1<r0 && r1>ev('circleTargetR()'), r0+' -> '+r1+' target '+ev('circleTargetR()'));
check('slices never re-divide', ev('JSON.stringify(players.map(p=>[p.angMin,p.angMax,p.sliceIndex]))')===slicesBefore);
// kill down to 2 alive: target would be 2% of giant = below Tiniest -> floor
ev("players.filter(p=>p.alive&&p.id!==1).slice(0,48).forEach(p=>eliminatePlayer(p,p.x,p.y,0))");
check('2 alive', ev('aliveCount()')===2);
check('target floored at Tiniest, never below', Math.abs(ev('circleTargetR()')-ev('tiniestR()'))<1e-6,
  ev('circleTargetR()')+' vs tiniest '+ev('tiniestR()'));
for(let i=0;i<40;i++) ev('updateRoyaleShrink(10)');
check('circle settles exactly at Tiniest floor', Math.abs(ev('circleR()')-ev('tiniestR()'))<1e-6, ev('circleR()'));
pumpFrames(60);
check('survivors pushed inside circle', ev(`players.filter(p=>p.alive).every(p=>{const a=arena();return Math.hypot(p.x-a.cx,p.y-a.cy)<=circleR()+1;})`));
check('no NaN', ev('players.every(p=>isFinite(p.x)&&isFinite(p.y))'));

section('2. Tiniest never shrinks below itself');
NEO.game.quit();
NEO.game.start('ROYALE',{royalePlayers:20, royaleMap:'tiniest', royaleShrink:0.03});
pumpFrames(220);
ev("players.filter(p=>p.alive&&p.id!==1).slice(0,15).forEach(p=>eliminatePlayer(p,p.x,p.y,0))");
for(let i=0;i<20;i++) ev('updateRoyaleShrink(10)');
check('tiniest circle stays tiniest', Math.abs(ev('circleR()')-ev('tiniestR()'))<1e-6 && Math.abs(ev('circleR()')-ev('arena().r'))<1e-6);

section('3. Lobby map cycling + perf at 100 on Giant');
NEO.game.quit();
NEO.menu.goto('MAIN'); NEO.menu.select(2); NEO.menu.activate();
let items=NEO.menu.getItems().map(i=>i.label);
check('lobby lists map + shrink', items.some(l=>l.startsWith('MAP:')) && items.some(l=>l.startsWith('CIRCLE SHRINK:')), items.join(' | '));
NEO.game.start('ROYALE',{royalePlayers:100, royaleMap:'giant'});
pumpFrames(220);
const t0=Date.now();
pumpFrames(600);
const ms=Date.now()-t0;
check('600 frames 100 players giant, no NaN', ev('players.every(p=>isFinite(p.x)&&isFinite(p.y))'));
console.log('  perf: 600 frames in '+ms+'ms ('+(ms/600).toFixed(2)+'ms/frame harness)');
check('perf sane (<16ms/frame harness)', ms/600 < 16, (ms/600).toFixed(2));

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed) { console.log('Failed checks: ' + failures.join('; ')); process.exit(1); }
console.log('ALL CHECKS PASSED');
