# Christmas Jeopardy (Living Room TV Edition)

Play Jeopardy on your living room TV with a private **Host Desk** (on a laptop, iPad, or phone), **real-time Wi-Fi phone buzzers**, optional **AI Host Mode** (voice narration, speech-to-text, and automated judging), and live **Christmas** or **Traditional Jeopardy!** themes—no accounts, no app downloads, and everything runs locally on your home Wi-Fi (with an optional automatic Cloudflare Quick Tunnel for trusted HTTPS phone mic access).

Comes ready to play with **6 full Christmas games** plus a **spoiler-free test deck** to try out before game night.

---

## How to Download & Run (Step-by-Step)

### What You Need
* **A Mac, Windows, or Linux computer** connected to your home Wi-Fi (this runs the game and connects to your TV via AirPlay, Miracast, or HDMI).
* **Nothing to pre-install!** The setup script automatically installs Python (`uv`) and Node.js if they aren't already on your computer.

### Step 1: Download the Game
**Option A — No Git needed (easiest):**
1. Click the green **`<> Code`** button at the top of this GitHub page and choose **Download ZIP**.
2. Unzip the downloaded `.zip` file (on Mac: double-click it; on Windows: right-click → **Extract All…**).

**Option B — Using Git:**
```bash
git clone https://github.com/vancoykendall/christmas-jeopardy.git
```

### Step 2: Run the One-Click Setup & Start

**On Windows:**
1. Open the unzipped `christmas-jeopardy` folder and **double-click `setup.bat`**.
2. The first run takes ~1–2 minutes to install dependencies, build the app, and launch the game.
3. If **Windows Defender Firewall** pops up, check **Private networks** and click **Allow access** so phones on your Wi-Fi can buzz in.

**On Mac / Linux:**
1. Open the **Terminal** app (on Mac: press `Cmd + Space`, type `Terminal`, and press `Enter`).
2. Type `cd ` (with a space after it), **drag the unzipped `christmas-jeopardy` folder** into the Terminal window, and press `Enter`.
3. Paste this command and press `Enter`:
   ```bash
   ./setup.sh --start
   ```
4. The first run takes ~1–2 minutes to install dependencies and build the app.
5. If macOS pops up *"Do you want the application to accept incoming network connections?"*, click **Allow** so phones on your Wi-Fi can buzz in.

> **Next time you want to play:** on Windows, double-click `setup.bat` (or run `uv run server.py`); on Mac/Linux, `cd` into the folder and run `uv run server.py`. Press `Ctrl + C` (or close the window) when you're done to stop the game.

---

## How to Play on Game Night

Once the server is running, Terminal prints your local links (port `3030` by default):

1. **Put the TV Board on your TV:** Open **`http://localhost:3030/`** in your browser, move it to your TV (AirPlay / HDMI), and press **`F`** for fullscreen.
2. **Open the Host Desk (keep private!):** Click the subtle **Host Link** button in the bottom-right corner of the TV setup screen to pop up a QR code and scan it on your phone or tablet—or open **`http://localhost:3030/host`** on your laptop.
3. **Players Join on Their Phones:** Everyone on the same Wi-Fi points their phone camera at the **Christmas QR code** on the TV, types their name, picks an icon, and taps **Join Game**.
4. **Pick a Deck & Start:** On the Host Desk, click **Deck** to choose between *Family Christmas Edition*, *Family Edition — Game 2*, or the *Interactive Test Template* (great for a quick buzzer test!), then click **Start Game**.
5. **Need a refresher mid-game?** Both the **Host Desk** and **Phone Buzzers** have a built-in illustrated **Guide (`?`)** button with screenshots and rules.

### Key Features
* **AI Host Mode (Voice Narration & Automated Judging):**
  * **Edge TTS Pre-Bake & Word-by-Word Reveal:** Prepare voice audio and word timings for any deck before starting. Clues read aloud word by word, buzzers arm just before TTS finishes, a 15s no-buzz countdown (`10s → 0s` corner clock) auto-reveals if no one buzzes, and clues auto-reveal when everyone misses.
  * **Local & Cloud STT:** Choose **Local MLX Whisper** (on-device Apple Silicon ~0.2s, gated behind 1-click **Download & Enable (~140 MB)** in Host Settings) or cloud **Gemini** (`gemini-3.5-flash-lite` / `gemini-3.5-flash`) with category-context prompting and single-shot full-clip transcription.
  * **Automated Judge & Fallback:** Card picker uses `gemini-decision-2`; Judge supports `gemini-decision-2` (~0.4s default) and `gemini-3.5-flash-lite` (~2.2s) with **automatic mutual fallback** and JSON retries.
  * **Touchpad & Voice Card Picking:** Players with Board Control can toggle between **Voice** and a drag-to-highlight **Touchpad** on their phone.
  * **Test Mic Modal:** Players can tap **Test Mic** in the buzzer header before the round to verify mic capture, active STT model, and transcription latency.
  * **Spoiler-Free Host Play-Along:** Answers stay hidden on the Host Desk during AI Host Mode (escape-hatch undo/overrides remain ready), and the Answer Key drawer offers a **Played Only / All Answers** toggle.
