// Infinity Snip3 — ROYALE mode test harness (Node, no browser needed).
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

// ---------------------------------------------------------------------------
// 0. Boot -> menu, ROYALE is on the main menu.
// ---------------------------------------------------------------------------
section('0. Boot -> menu / ROYALE menu option');
bootToMenu();
check('boot fail-safe reaches MENU', ev('appMode') === 'MENU', 'appMode=' + ev('appMode'));
NEO.menu.goto('MAIN');
const mainItems = NEO.menu.getItems();
check('main menu has 5 items', mainItems.length === 5, 'got ' + mainItems.length);
check('item 2 is ROYALE', mainItems[2] && mainItems[2].label === 'ROYALE',
  'got ' + (mainItems[2] && mainItems[2].label));

// ---------------------------------------------------------------------------
// 1. ROYALE starts: you + 99, one slice + barrier each.
// ---------------------------------------------------------------------------
section('1. Start ROYALE from the menu (via pre-royale lobby)');
NEO.menu.select(2);
NEO.menu.activate();
check('ROYALE opens pre-royale lobby', ev('menuPage') === 'ROYALE_LOBBY', 'page=' + ev('menuPage'));
check('lobby map is Tiniest', NEO.menu.getItems().some(i => i.label.includes('MAP: Tiniest')), JSON.stringify(NEO.menu.getItems().map(i=>i.label)));
NEO.menu.select(4); // START ROYALE
NEO.menu.activate();
check('enters GAME', ev('appMode') === 'GAME', 'appMode=' + ev('appMode'));
check('gameMode is ROYALE', ev('gameMode') === 'ROYALE', 'gameMode=' + ev('gameMode'));
check('100 players (you + 99)', ev('players.length') === 100, 'players=' + ev('players.length'));
check('100 barriers (one per slice)', ev('barriers.length') === 100, 'barriers=' + ev('barriers.length'));
check('100 alive', ev('aliveCount()') === 100, 'alive=' + ev('aliveCount()'));
check('100 slices', ev('royaleSlices') === 100, 'slices=' + ev('royaleSlices'));
check('every player owns a unique slice',
  ev('new Set(players.map(p => p.sliceIndex)).size') === 100);
check('slices are equal (TAU/100)',
  ev('players.every(p => Math.abs((p.angMax - p.angMin) - Math.PI * 2 / 100) < 1e-9)'));
check('everyone spawns inside their own slice',
  ev(`players.every(p => {
        const a = arena();
        let ang = Math.atan2(p.y - a.cy, p.x - a.cx);
        const mid = (p.angMin + p.angMax) / 2;
        ang = mid + wrapToPi(ang - mid);
        return ang >= p.angMin - 1e-9 && ang <= p.angMax + 1e-9;
      })`));
check('everyone spawns behind their barrier (outside its radius)',
  ev(`players.every(p => {
        const a = arena();
        const rr = Math.hypot(p.x - a.cx, p.y - a.cy);
        return rr > barriers[p.sliceIndex].r;
      })`));
check('slice colours are distinct',
  ev('new Set(players.map(p => p.color.r + "," + p.color.g + "," + p.color.b)).size') > 90);

// ---------------------------------------------------------------------------
// 2. The royale actually plays: AI fires, nobody NaNs, pie holds at 100
//    while everyone is alive.
// ---------------------------------------------------------------------------
section('2. AI plays');
pumpFrames(320); // countdown 3s + ~2.1 s fighting
check('AI has fired lasers', ev('lasers.length') > 0, 'lasers=' + ev('lasers.length'));
check('no NaN positions', ev('players.every(p => isFinite(p.x) && isFinite(p.y))'));
check('still in GAME', ev('appMode') === 'GAME', 'appMode=' + ev('appMode'));

// ---------------------------------------------------------------------------
// 3. Death removes the wall only — no re-slicing, survivors unchanged.
// ---------------------------------------------------------------------------
section('3. Wall removal, no re-slice');
const aliveBeforeKills = ev('aliveCount()');
const scoreBeforeKills = ev('players[0].score');
const slicesBefore = ev('JSON.stringify(players.map(p=>[p.angMin,p.angMax,p.sliceIndex]))');
const wallsBefore = ev('JSON.stringify(barriers.map(B=>[B.x0,B.y0,B.x1,B.y1]))');
ev(`players.filter(p => p.alive && p.id !== 1).slice(0, 10)
      .forEach(p => eliminatePlayer(p, p.x, p.y, 0))`);
