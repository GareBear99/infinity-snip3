# ∞SNIP3 — NEO-VECTR™ Arena Combat

Neon pie-slice arena combat. One hit kills — including your own ricochet.

**[▶ Play in Browser](https://garebear99.github.io/infinity-snip3/)** or open `index.html` in any modern browser. No install, no server, works offline from the downloaded files.

## Modes (what actually runs)

- **∞ SNIP3** — solo score attack: enemy tanks (4 types), 10 levels + endless, 3 lives, score + level-clear bonuses. Your best score/level saves per local Game Center profile.
- **VS MODE** — local versus setup: each of 8 slots assignable Human / AI (Easy/Normal/Hard) / Off, press a pad button to join (P1 keyboard/mouse, gamepads P2+), slices = active slots, everyone spawns behind their own barrier, countdown start, death takes away that player's wall (slice opens dark, survivors keep their slices — no re-slicing), rounds first-to 1–99 (default 1), match winner screen, pause/rematch/quit.
- **ROYALE** — pre-royale lobby first: tune player count (you + AI, up to 100), AI difficulty (Easy/Normal/Hard), rounds first-to 1–99 (default 1), map, and circle shrink speed, then start with a countdown. Maps: **Tiniest** (1x, the smallest), **Large** (3x), **Huge** (6x), and **Giant** (12x) — giant worlds with a follow camera and minimap. Everyone spawns in their own equal pie slice behind their own barrier; as players fall, their wall is taken away, their slice opens dark, survivors keep their original slices and walls (no re-slicing), and the full circle slowly shrinks in realtime toward a radius proportional to how many are alive — never below Tiniest size. The shrinking circle pushes you in (no damage). Last alive wins the round; your placement, kills, and round wins show at the end. (Online royale is not in this build — the opponents are AI.)
- **SETTINGS / CREDITS** — volume, per-sound toggles, seed, display options.

Online play is **not** in this build. The menu says so ("ONLINE VS (SOON)").
The `js/` module layer (networking, battle royale experiments) is disabled —
its `<script>` tags are commented out in `index.html` and no signaling server
ships with this repo. Nothing in the playable game makes network calls.

## Controls (Player 1)

| Action | Control |
|---|---|
| Move | WASD or Arrow Keys |
| Aim | Mouse |
| Fire | Left Click or Space |
| Charge Shot | Hold Space |
| Boost / Dash | Shift |
| Pause | Esc |
| Players list | Hold Tab |
| Skip boot splash | Any key / click / gamepad button (after 1s) |

Gamepads: left stick move, right stick aim, RT fire, LT boost.
Touch: left-side stick to move, right side to aim/fire (Player 1; not yet
verified on real hardware — treat as experimental).

## Audio

Menu/boot music and laser/ricochet/boost/zap effects ship in `audio/`, with
per-category toggles in Settings. Safari may need a click to unlock audio
(the press-anything power-on screen covers this).

## Project structure

```
index.html   # the whole playable game (inline script)
audio/       # music + sound effects the game references
tests/       # Node test suites (node tests/<name>.test.js)
js/          # disabled module layer — not loaded by the game
```

## Tests

```bash
for t in tests/*.test.js; do node "$t"; done
```

## License

MIT — see [LICENSE](LICENSE). Music by TRNDSTR, used with permission.

---

**NEO-VECTR™ INC** • Arcade Systems • *"Forged in silence • Born of neon"*
