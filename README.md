# Survival of the Funnest

> Post a game idea in chat. Open models on **Nosana** design contrasting playable variants, each one boots in its own **Daytona** sandbox and has to survive a real headless-browser playtest, the team refines the winner into v2, v3, … without ever breaking the last working build, and adopts one version as a frozen release.

## The problem

Game-jam and indie teams lose hours to local setup and to comparing rough prototypes that load but aren't actually playable. Worse, iterating on feedback often overwrites the one version that felt fun. Survival of the Funnest turns that loop into a chat-driven pipeline where only verified-playable builds survive and every version is preserved.

## How it works

```text
 1. Brainstorm      Idea prompt from Alook chat (via the CLI) or the Control Room UI
        │
        ▼
 2. Generate        Nosana open model (default qwen3.5:9b) returns a JSON "Game Blueprint"
    (Nosana)        per variant: genre, title, copy, palette, hero sprite, power-up,
                    hazard mode, physics. Up to 3 variants run in parallel, spread
                    across all online Nosana endpoints.
        │
        ▼
 3. Compile         src/game-engine.js clamps the blueprint to safe ranges and compiles it
                    into one self-contained, zero-dependency index.html (60fps canvas
                    engine, READY → PLAYING → GAMEOVER → RESTART lifecycle).
        │
        ▼
 4. Sandbox +       Static checks → fresh public Daytona sandbox per build → in-sandbox
    playtest        `node --check` + HTTP 200 → public preview URL → headless Chromium
    (Daytona)       plays the live preview. Any failure = eliminated, sandbox deleted.
        │
        ▼
 5. Refine          Promote a survivor. Feedback and/or an art-style swap goes back to
                    Nosana as a blueprint edit → new version v(N+1) in its *own* fresh
                    sandbox. If it fails, the previous working version is untouched.
        │
        ▼
 6. Adopt           Pin a specific passing version: frozen copy of its HTML, SHA-256,
                    preview URL, and downloadable source. Later refinements can't touch it.
```

### Why blueprints instead of raw LLM HTML

A 9B open model writing a whole game from scratch often produces something that loads but can't be played. Here the model designs the game (theme, mechanics, art direction, tuning) as structured JSON (Ollama `format: "json"`), and a tested engine kernel turns it into code. The kernel supports three genres (`flappy`, `arena`, `shooter`), four art styles, four power-ups (`shield`, `magnet`, `slowmo`, `doubleScore`), four hazard modes (`classic`, `oscillating`, `sweeping`, `boss_wave`) and four hero sprites. The headless-browser playtest still has to pass every build.

## Sponsor usage

### Nosana: open-model inference on decentralized GPUs (`src/nosana.js`)
- **Endpoint discovery**: uses `NOSANA_INFERENCE_URL(S)` if set. Otherwise it calls `https://api.nosana.com/api/deployments` with `NOSANA_API_KEY` and uses every deployment with status `RUNNING`.
- **Health probing**: probes each endpoint's Ollama `/api/tags` in parallel and picks the configured model if present (`npm run studio -- health`).
- **Parallel generation**: variant *i* is sent to online endpoint `i mod N`, so variants run on different Nosana nodes when more than one is up.
- **Inference**: Ollama-native `/api/chat` with `think: false` and `format: "json"`, falling back to the OpenAI-compatible `/v1/chat/completions` route.
- **Refinement**: the parent version's blueprint plus the user's feedback/style goes back to Nosana, which returns an edited blueprint.

### Daytona: isolated sandbox per build (`src/daytona.js`, `@daytonaio/sdk`)
- `daytona.create({ public: true, autoStopInterval: 60 })`: **one fresh sandbox for every variant and every refinement version**.
- Uploads `index.html` to `/tmp/game/` and runs `node --check` on the extracted inline JS **inside the sandbox**.
- Starts `python3 -m http.server 8080` in a Daytona process session and checks for HTTP 200 from inside the sandbox.
- `sandbox.getPreviewLink(8080)` gives the public, shareable, playable URL, which is then checked for HTTP 200 from outside.
- Failed or eliminated builds are deleted right away, and `cleanup` deletes every sandbox the store knows about, so no credits are left burning.

### Alook: chat control plane (`src/alook-post.js`, `src/alook-worker.js`)
- `npm run studio -- generate --prompt "..." --post-to <channel>` posts a round summary with a live preview link per survivor to an Alook channel, plus a **voting card** (`--ask`) when 2+ variants survive.
- `npm run alook-worker` runs an autonomous watcher across `brainstorm` → `refinement` → `adoption` forum channels: new brainstorm posts trigger generation + a `--ask` Promote card, selections open clean short-title refinement posts leading with the live preview URL, feedback replies spawn `v(N+1)` + an Adopt card, and Adopt publishes the immutable release + `.html` source to `adoption`.
- Requires the `ALOOK_CLI` env var (set by the Alook agent runtime).

## Playability verification (18–19 checks per build)

Builds count as **ready** only if every Daytona and browser check passes, along with the critical static checks.

