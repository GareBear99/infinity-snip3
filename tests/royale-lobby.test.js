// Infinity Snip3 — pre-Royale lobby test harness (Node, no browser needed).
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


section('0. Boot -> lobby defaults');
bootToMenu();
NEO.menu.goto('MAIN'); NEO.menu.select(2); NEO.menu.activate();
check('lobby opens', ev('menuPage')==='ROYALE_LOBBY');
let items=NEO.menu.getItems().map(i=>i.label);
check('players default 100', items[0].includes('PLAYERS: 100 (YOU + 99 AI)'), items[0]);
check('AI default normal', items[1].includes('AI DIFFICULTY: NORMAL'), items[1]);
check('no re-slice tuning in lobby', !items.join(' ').includes('RE-SLICE'), items.join(' | '));
check('rounds default first to 1', items[2].includes('FIRST TO 1'), items[2]);
check('map Tiniest smallest 1x', items[3]==='MAP: Tiniest (1x — SMALLEST)', items[3]);
check('shrink slider present', items[4].includes('CIRCLE SHRINK:'), items[4]);
check('start summary', items[5].includes('START ROYALE — Tiniest • 100 SLICES'), items[5]);
check('giant maps playable, Tiniest smallest', ev("ROYALE_MAPS.filter(m=>m.playable).length")===4 && ev("ROYALE_MAPS[0].worldScale")===1 && ev("ROYALE_MAPS[3].name")==='Giant');

section('1. Tune lobby');
ev("pendingConfig.royalePlayers=12; pendingConfig.royaleAiDiff='hard'; pendingConfig.royaleFirstTo=3;");
items=NEO.menu.getItems().map(i=>i.label);
check('summary reflects tuning', items[5].includes('12 SLICES • AI HARD • FIRST TO 3'), items[5]);
NEO.menu.select(6); NEO.menu.activate(); // BACK
check('back to main', ev('menuPage')==='MAIN');
NEO.menu.select(2); NEO.menu.activate();
NEO.menu.select(5); NEO.menu.activate(); // START
check('tuned players/slices/barriers', ev('players.length')===12 && ev('royaleSlices')===12 && ev('barriers.length')===12);
check('spawn behind barrier all', ev(`players.every(p=>{const a=arena();return Math.hypot(p.x-a.cx,p.y-a.cy)>barriers[p.sliceIndex].r;})`));
check('AI hard assigned', ev("players.slice(1).every(p=>p.isAI&&p.aiDiff==='hard')"));
check('countdown running', ev('royaleCountdown')>2.9);
let st=NEO.game.getState();
check('state exposes lobby tuning', st.royale && st.royale.map==='Tiniest' && st.royale.total===12 && st.royale.firstTo===3, JSON.stringify(st.royale));
pumpFrames(200); // countdown done
check('countdown finished', ev('royaleCountdown')===0);
const slicesBefore = ev('JSON.stringify(players.map(p=>[p.angMin,p.angMax,p.sliceIndex]))');
ev("players.filter(p=>p.alive&&p.id!==1).slice(0,3).forEach(p=>eliminatePlayer(p,p.x,p.y,0))");
pumpFrames(200);
check('death removes walls, no re-slice', ev('royaleSlices')===12 && ev('barriers.length')===12 && ev('barriers.filter(B=>B.occupied===false).length')===3,
  'slices='+ev('royaleSlices')+' wallsGone='+ev('barriers.filter(B=>B.occupied===false).length'));
check('survivor slices unchanged', ev('JSON.stringify(players.map(p=>[p.angMin,p.angMax,p.sliceIndex]))')===slicesBefore);

section('2. Rounds');
ev("for(let i=1;i<players.length;i++) if(players[i].alive) eliminatePlayer(players[i],players[i].x,players[i].y,0)");
check('round win counted', ev('royaleWins')===1 && ev('appMode')==='VICTORY');
ev('nextRoyaleRound()');
check('next round fresh tuned pie', ev('royaleRound')===2 && ev('players.length')===12 && ev('aliveCount()')===12 && ev('royaleWins')===1);

section('3. Clamps');
NEO.game.quit();
NEO.game.start('ROYALE',{royalePlayers:500,royaleFirstTo:500,royaleAiDiff:'bogus',royaleMap:'bogus'});
check('clamped to 100/99/normal/Tiniest', ev('players.length')===100 && ev('royaleFirstTo')===99 && ev('royaleAiDiff')==='normal' && ev('royaleMap.name')==='Tiniest');
NEO.game.quit();
NEO.game.start('ROYALE',{players:4});
check('explicit players honored', ev('players.length')===4 && ev('barriers.length')===4);

console.log(`\n${passed} passed, ${failed} failed.`);
if (failed) { console.log('Failed checks: ' + failures.join('; ')); process.exit(1); }
console.log('ALL CHECKS PASSED');
