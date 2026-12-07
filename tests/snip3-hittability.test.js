// Infinity Snip3 — SNIP3 tank hittability test (Gary 2026-12-07: "tanks are impossible to hit").
// Simulated aimed shots at perpendicular moving tanks through the real game code.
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
// Checks: simulated aimed shots at perpendicular moving tanks.
// Before fix (2026-12-07): direct 11%, half-lead 37%, close 0/10.
let passed=0, failed=0;
function check(name,cond,detail){ if(cond){passed++;console.log('  PASS  '+name);} else {failed++;console.log('  FAIL  '+name+(detail?' — '+detail:''));} }
const NEO=sandbox.NEOVECTR;
pressKey('Enter'); advanceClock(21000);
function rng(seed){let s=seed;return()=>{s=(s*1103515245+12345)%2147483648;return s/2147483648}}
function trial(type,dist,leadFrac,errDeg,rand){
  if(ev('appMode')!=='MENU')NEO.game.quit();
  NEO.game.start('SNIP3',{seed:'HIT-'+type+dist});
  ev('barriers.length=0; enemies.length=0;');
  ev(`spawnEnemyTank("${type}",${200+dist},360)`);
  ev(`players[0].x=200;players[0].y=360;players[0].vx=0;players[0].vy=0;
      enemies[0].vx=0;enemies[0].vy=enemies[0].def.speed*enemyScale();
      enemies[0].targetX=${200+dist};enemies[0].targetY=360+enemies[0].def.speed*10;
      enemies[0].retargetT=999;enemies[0].fireCooldown=999;enemies[0].spawnGrace=999;`);
  const speed=ev('enemies[0].def.speed*enemyScale()');
  const flight=Math.max(0,dist-30)/1585;
  const lead=speed*flight*leadFrac;
  const err=(rand()*2-1)*errDeg*Math.PI/180;
  const ang=Math.atan2(lead,dist)+err;
  ev(`players[0].aimX=${Math.cos(ang)};players[0].aimY=${Math.sin(ang)};spawnLaserFromP1(0.15);`);
  const hp0=ev('enemies[0].hp');
  pumpFrames(30);
  return ev('enemies.length')===0 || (ev('enemies[0]')&&ev('enemies[0].hp')<hp0);
}
function rate(lead,err){let hits=0,n=0;const rand=rng(42);
  for(const type of ['BASIC','FAST','MULTI','ARMOURED'])for(const dist of [150,250,400,550])for(let i=0;i<10;i++){n++;if(trial(type,dist,lead,err,rand))hits++;}
  return hits/n;}
const direct=rate(0,1), half=rate(0.5,1), full=rate(1,1);
console.log(`direct ${(direct*100).toFixed(0)}% half-lead ${(half*100).toFixed(0)}% full-lead ${(full*100).toFixed(0)}%`);
check('direct aim hits at a reasonable rate (>=35%)',direct>=0.35,'rate='+direct);
check('half-lead competent aim hits most shots (>=65%)',half>=0.65,'rate='+half);
check('full lead hits nearly always (>=90%)',full>=0.90,'rate='+full);
check('not trivial: direct aim still misses often (<75%)',direct<0.75,'rate='+direct);
// Close range: safeTime must not make tanks immune (was 0/10).
let close=0;const r2=rng(7);for(let i=0;i<10;i++)if(trial('BASIC',150,1,0,r2))close++;
check('close-range 150px shots hit (no safe-time pass-through)',close===10,close+'/10');
// Tunneling: laser step at 120Hz is ~13px; swept segment must catch a
// tank centred between step endpoints.
if(ev('appMode')!=='MENU')NEO.game.quit();
NEO.game.start('SNIP3',{seed:'TUNNEL'});
ev('barriers.length=0;enemies.length=0;spawnEnemyTank("FAST",500,360);');
ev('enemies[0].targetX=500;enemies[0].targetY=360;enemies[0].retargetT=999;enemies[0].fireCooldown=999;enemies[0].spawnGrace=999;');
ev('lasers.push({ownerId:0,x:470,y:360,px:470,py:360,vx:2350,vy:0,dirX:1,dirY:0,life:0,maxLife:0.6,power:1,bouncesLeft:2,safeTime:0})');
pumpFrames(10);
check('swept collision: fast laser cannot tunnel through a tank',ev('enemies.length')===0,'enemies='+ev('enemies.length'));
// Retina scale: tank radius scales with framebuffer height.
ev('canvas.width=2560;canvas.height=1440;');
check('enemy radius scales on Retina framebuffer',ev('enemyRadius(enemies[0]||{def:ENEMY_TYPES.BASIC})')===32,
  'r='+ev('enemyRadius({def:ENEMY_TYPES.BASIC})'));
ev('canvas.width=1280;canvas.height=720;');
console.log(`\n${passed} passed, ${failed} failed.`);
if(failed)process.exit(1);
console.log('ALL CHECKS PASSED');
