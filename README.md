# ⚔️ Beat Saber Stream Overlay

Real-time **Beat Saber** overlay for **OBS Studio / Streamlabs**, powered by the
[HttpSiraStatus](https://github.com/denpadokei/HttpSiraStatus) mod, with **live ScoreSaber and BeatLeader PP**.

A single HTML file: no server, nothing to install besides the game mod.

## Features

- **Three skins**: Horizon Glass (default), Neon Cyber, Classic Terminal — switch with `S`.
- **Live PP** on ranked maps for ScoreSaber (plus a separate **PPv3** badge) and BeatLeader, including modifiers (see [How PP are computed](#how-pp-are-computed)).
- **Live PP gain**: the total PP the play would add to your profile right now (`+4.21pp` in green), refreshed after each upload.
- Song card with cover, difficulty, BPM, note count and a smooth progress bar.
- Score, accuracy, rank, combo, multiplier and energy widgets — each can be hidden.
- Map saber colors used as accent colors (optional).
- Settings panel (`O`) saved locally and synced live across every OBS source; profiles can be exported/imported.
- Built-in simulator (`M` or `?mock=true`) to position the overlay without launching the game.

## Setup in OBS

1. Install [HttpSiraStatus](https://github.com/denpadokei/HttpSiraStatus) in Beat Saber.
2. Download `beat-saber-overlay.html` from the [latest release](../../releases/latest).
3. In OBS, add a **Browser** source:
   - check **Local file** and select `beat-saber-overlay.html`
     (or uncheck it and use `file:///C:/path/to/beat-saber-overlay.html?skin=neon` to pass [URL parameters](#url-parameters));
   - size **1920 × 1080**;
   - enable **Shutdown source when not visible**.
4. To configure: right-click the source → **Interact**, then use the [shortcuts](#keyboard-shortcuts).
5. For the PP gain, open the settings (`O`) and enter your **Player ID** (the number in your ScoreSaber or
   BeatLeader profile URL).

The page background is transparent.

## URL parameters

| Parameter | Values | Default | Description |
| :--- | :--- | :--- | :--- |
| `skin` | `horizon`, `neon`, `classic` | `horizon` | Initial skin |
| `scale` | `0.5` – `3` | saved option (`1.15`) | Overlay zoom; overrides the saved option |
| `twitch` (alias `stream`) | `true` / `1` | `false` | Twitch preset: scale 125% |
| `mock` | `true` / `1` | `false` | Start with the simulator |
| `settings` (alias `config`) | `true` / `1` | `false` | Open the settings panel at load |
| `host` | IP or hostname | `127.0.0.1` | HttpSiraStatus host |
| `port` | `1` – `65535` | `6557` | HttpSiraStatus port |
| `debug` | `true` / `1` | `false` | Log every game event to the browser console |

## Keyboard shortcuts

Active when the overlay has focus (OBS → **Interact**):

| Key | Action |
| :--- | :--- |
| `S` | Next skin |
| `O` | Open / close the settings panel |
| `M` | Toggle live game / simulator |
| `Esc` | Close the settings panel |

## How PP are computed

### Star ratings

The overlay looks the played map up in this order, per leaderboard. An answer of "not ranked" is final;
only unreachable sources are skipped:

1. **Official APIs** (ScoreSaber, BeatLeader). They only accept requests from `localhost`, so they are
   **blocked when the overlay is opened from `file:///`** — the normal OBS setup.
2. **Ranked index** — a compact file (~280 KB) rebuilt every 6 hours by a GitHub Action and served from GitHub,
   which works from `file:///`. It contains ScoreSaber stars and complete BeatLeader data. Cached locally.
   If unreachable, the overlay downloads the full [SongDetailsCache](https://github.com/kinsi55/BeatSaber_SongDetails)
   dump instead (~10 MB, BeatLeader ratings estimated).
3. **BeatSaver** — last resort; its star ratings can be outdated.

### Formulas

Accuracy comes from the game and is modifier-neutral.

- **ScoreSaber**: `pp = curve(accuracy × M) × maxPP`, `M = 1 + Σ modifiers`.
  Negative modifiers always count (NO −5%, NB −10%, NA −30%, SS −30%, NF −50%).
  Positive modifiers (FS +8%, DA +2%, GN +4%) **only count on leaderboards that allow them** — almost none.
- **ScoreSaber PPv3**: separate `PPv3` badge backed by ScoreSaber Realm 2's dynamic per-map curves
  (published incrementally in `ppv3-index.json` by the same GitHub Action, ~1.3–1.4 MB gzipped, cached in IndexedDB).
  Negative modifiers (`NF`, `NO`, `NB`, `NA`, `SS`) yield `0 pp`.
- **BeatLeader**: port of the server formula (pass + acc + tech PP, inflated).
  Speed modifiers (FS / SF / SS) use **per-map ratings**; other modifiers scale all ratings.
- **No Fail** only counts once energy reached 0 (soft fail): −50% on ScoreSaber, 0 PP on BeatLeader.

The test suite checks both formulas against real leaderboard scores.

### PP gain

Both leaderboards compute your total the same way: your ranked scores sorted by PP, the n-th best counting
for `pp × 0.965^n`. The gain is the difference between your total with the live play (replacing your current
score on the map, only if it beats it) and your current total. Scores below it each lose 3.5% weight, so a play
far down your list adds little even with high raw PP.

Your scores are loaded when the Player ID is set, then re-read 10 s and 45 s after each finished song
(uploads take a few seconds). The player score endpoints also refuse `file:///`, so in OBS they go through
the [CORS relay](#cors-relay).

## Development

Requires Node.js 22+.

```bash
npm install
npm run dev          # dev server on http://localhost:5173 (official APIs reachable from here)
npm run build             # type check + single-file build → dist/index.html
npm run build:recommender # type check + standalone PPv3 recommender → dist-recommender/recommender.html
npm test                  # unit tests (Vitest)
npm run lint
npm run build:index       # build the ranked index locally → ranked-index.json
npm run build:ppv3-index  # build the ScoreSaber PPv3 curve index locally → ppv3-index.json
```

Open `http://localhost:5173/?mock=true` to work without the game.
Open `http://localhost:5173/recommender.html` for the **ScoreSaber PPv3 Map Recommender** (analyzes your
PPv3 scores, estimates expected/potential PP gain across the ranked pool, detects chokes, and exports
`.bplist` playlists).
See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the code is organized, how to add a skin or an option.

### CORS relay

`relay/` is a tiny Cloudflare Worker that forwards an allowlist of read-only ScoreSaber/BeatLeader endpoints
(player scores, map info) and adds `Access-Control-Allow-Origin: *`. It lets the overlay read them from
`file:///`: the PP gain needs it, and official star data also uses it when configured. Free plan: 100k requests/day.

Setup (once):

1. Create a free [Cloudflare](https://dash.cloudflare.com/sign-up) account, open **Workers & Pages** once
   to pick your `workers.dev` subdomain, and note your **Account ID**.
2. Create an API token with the **Edit Cloudflare Workers** template.
3. In the GitHub repository → Settings → Secrets and variables → Actions, add `CLOUDFLARE_API_TOKEN` and
   `CLOUDFLARE_ACCOUNT_ID`.
4. Run the [Relay workflow](.github/workflows/relay.yml) (it also runs on every change in `relay/`).
   The deploy log prints the URL, `https://beat-saber-overlay-relay.<subdomain>.workers.dev`.
5. Put that URL in `SCORE_RELAY_URL` ([src/config.ts](src/config.ts)) and rebuild.

Without a relay, the PP gain only works when the overlay is served from `localhost` (`npm run dev`).

### Publishing

- **Release**: push a tag (`git tag v1.2.0 && git push origin v1.2.0`). The
  [Release workflow](.github/workflows/release.yml) lints, tests, builds and attaches `beat-saber-overlay.html`.
- **Ranked index**: the [Ranked index workflow](.github/workflows/ranked-index.yml) publishes
  `ranked-index.json` to the `ranked-index` branch every 6 hours (run it once manually after the first push).
  The repository must be public, and `HOSTED_RANKED_INDEX_URL` in [src/config.ts](src/config.ts)
  must point to it.
