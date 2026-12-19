# Survival of the Funnest

> **Alook Control Center × Nosana Open-Model GPU Grid × Daytona Isolated Sandboxes**  
> One prompt in chat. Playable HTML5 games generated on Nosana, booted and smoke-tested in isolated Daytona sandboxes, refined with art/gameplay feedback without breaking previous versions, and adopted as immutable releases.

## The Problem

Game-jam teams and indie builders burn hours setting up local environments, wiring build pipelines, and comparing rough prototypes that don't even run cleanly. Worse, iterating on a prototype often breaks the one version that actually felt fun.

## How It Works

```text
[1. Idea Prompt (Alook Chat or Control Room UI)]
                     |
                     v
[2. Nosana GPU Grid (qwen3.5:9b open model)]
     Generates self-contained single-file HTML5/Canvas variants
     + 1 automatic repair pass if static playability checks fail
                     |
                     v
[3. Daytona Isolated Sandboxes (@daytonaio/sdk)]
     - Spins up a fresh public sandbox per variant (~850ms)
     - Uploads index.html & runs in-sandbox JS syntax + HTTP 200 checks
     - Eliminates crashers immediately (deletes failed sandboxes)
     - Serves a public live playable Preview URL for every survivor
                     |
                     v
[4. Refinement Lab & Immutable Adoption]
     - Promote a favorite variant -> request gameplay tweaks or art-style swaps
       (16-Bit Pixel, Cel-Shaded Neon, 4-Color Noir)
     - Every refinement boots in its own fresh sandbox as v(N+1)
     - If refinement fails, previous working version stays untouched
     - Explicit Adoption freezes a specific version + SHA-256 + downloadable source
```

## Features

- **Real Playability Verification (15 checks — not just "HTTP 200")**:
  - **Static & syntax checks**: non-empty HTML, zero external CDN dependencies, `<canvas>` surface, inline JS syntax (`vm.Script`), keyboard/pointer listeners, `requestAnimationFrame` loop, score/end-state/restart signals.
  - **Daytona sandbox checks**: file upload, in-sandbox `node --check`, local HTTP 200, and live public preview URL HTTP 200.
  - **Headless Chromium runtime probe (`playwright-core`)**: opens the live Daytona preview URL, verifies `canvas_non_blank` (rejects black-screen builds), simulates Space + Click and verifies `controls_respond` (canvas pixels actually mutate), confirms `browser_no_errors` (0 uncaught `pageerror` exceptions), and captures a live thumbnail screenshot. Failing builds are automatically eliminated and their sandboxes deleted.
- **Versioned Immutable Store**: Every version (`v1`, `v2`, ...) keeps its own `index.html`, `meta.json`, Daytona `sandboxId`, `previewUrl`, and check report. Failed refinements never overwrite the working build.
- **Immutable Adoption**: Adopting `vN` freezes a dedicated release artifact (`adopted/<game>-vN-adopted.html`) with SHA-256 verification so later experiments cannot overwrite the adopted version.
- **Dual Surface**:
  - **Live Web Control Room (`http://127.0.0.1:3456`)**: Real-time SSE progress stream, 3-lane studio board (`Playable Variants` → `Refinement Lab` → `Adopted Releases`), embedded playable modal, direct Daytona Preview links, and 1-click source downloads.
  - **Studio CLI (`npm run studio -- ...`)**: Drives the exact same pipeline directly from terminal or Alook chat agents.

## Quickstart

### Prerequisites
- Node.js `>= 22.0.0`
- A Daytona API key (`DAYTONA_API_KEY`)
- A Nosana API key (`NOSANA_API_KEY`) and running OpenAI/Ollama-compatible deployment URL (`NOSANA_INFERENCE_URL`)

### Setup

```bash
npm install
cp .env.example .env
# Add your DAYTONA_API_KEY, NOSANA_API_KEY, and NOSANA_INFERENCE_URL in .env
```

### Run the Web Control Room

```bash
npm start
# Open http://127.0.0.1:3456
```

### Drive via CLI (or Alook Agent)

```bash
# Check live Nosana deployment health
npm run studio -- health

# Generate playable variants & boot them in isolated Daytona sandboxes
npm run studio -- generate --prompt "Flappy Bird, but with taxes" --variants 2

# Promote a survivor to Refinement Lab
npm run studio -- promote --game <gameId>

# Refine a version with feedback and/or art-style preset
npm run studio -- refine --game <gameId> --version 1 --feedback "Add an IRS auditor boss drone" --style pixel-16bit

# Explicitly adopt an immutable version
npm run studio -- adopt --game <gameId> --version 2 --note "Crowd favorite"

# Clean up active Daytona sandboxes when finished
npm run studio -- cleanup
```

### Run Tests

```bash
npm test
```

## License

MIT — see [LICENSE](./LICENSE).