* **Themes & Display Fonts:**
  * Live **Theme** switcher: **Christmas** (pine, crimson & gold) and **Traditional Jeopardy!** (studio royal cobalt & amber-gold).
  * **6 Display Font pairings:** *Festive, Classic, Broadcast, Modern, Storybook,* and *Arcade* — synced live across TV, Host Desk, and Phones.
* **Collapsible Rejoin QR:** Hidden **Show Rejoin QR** toggle in the bottom-right corner of the TV Display Board lets players who lost their tab scan back into their profile, score, and turn.

### Quick Host Controls
* **Spoiler-free board:** Answers and Daily Double markers stay hidden on the Host Board until you click a card (use **Answer Key** with **Played Only / All Answers** anytime).
* **Mistake-proof Undo:** Use the top-bar **Undo** button for 1-step undo, or open **History** to roll back to any earlier point in the game with a confirmation preview.
* **Edit Scores Anytime:** Click any player in the bottom bar to adjust their score or hand them board control.
* **Settings (`Menu`):** Switch **Theme**, **Display Font**, **AI Host Mode & Models**, **Snow**, **Sound**, **Buzz Delay (`0–30s`)**, and **Show/Hide Countdown** on TV & phones.
* **Keyboard Shortcuts (inside an open clue):** `B` lock/open buzzers · `N` next buzzer · `R` clear buzzers · `Enter` return to board after reveal.

---

## For Developers

### Stack & Architecture
* **Backend (`backend/`):** Python 3.11 + `uv` + **FastAPI** + **Uvicorn** (strictly bound to local Wi-Fi + `127.0.0.1`, with optional Cloudflare Quick Tunnel for HTTPS phone mic access), **SQLite + SQLModel + Alembic** (`jeopardy.db`, auto-created & migrated on startup), **Edge TTS**, **`pydantic-ai`**, optional **`mlx-whisper`** (`local-stt` extra), strict **`ty`** static typing, and dynamic Python `qrcode` generation (`/api/qr`).
* **Frontend (`frontend/`):** **Vite + React 19 + TypeScript + Tailwind CSS v4 + `lucide-react` + `openapi-fetch`**, compiled into `frontend/dist/` and served directly by FastAPI (so Node is never needed at runtime).
* **Dual SSE Streams:** `/api/events` (zero-spoiler public stream for TV & phones) and `/api/host/events` (full private host stream).

### Project Layout
* `setup.sh` / `setup.bat` — Single-command installer & builder (`./setup.sh --start` to also launch).
* `server.py` — Thin ASGI & CLI entrypoint with hot/manual reload and tunnel management.
* `backend/` — Modular FastAPI application:
  * `app.py`, `config.py`, `deps.py`, `network.py`, `logging_setup.py` — App factory, env config, LAN/tunnel URL resolution, and logging.
  * `ai/` — `llm.py` (STT, card picker, judge & fallback), `local_stt.py` (on-device MLX Whisper), `tts.py` (Edge TTS), and `voice_cache.py` (pre-baked audio & word timings).
  * `db/` — SQLModel tables (`tables.py`), engine/migrations (`engine.py`), codecs, and repositories.
  * `realtime/` — Dual SSE hub (`hub.py`) and player presence tracking (`presence.py`).
  * `routers/` — Route modules (`public.py`, `host.py`, `player.py`, `decks.py`, `ai.py`, `realtime.py`).
  * `runtime/` — Runtime container, AI turn state, timers, and background voice-prep runner.
  * `schemas/` — Shared Pydantic v2 models (`api.py`, `state.py`, `deck.py`, `deck_migration.py`, `common.py`).
  * `services/` — Game engine, AI orchestrator, buzzer queue, decks, events/rollback, Final Jeopardy, and snapshot builders.
* `alembic/` — Database migrations.
* `games/` — Built-in JSON game decks synced into SQLite on startup (`christmas-game.json`, `christmas-game-2.json`, `christmas-millennial-boomer.json`, `christmas-millennial-genz-1.json`–`3.json`, `sample-dummy-game.json`).
* `public/game-images/` — Clue slide images served under `/game-images/`.
* `frontend/src/` — Modular React SPA organized by feature (`features/tv`, `features/host`, `features/buzzer`, `features/ai-host`), shared theme/font configs (`styles/themes.ts`, `styles/fonts.ts`), and pages (`/` TV Display, `/host` Host Desk, `/buzzer` Phone Buzzer).

### Server CLI Flags
```bash
uv run server.py                       # Default: port 3030 + automatic Cloudflare Quick Tunnel
uv run server.py --port 3031           # Custom port (or set PORT=3031)
uv run server.py --no-tunnel           # Local Wi-Fi HTTP only (skip Cloudflare Quick Tunnel)
uv run server.py --reload              # Hot reload on *.py edits (tunnel URL persists)
uv run server.py --manual-reload       # Alias: -m · reload only on 'r' + Enter (tunnel persists)
```

### Dev Commands
```bash
# Static type checking & migrations
uv run ty check
uv run alembic upgrade head
uv run alembic revision --autogenerate -m "description"

# Frontend OpenAPI codegen & production build
npm --prefix frontend install
npm --prefix frontend run gen:api
npm --prefix frontend run build
```
