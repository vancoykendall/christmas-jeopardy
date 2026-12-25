# Christmas Jeopardy (Local Wi-Fi Edition)

Interactive Christmas Jeopardy for your living room TV, paired with a private **Host Control Center & Auto-Scrolling Answer Key** and **real-time Wi-Fi phone buzzers** powered by **FastAPI + SQLite (SQLModel)** and **React + Tailwind CSS**.

Everything stays strictly on your local home Wi-Fi (`en0` + `127.0.0.1`) — nothing is exposed to the internet.

## Quick Start

Run the single setup script (installs `uv` if needed, syncs Python dependencies, and builds the React frontend):

```bash
./setup.sh --start
```

After the first setup, start the server anytime with:

```bash
uv run server.py
```

Terminal will print your local Wi-Fi URLs (port `3030` by default; override with `PORT=3031 uv run server.py`):

* **TV Display (clean broadcast view — drag to TV / AirPlay, press `F` for fullscreen):** `http://localhost:3030/`
* **Host Desk & Answer Key (keep private on your laptop):** `http://localhost:3030/host`
* **Player Buzzers (phones on home Wi-Fi):** `http://<your-wifi-ip>:3030/buzzer`

Press `Ctrl+C` in Terminal when you're done to stop the server and close the port.

### Rebuilding the Frontend, Type-Checking & DB Migrations

```bash
uv run ty check models.py schema.py db.py server.py scripts/export_openapi.py alembic/env.py
uv run alembic upgrade head                              # auto-runs on server startup too
uv run alembic revision --autogenerate -m "description"  # after changing SQLModel tables in db.py
npm --prefix frontend install
npm --prefix frontend run gen:api   # exports FastAPI OpenAPI -> src/api/schema.d.ts
npm --prefix frontend run build
```

FastAPI serves the compiled static bundle from `frontend/dist/` directly, so Node is never needed at runtime.

## Architecture & Project Files

* `server.py` — Strictly typed async FastAPI + Uvicorn server with dual SSE streams (`/api/events` stripped of unrevealed answers for TV & phones; `/api/host/events` with full host secrets), official Jeopardy Daily Double & Final Jeopardy wager rules, and private-LAN guard.
* `models.py` — Shared Pydantic v2 models, `TypedDict`s, and `Literal` types powering both `ty` static checks and FastAPI's OpenAPI schema.
* `db.py` — SQLite + SQLModel ORM (`jeopardy.db`, gitignored) acting as the single source of truth for game decks, active session, players, scores, undo history, and ordered buzzer presses.
* `schema.py` — Versioned JSON Schema (`v1`) and automatic migrator for legacy or incomplete game files (`SCHEMA.md`).
* `scripts/export_openapi.py` — Exports FastAPI's `openapi.json` for `openapi-typescript` + `openapi-fetch` frontend codegen.
* `games/` — Persistent Game Library synced into SQLite on startup (`sample-dummy-game.json`, `christmas-game.json`, `christmas-game-2.json`, plus any `.json` you upload in **Game Library**).
* `frontend/` — Vite + React 19 + TypeScript + Tailwind CSS v4 + `lucide-react`:
  * `/` (`TvDisplay`) — Clutter-free broadcast display with right-side scoreboard, bottom safe-area buffer, resting snow caps on titles when Snow is on, animated first-buzz pop-up banner, Daily Double celebration, and round-complete standings screen.
  * `/host` (`HostDashboard`) — Private host remote control (clickable mini-board, Daily Double & Final Jeopardy controls, Correct/Wrong/Reveal/Undo, player & score editor, Game Library modal, and live auto-scrolling searchable Answer Key with print support).
  * `/buzzer` (`PhoneBuzzer`) — Mobile-first phone controller with Slack-style categorized icon picker + custom emoji input, live buzzer press order with `+0.xx s` time delays, Daily Double wager input (for the board-control player), and Final Jeopardy secret wager & answer entry.
* `public/game-images/` — Clue slide images served under `/game-images/`.

## Hosting Cheat Sheet

1. Drag **`http://localhost:3030/`** onto your TV (AirPlay / HDMI) and press **`F`** for fullscreen. Keep **`http://localhost:3030/host`** private on your laptop.
2. On the Host Desk, click **Open Player Lobby**; players join on home Wi-Fi at `http://<wifi-ip>:3030/buzzer` and appear automatically on the scoreboard.
3. Test buzzers on the built-in dummy game first, then open **Game Library** to switch to your real holiday game (connected players stay joined, scores reset to `$0`, and the Answer Key updates automatically).
4. Click any clue on the Host mini-board: the TV opens the clue, phones unlock to buzz in, and your Answer Key smoothly scrolls to and highlights the private answer.
   * **Daily Double:** Only the player with board control (`🎯`) enters their official-rules wager (`$5` min to `max(highest round tile, score)`) on their phone; buzzers stay locked. Click **Show Clue on TV** when ready.
   * **Final Jeopardy:** Everyone enters a secret wager (`$0` to `max(0, score)`) and secret answer on their phone before you reveal and score on the TV.
5. Host hotkeys inside an open clue: `N` next buzzer · `R` clear buzzers · `B` lock/open buzzers · `Enter` back to board after reveal.
