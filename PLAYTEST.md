# Standalone playtest

Real-browser QA for any live game URL (e.g. a Daytona preview). It fails closed: if no browser is found, or any deterministic check fails, the run fails.

```bash
node playtest.mjs <url> [--out dir] [--tag name] [--hookless] [--vision "<idea or refinement request>"]
```

- **stdout**: JSON `{ url, pass, mode, checks[], errors[], screenshots{}, advisory{} }`. Progress logs go to stderr.
- **Exit code**: `0` if the deterministic gate passed, `1` if it failed, `2` on a usage error.
- **Browser**: uses a locally installed Chrome, Chromium or Edge through `playwright-core`, with no download. Override the path with `CHROME_PATH`.
- **Screenshots**: `<out>/<tag>-{start,playing,midgame,over,restarted}.png`.

## Checks (the gate)

The engine's existing hook `window.__GAME_STATE__` (`state` READY/PLAYING/GAMEOVER, `score`, `playerX`/`playerY`, `obstacleCount`) drives these checks:

| check | what it proves |
|---|---|
| page_loads_http_200, canvas_nonblank | the game renders |
| controls_text_in_dom | controls are explained outside the canvas |
| start_screen_waits_for_input | READY persists for 2s with no input |
| input_starts_game | Space or click → PLAYING |
| input_changes_player_motion | the player's trajectory differs with input vs. idle |
| no_instant_game_over | still PLAYING about 1.8s after start (a keep-alive bot is flapping) |
| survives_10s_scripted_input | 10s of input with no new errors |
| obstacles_spawn, obstacles_keep_coming | `obstacleCount` reaches ≥1 and keeps changing |
| score_progresses | score increases during play |
| idle_player_loses, restart_works | GAMEOVER is reachable, and restart returns to PLAYING |
| no_runtime_errors | no `pageerror` or `console.error` (page errors include the line number) |

**Hookless mode** applies to pages without the hook, or when you pass `--hookless`. State-based checks are reported as `skipped`. Input and spawn checks fall back to pixel heuristics: `obstacles_spawn` checks that the right-hand side of the canvas keeps changing.

## Vision check (advisory only)

`--vision "<idea>"` sends one mid-game screenshot to the Nosana Ollama endpoint, taken from `NOSANA_INFERENCE_URL(S)` and `NOSANA_MODEL` in `.env`. The verdict lands in `advisory.vision` and **never changes `pass`**, because a single frame can fall between hazards.

## Self-test

```bash
cd test/fixtures && python -m http.server 8766 &
node playtest.mjs http://localhost:8766/playtest-game.html            # expect exit 0
node playtest.mjs "http://localhost:8766/playtest-game.html?noSpawn=1" # expect exit 1 (spawn gate)
```
