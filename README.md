# Christmas Jeopardy (Local Wi-Fi Edition)

Interactive Christmas Jeopardy board for a TV/second display, paired with a private live-synced **Host Answer Key** and **real-time Wi-Fi phone buzzers** powered by FastAPI and `uv`.

Everything stays strictly on your local home Wi-Fi (`en0` + `127.0.0.1`) — nothing is exposed to the internet.

## Quick Start

```bash
uv sync
uv run server.py
```

Terminal will print your local Wi-Fi URLs (port `3030` by default; override with `PORT=3031 uv run server.py`):

* **TV Board (Mac / AirPlay / HDMI):** `http://localhost:3030/`
* **Host Answer Key (private laptop screen):** `http://localhost:3030/host-answer-key.html` *(or `/host`)*
* **Player Buzzers (phones on home Wi-Fi):** `http://<your-wifi-ip>:3030/buzzer`

Press `Ctrl+C` in Terminal when you're done to stop the server and close the port.

## Project Files

* `server.py` — Async FastAPI + Uvicorn server (SSE buzzer stream, Daily Double / Final Jeopardy phone inputs, persistent Game Library API, private-LAN guard).
* `schema.py` — Versioned JSON Schema (`v1`) and automatic migrator for older or incomplete game files.
* `games/` — Persistent local Game Library (`sample-dummy-game.json`, `christmas-game.json`, `christmas-game-2.json`, plus any `.json` you drop into **📂 Game Data**).
* `public/christmas-jeopardy.html` — TV board with lobby, right-side scoreboard, round-complete standings transition screen, Daily Doubles, Final Jeopardy, and Game Library picker.
* `public/host-answer-key.html` — Private live-synced Host Answer Key (auto-scrolls & highlights whichever clue card is clicked, plus search and Print/PDF).
* `public/buzzer.html` — Mobile-first phone buzzer with built-in Daily Double wager entry, Final Jeopardy secret wager/answer entry, and sleep/wake auto-reconnect.
* `public/buzzer-bridge.js` — Reusable browser SSE client for the buzzer server.
* `SCHEMA.md` — Full JSON schema & migration reference.

## Hosting Cheat Sheet

1. Put the **Board** on your TV (`F` for fullscreen) and keep the **Host Key** private on your laptop.
2. Click **▶ Start Game** to open the **Lobby**; players join on Wi-Fi at `http://<wifi-ip>:3030/buzzer` and automatically appear on the scoreboard.
3. Test on the dummy game first, then click **📂 Game Data** to drop in your real game `.json` (scores reset to `$0`, connected players stay joined, and the Host Key updates automatically).
4. Inside a clue: **`✓ Correct`** adds points, moves board control (`🎯`), and reveals the answer; **`✕ Wrong`** deducts points, keeps the answer hidden, and automatically promotes `#2` to **UP NOW**.
5. Hotkeys inside a clue: `N` next buzzer · `R` clear buzzers · `B` lock/open buzzers · `T` optional timer · `Enter` back to board · `Esc` step back.