| Stage | Checks |
|---|---|
| Static (`src/smoke-check.js`) | `non_empty_html`, `self_contained` (no external CDN), `visual_surface`, `has_script`, `js_syntax_valid` (`vm.Script` compile), `controls_wired`, `game_loop`, `score_and_endstate` |
| Daytona (`src/daytona.js`) | `sandbox_upload`, `sandbox_js_check` (`node --check` in sandbox), `sandbox_http_200`, `public_preview_url` |
| Headless Chromium on the live preview (`src/browser-check.js`, `playwright-core`) | `canvas_non_blank` (≥3 color buckets), `ready_persists` (no auto-death while idle), `controls_start_and_move` (Space starts play and the player moves), `obstacles_spawned` (active obstacles > 0 after play start), `gameover_reachable` (flappy only), `restart_second_run`, `browser_no_errors` (0 uncaught page errors), plus a PNG thumbnail |

The browser stage needs a local Chrome/Chromium (looked up at common macOS/Linux paths, or set `CHROME_PATH`). If none is found, the browser stage is **skipped** and reported as such.

## Quickstart

### Prerequisites
- Node.js `>= 22`
- A Daytona API key
- A Nosana API key with a running Ollama-compatible deployment (or its URL)
- Optional: Chrome/Chromium for the browser playtest

### Setup

```bash
npm install
cp .env.example .env   # then fill in your own keys — never commit .env
```

### Environment variables

| Name | Required | Purpose |
|---|---|---|
| `DAYTONA_API_KEY` | yes | Daytona SDK auth |
| `DAYTONA_API_URL` | no | Daytona API base (defaults to Daytona cloud) |
| `NOSANA_API_KEY` | yes* | Auto-discovers RUNNING Nosana deployments |
| `NOSANA_INFERENCE_URL` | no* | Single Nosana inference endpoint (skips discovery) |
| `NOSANA_INFERENCE_URLS` | no* | Comma-separated endpoint pool (takes precedence) |
| `NOSANA_MODEL` | no | Preferred model (default `qwen3.5:9b`) |
| `NOSANA_DISABLE_THINK` | no | Set `false` to skip the Ollama `think:false` route |
| `PORT` | no | Control Room port (default `3456`) |
| `DATA_DIR` | no | Version store location (default `./data`) |
| `CHROME_PATH` | no | Chrome/Chromium binary for the browser playtest |
| `ALOOK_CLI` | no | Alook CLI path, needed only for `--post-to` |

\* Provide either `NOSANA_API_KEY` (discovery) or an explicit inference URL.

### Run the Control Room

```bash
npm start
# open http://127.0.0.1:3456
```

Live SSE progress feed, a three-lane board (Playable Variants → Refinement Lab → Adopted Releases), embedded play modal, Daytona preview links, screenshots, and source downloads.

### Drive it from the CLI (or an Alook agent)

```bash
npm run studio -- health                                    # Nosana endpoint status
npm run studio -- generate --prompt "Flappy Bird, but with taxes" --variants 2 [--post-to <alook-channel>]
npm run studio -- list                                      # all ideas, games, versions
npm run studio -- promote --game <gameId>
npm run studio -- refine  --game <gameId> --version 1 --feedback "Turn the beams into pencils" --style pixel-16bit
npm run studio -- adopt   --game <gameId> --version 2 --note "Crowd favorite"
npm run studio -- cleanup                                   # delete all tracked Daytona sandboxes
npm run alook-worker                                        # watch brainstorm -> refinement -> adoption autonomously
```

Art-style presets: `default` (Arcade Crisp), `pixel-16bit` (16-Bit Pixel), `cel-neon` (Cel-Shaded Neon), `noir-4color` (4-Color Noir).

### Tests

```bash
npm test
```

Covers HTML/JSON extraction from model output, blueprint clamping and compilation for all 3 genres, preservation of the working version when a refinement fails, adopted-release immutability, and sandbox teardown when the browser check fails. Nosana and Daytona are stubbed, so no keys are needed.

## Architecture

```text
public/index.html      Control Room UI (vanilla JS, SSE)
src/server.js          HTTP API + SSE on 127.0.0.1 (ideas, promote, refine, adopt, preview, download, cleanup)
src/cli.js             Studio CLI: same pipeline, for terminal and Alook agents
src/pipeline.js        GameStudioPipeline: runIdea (parallel variants) and refineGame
src/nosana.js          Nosana discovery, health, blueprint generation
src/prompts.js         Blueprint schema, variant twists, art-style directives
src/game-engine.js     Blueprint normalizer + compiler → self-contained 60fps HTML5 game
src/smoke-check.js     Static playability audit
src/daytona.js         Sandbox create / verify / preview / teardown
src/browser-check.js   Headless Chromium lifecycle playtest
src/store.js           Versioned file store
src/alook-post.js      Alook summary + voting-card bridge
```

Store layout (`data/`, git-ignored):

```text
data/games/<gameId>/meta.json
data/games/<gameId>/v<N>/index.html | blueprint.json | meta.json | preview.png
data/games/<gameId>/adopted/<gameId>-v<N>-adopted.html
```

Each version's `meta.json` records its parent version, feedback, model, Daytona `sandboxId`, `previewUrl`, full check report, status (`ready` / `failed` / `eliminated`) and SHA-256 of the source.

## License

MIT. See [LICENSE](./LICENSE).
