# Christmas Jeopardy (Living Room TV Edition)

Play Christmas Jeopardy on your living room TV with a private **Host Desk** (on a laptop, iPad, or phone) and **real-time Wi-Fi phone buzzers**—no accounts, no app downloads, and everything runs locally on your home Wi-Fi.

Comes ready to play with **2 full Christmas games** plus a **spoiler-free test deck** to try out before game night.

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

### Quick Host Controls
* **Spoiler-free board:** Answers and Daily Double markers stay hidden on the Host Board until you click a card (use the **Answer Key** button to peek anytime).
* **Mistake-proof Undo:** Use the top-bar **Undo** button for 1-step undo, or open **History** to roll back to any earlier point in the game with a confirmation preview.
* **Edit Scores Anytime:** Click any player in the bottom bar to adjust their score or hand them board control.
* **Settings (`Menu`):** Toggle **Snow**, **Sound**, **Buzz Delay (`0–30s`)**, and **Show/Hide Countdown** on TV & phones.
* **Keyboard Shortcuts (inside an open clue):** `B` lock/open buzzers · `N` next buzzer · `R` clear buzzers · `Enter` return to board after reveal.

---

## For Developers

### Stack & Architecture
* **Backend:** Python 3.11 + `uv` + **FastAPI** + **Uvicorn** (strictly bound to local Wi-Fi `en0` + `127.0.0.1`), **SQLite + SQLModel + Alembic** (`jeopardy.db`, auto-created & migrated on startup), strict **`ty`** static typing, dynamic Python `qrcode` generation (`/api/qr`).
* **Frontend:** **Vite + React 19 + TypeScript + Tailwind CSS v4 + `lucide-react` + `openapi-fetch`**, compiled into `frontend/dist/` and served directly by FastAPI (so Node is never needed at runtime).
* **Dual SSE Streams:** `/api/events` (zero-spoiler public stream for TV & phones) and `/api/host/events` (full private host stream).

### Project Files
* `setup.sh` — Single-command installer & builder (`./setup.sh --start` to also launch).
* `server.py` — FastAPI + Uvicorn server, SSE broadcaster, Daily Double & Final Jeopardy wager rules, Event History & rollback endpoints, and local-LAN middleware.
* `models.py` — Shared Pydantic v2 models powering both `ty` checks and OpenAPI codegen.
* `db.py` & `alembic/` — SQLModel tables (`GameDeck`, `GameSession`, `GameEvent`, `Player`, `BuzzEntry`) and migrations.
* `schema.py` & `SCHEMA.md` — Versioned `v1` game deck JSON schema and automatic migrator for custom decks.
* `games/` — Built-in JSON game decks synced into SQLite on startup (`christmas-game.json`, `christmas-game-2.json`, `sample-dummy-game.json`).
* `public/game-images/` — Clue slide images served under `/game-images/`.
* `frontend/` — React SPA (`/` TV Display, `/host` Host Desk, `/buzzer` Phone Buzzer, plus `/guide` in-app walkthrough screenshots).

### Dev Commands
```bash
# Override default port (3030)
PORT=3031 uv run server.py

# Static type checking & migrations
uv run ty check models.py schema.py db.py server.py scripts/export_openapi.py alembic/env.py
uv run alembic upgrade head
uv run alembic revision --autogenerate -m "description"

# Frontend OpenAPI codegen & production build
npm --prefix frontend install
npm --prefix frontend run gen:api
npm --prefix frontend run build
```
