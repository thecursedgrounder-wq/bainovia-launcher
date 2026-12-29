# Bainovia Launcher & Companion

A **Rust (Tauri v2) multi-game desktop launcher** paired with the **Fastify + React + SQLite** Bainovia Companion platform. Designed for **Bainovia** (a werebear action-RPG) and future Bainovia Studio titles via a single data-driven game catalog manifest (`catalog/games.json`).

## Architecture

| Layer | Technology | Role |
| --- | --- | --- |
| Desktop Launcher | **Rust + Tauri v2** (`src-tauri/`) | Game catalog loader, streaming downloader, SHA-256 verification, safe zip extraction, process launching, playtime tracking, local save scanning |
| Launcher & Web UI | **Vite + React** (`frontend/`) | Library, game details, progress bars, local build linking, custom launch args, Settings, Cloud Saves, Leaderboard |
| Companion API | **Node.js + Fastify + SQLite** (`backend/`) | Session auth, cloud save sync, global leaderboard, and `/api/games` multi-game catalog endpoint |
| Game Manifest | **`catalog/games.json`** | Single source of truth for Bainovia and upcoming titles (served via API, remote URL, or bundled into the Rust binary) |

## Repository Layout

```text
bainovia-companion/
  catalog/
    games.json          # Multi-game manifest (add future games here!)
  src-tauri/            # Rust Tauri v2 desktop launcher
    Cargo.toml
    tauri.conf.json
    capabilities/
    icons/
    src/
      main.rs           # Entry point
      lib.rs            # Tauri command registration
      models.rs         # Shared typed structs
      state.rs          # Persistent settings & library state
      catalog.rs        # Manifest URL -> API -> bundled fallback
      installer.rs      # Streaming download + SHA-256 + safe zip extract
      process.rs        # Launch, monitor, playtime tracking, stop, open folder
      commands.rs       # Frontend IPC command handlers
  backend/              # Fastify API (auth, saves, leaderboard, /api/games)
  frontend/             # Shared React UI (desktop launcher + web preview)
  docker-compose.yml    # One-command API + web preview startup
```

## Adding Future Games

Add a new object to `games[]` in [catalog/games.json](catalog/games.json) — **no Rust or React changes required**:

- Set `slug`, `title`, `subtitle`, `tagline`, `description`, `status` (`alpha` | `beta` | `playable` | `coming_soon`).
- Populate `platforms.windows` / `platforms.linux` / `platforms.macos` with:
  - `executable`: relative path inside the install folder (e.g. `MyGame.exe`)
  - `downloadUrl`: HTTPS URL to a `.zip` release asset (e.g. GitHub Release)
  - `sha256`: optional SHA-256 hex digest verified before extraction
  - `sizeBytes`: optional byte count for UI display
  - `archiveType`: `"zip"` or `"single"`
- Optionally add `savePaths` per OS so players can scan local save files from the launcher.

You can also add local builds directly inside the launcher via **Link Local Build** or **+ Add Local Game**.

## Running the Companion API & Web Preview

```bash
# 1. Backend API (http://localhost:3000)
cd backend
cp ../.env.example ../.env
npm install
npm test
npm run dev

# 2. Frontend web preview (http://localhost:5173)
cd frontend
npm install
npm run dev
```

Or with Docker:

```bash
docker-compose up --build
```

### Environment variables (`.env`)

Copy `.env.example` → `.env` and fill in real values (never commit `.env`):

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | API listen address |
| `SESSION_SECRET` | — | **Required in production** (32+ chars). Signs session cookies. |
| `NODE_ENV` | `development` | `production` enables secure cookies, strict CORS, helmet CSP |
| `FRONTEND_ORIGIN` | `http://localhost:5173` | Allowed CORS origin |
| `SESSION_TTL_MS` | `604800000` (7d) | Session lifetime |
| `RATE_LIMIT_MAX` / `RATE_LIMIT_WINDOW_MS` | `100` / `60000` | Global API rate limit |
| `COOKIE_SECURE` | `true` in prod | Force `Secure` flag on session cookie |
| `DB_PATH` | `backend/data/bainovia.db` | SQLite database location |
| `GAMES_CATALOG_PATH` | `catalog/games.json` | Game manifest override |

## Building the Rust Desktop Launcher (Windows)

### 1. Install Prerequisites (one-time)

```powershell
# Rust toolchain
winget install Rustlang.Rustup

# Visual Studio C++ Build Tools (required for MSVC + Tauri on Windows)
winget install Microsoft.VisualStudio.2022.BuildTools --override "--quiet --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"

# Tauri CLI v2
cargo install tauri-cli --version "^2"
```

### 2. Run in Dev Mode or Build Installer

```powershell
cd frontend
npm install
npm run tauri:dev     # Live desktop window with hot reload
npm run tauri:build   # Release executable + Windows installer (src-tauri/target/release/bundle/)
```

## Companion API Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| GET | `/api/health` | No | Health check |
| GET | `/api/games` | No | Full multi-game catalog manifest |
| GET | `/api/games/:slug` | No | Single game entry by slug |
| POST | `/api/auth/register` | No | Create an account |
| POST | `/api/auth/login` | No | Log in (sets httpOnly session cookie) |
| POST | `/api/auth/logout` | Yes | Log out / clear session |
| GET | `/api/auth/me` | Yes | Current user info |
| GET | `/api/saves` | Yes | List my cloud saves |
| GET | `/api/saves/:id` | Yes | Get one of my saves (incl. `saveData`) |
| POST | `/api/saves` | Yes | Upload / update primary cloud save |
| DELETE | `/api/saves/:id` | Yes | Delete one of my saves |
| GET | `/api/leaderboard` | No | Global leaderboard (`?class=`, `?q=`, `?limit=`, `?offset=`) |

## Companion API Environment Variables

Set these in `.env` (see `.env.example`):

- `SESSION_SECRET` — **required in production** (`>= 32` random characters)
- `COOKIE_SECURE` — set `true` behind HTTPS, `false` for local HTTP
- `DB_PATH` — SQLite database path (uses Node's built-in `node:sqlite` `DatabaseSync`, zero native SQLite deps)
- `GAMES_CATALOG_PATH` — path to `games.json` (mounted at `/app/catalog/games.json` in Docker)
- `FRONTEND_ORIGIN` — allowed CORS origin in production (plus Tauri desktop origins)

## Security Highlights

- Rust zip extraction validates every entry with `enclosed_name()` to prevent path-traversal ("zip slip") attacks.
- Managed uninstalls canonicalize paths and refuse to delete anything outside the launcher's `Games` directory.
- Optional SHA-256 verification runs during streaming download before extracting; mismatches delete the temp file immediately.
- Remote manifest/download URLs enforce `https://` in release builds (allowing `http://` only for `localhost` / `127.0.0.1`).
- Tauri CSP and `frontend/nginx.conf` security headers are locked down.
- Fastify runs with `trustProxy: true`, strict per-route rate limits on `/api/auth/login` and `/api/auth/register`, SHA-256 hashed session tokens in SQLite, Zod JSON validation on saves, and non-root Docker `USER node` + `HEALTHCHECK`.
- Persistence uses Node 24's built-in `node:sqlite` (`DatabaseSync`) — zero native dependencies.