check('10 eliminations land', ev('aliveCount()') === aliveBeforeKills - 10,
  'alive=' + ev('aliveCount()') + ' before=' + aliveBeforeKills);
check('P1 credited 10 kills', ev('players[0].score') === scoreBeforeKills + 10,
  'score=' + ev('players[0].score'));
check('dead walls removed', ev('barriers.filter(B=>B.occupied===false).length') === ev('players.filter(p=>!p.alive).length'),
  'wallsGone=' + ev('barriers.filter(B=>B.occupied===false).length'));
check('dead players flagged wallRemoved', ev('players.filter(p=>!p.alive).every(p=>p.wallRemoved)'));
pumpFrames(280); // time passes: nothing re-slices
check('slice count fixed at 100', ev('royaleSlices') === 100 && ev('barriers.length') === 100,
  'slices=' + ev('royaleSlices') + ' barriers=' + ev('barriers.length'));
check('survivor slices unchanged', ev('JSON.stringify(players.map(p=>[p.angMin,p.angMax,p.sliceIndex]))') === slicesBefore);
check('survivor walls unmoved', ev('JSON.stringify(barriers.map(B=>[B.x0,B.y0,B.x1,B.y1]))') === wallsBefore);
check('living players still own unique slices',
  ev('new Set(players.filter(p => p.alive).map(p => p.sliceIndex)).size') === ev('aliveCount()'));

// ---------------------------------------------------------------------------
// 4. Your placement ends your run.
// ---------------------------------------------------------------------------
section('4. Placement');
const aliveBeforeDeath = ev('aliveCount()');
ev('eliminatePlayer(players[0], players[0].x, players[0].y, 5)');
check('placement recorded', ev('royalePlacement') === aliveBeforeDeath,
  'placement=' + ev('royalePlacement') + ' aliveBefore=' + aliveBeforeDeath);
check('round over screen', ev('appMode') === 'VICTORY', 'appMode=' + ev('appMode'));
pumpFrames(30); // victory screen renders without throwing
NEO.game.quit();
check('quit returns to MENU', ev('appMode') === 'MENU', 'appMode=' + ev('appMode'));
check('menu selection back on ROYALE', ev('menuSel') === 2, 'menuSel=' + ev('menuSel'));

// ---------------------------------------------------------------------------
// 5. Last alive wins the royale.
// ---------------------------------------------------------------------------
section('5. Win the royale');
NEO.game.start('ROYALE', { seed: 'ROYALE-WIN' });
check('fresh royale: 100 alive', ev('aliveCount()') === 100, 'alive=' + ev('aliveCount()'));
ev('for (let i = 1; i < 100; i++) eliminatePlayer(players[i], players[i].x, players[i].y, 0)');
check('1 alive', ev('aliveCount()') === 1, 'alive=' + ev('aliveCount()'));
check('placement 1', ev('royalePlacement') === 1, 'placement=' + ev('royalePlacement'));
check('victory screen', ev('appMode') === 'VICTORY', 'appMode=' + ev('appMode'));
pumpFrames(30);

// ---------------------------------------------------------------------------
// 6. Other modes unchanged in shape.
// ---------------------------------------------------------------------------
section('6. SNIP3 / VS unchanged');
NEO.game.quit();
NEO.game.start('VS', { players: 8, seed: 'VS-8' });
check('VS still caps at 8 players', ev('players.length') === 8, 'players=' + ev('players.length'));
check('VS 8 barriers', ev('barriers.length') === 8, 'barriers=' + ev('barriers.length'));
pumpFrames(30);
NEO.game.quit();
NEO.game.start('SNIP3', { seed: 'SNIP3-ROYALE-CHECK' });
check('SNIP3 still solo', ev('players.length') === 1, 'players=' + ev('players.length'));
check('SNIP3 level 1 enemies', ev('enemies.length') === 3, 'enemies=' + ev('enemies.length'));
pumpFrames(30);

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed) { console.log('Failed checks: ' + failures.join('; ')); process.exit(1); }
console.log('ALL CHECKS PASSED');
