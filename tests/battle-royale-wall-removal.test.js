// Battle royale wall-removal test (node, no DOM).
// Gary 2026-12-07: death "should just take away their wall" — no
// re-slicing/shrinking; survivors keep original slices forever.
// Usage: node tests/battle-royale-wall-removal.test.js
const fs = require('fs'); const path = require('path'); const vm = require('vm');
let pass=0, fail=0;
function check(name, cond, detail){ if(cond) pass++; else { fail++; console.error('FAIL:',name,detail||''); } }
const src = fs.readFileSync(path.join(__dirname,'..','js','battle-royale-system.js'),'utf8');
const sandbox = { window:{}, console:{log:()=>{}}, Date };
vm.createContext(sandbox); vm.runInContext(src, sandbox);
const BR = sandbox.window.BattleRoyaleSystem;
check('module exports', !!BR && !!BR.state);
const arena = {cx:400,cy:400,r:300};
const players = BR.initPlayers(99,1,arena);
check('starts 99 alive / 99 slices', BR.state.alivePlayers.length===99 && BR.state.currentSlices===99);
const slicesBefore = JSON.stringify(players.map(p=>[p.angMin,p.angMax]));
for(let i=0;i<10;i++) BR.eliminatePlayer(players[10+i]);
check('10 eliminated -> 89 alive', BR.state.alivePlayers.length===89);
check('dead walls removed', players.slice(10,20).every(p=>p.wallRemoved) && BR.state.wallsRemoved===10);
check('slice count fixed (no re-slice)', BR.state.currentSlices===99 && BR.state.targetSlices===99);
for(let t=0;t<20;t+=0.5) BR.updateArenaShrink(0.5, players);
check('time passes, still 99 slices', BR.state.currentSlices===99);
check('survivor slices unchanged', JSON.stringify(players.map(p=>[p.angMin,p.angMax]))===slicesBefore);
const players3 = BR.initPlayers(3,1,arena);
BR.eliminatePlayer(players3[1]); BR.eliminatePlayer(players3[2]);
check('one alive -> FINISHED, winner survivor', BR.state.gameMode==='FINISHED' && BR.state.alivePlayers[0]===0);
check('walls removed reset per match', BR.state.wallsRemoved===2);
console.log(`battle-royale-wall-removal: ${pass} passed, ${fail} failed`);
if(fail) process.exit(1);
