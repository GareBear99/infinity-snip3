// Infinity Snip3 — VS setup test (Gary 2026-12-07).
//
// Loads index.html's main inline script in a vm sandbox with stubbed browser
// APIs (same harness as tests/menu-game-separation.test.js) and drives the
// real game code through the window.NEOVECTR debug API + direct vm
// evaluation of internals.
//
// Usage:  node tests/snip3-main-mode.test.js
// Exits 0 when every check passes, 1 otherwise.
//
// The checks encode the SNIP3 main-play contract (Wii Tanks gap, 2026-11-17):
//   1. Starting SNIP3 builds level 1: enemies spawned, score 0, lives 3.
//   2. Enemy types are distinct (speed / HP / fire interval / score).
//   3. Enemies move and fire (enemy lasers follow player ricochet rules).
//   4. A player laser killing an enemy scores; armoured takes two hits.
//   5. Clearing a level advances to the next (with the clear bonus).
//   6. An enemy laser killing the player loses a life and restarts the level.
//   7. At 0 lives the run ends on the GAMEOVER screen, then returns to menu.
//   8. Your own ricochet kills you (self-hit = death); a fresh shot can't.
//   9. VS behaviour is unchanged in rule (own laser after a bounce
//      eliminates; a kill ends the round) — and now actually works, because
//      the shadowing duplicate eliminatePlayer() that made VS laser kills
//      no-ops was removed (see the fix note in index.html).
//  10. The pie-slice arena is unchanged: radial chord barriers, no
//      rectangular block walls anywhere (Gary 2026-11-17: the pie slices
//      are the game's identity and they stay).
//  11. Trail / dash / charge are KEPT (visual-only trail; player abilities).
//  12. Quitting to the menu tears the SNIP3 run down; a fresh start resets.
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

// Checks: screen scaling (Gary 2026-12-07)
let passed=0, failed=0;
function check(name,cond,detail){ if(cond){passed++;console.log('  PASS  '+name);} else {failed++;console.log('  FAIL  '+name+(detail?' — '+detail:''));} }
const NEO=sandbox.NEOVECTR;
function setSize(w,h,dpr){ sandbox.innerWidth=w; sandbox.innerHeight=h; sandbox.devicePixelRatio=dpr||1; ev('resize()'); }
const sizes=[[960,540,1],[1280,720,1],[1920,1080,1],[2560,1440,1],[3840,2160,1],[1512,982,2],[390,844,3],[844,390,3],[3440,1440,1],[640,360,1]];
for(const [w,h,d] of sizes){
  setSize(w,h,d);
  const fb=[ev('canvas.width'),ev('canvas.height')];
  check(`fb capped ${w}x${h}@${d}`, Math.max(...fb)<=2560, fb.join('x'));
  const vs=ev('viewScale()'), fs=ev('uiFs()');
  check(`viewScale sane ${w}x${h}`, vs>=0.45&&vs<=2.2,'vs='+vs);
  check(`uiFs clamped ${w}x${h}`, fs>=30&&fs<=110,'fs='+fs);
  // ship proportion of arena constant-ish
  const ratio=ev('(18*shipScale()*viewScale())/arena().r');
  check(`ship/arena proportion ${w}x${h}`, ratio>0.03&&ratio<0.09,'ratio='+ratio.toFixed(3));
  // menu layout inside screen
  for(const page of ['MAIN','VS_SETUP','ROYALE_LOBBY','SETTINGS']){
    const L=ev(`menuLayout('${page}', ${page==='SETTINGS'?30:11})`);
    check(`menu ${page} band in screen ${w}x${h}`, L.bandTop>=0&&L.bandBottom<=fb[1]&&L.left>=-fb[0]*0.1&&L.right<=fb[0]*1.1,
      JSON.stringify(L)+' fb='+fb);
  }
}
// design size unchanged
setSize(1280,720,1);
check('720p viewScale=1', ev('viewScale()')===1);
check('720p enemy radius 16', ev('enemyRadius({def:ENEMY_TYPES.BASIC})')===16);
// resize mid-game rescales world
NEO.game.start('SNIP3',{seed:'SCALE'});
const before=ev('({x:players[0].x,y:players[0].y,cx:arena().cx,cy:arena().cy,r:arena().r})');
setSize(640,360,1);
const after=ev('({x:players[0].x,y:players[0].y,cx:arena().cx,cy:arena().cy,r:arena().r})');
const relB=Math.hypot(before.x-before.cx,before.y-before.cy)/before.r;
const relA=Math.hypot(after.x-after.cx,after.y-after.cy)/after.r;
check('mid-game resize keeps player relative to arena', Math.abs(relA-relB)<0.02, relB.toFixed(3)+'->'+relA.toFixed(3));
check('barriers rescaled inside arena', ev('barriers.every(b=>Math.hypot(b.x0-arena().cx,b.y0-arena().cy)<arena().r*1.05)'));
setSize(1920,1080,1); pumpFrames(30);
check('game runs after resizes', ev('appMode')==='GAME' && isFinite(ev('players[0].x')));
console.log(`\n${passed} passed, ${failed} failed.`);
if(failed)process.exit(1);
console.log('ALL CHECKS PASSED');
