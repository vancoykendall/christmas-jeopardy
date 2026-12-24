#!/usr/bin/env python3
"""
Christmas Jeopardy Local Wi-Fi Buzzer Server (FastAPI + Uvicorn).
Binds ONLY to the local Wi-Fi IPv4 interface (plus 127.0.0.1 for local Mac access).
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import socket
import subprocess
import time
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from schema import CURRENT_SCHEMA_VERSION, JSON_SCHEMA, migrate_and_validate_game

PORT = int(os.environ.get("PORT", "3030"))
BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = BASE_DIR / "public"
GAME_IMAGES_DIR = PUBLIC_DIR / "game-images"
GAMES_DIR = BASE_DIR / "games"
GAMES_DIR.mkdir(exist_ok=True)


def is_private_ipv4(ip: str | None) -> bool:
    if not ip:
        return False
    clean = ip.replace("::ffff:", "")
    if clean in ("127.0.0.1", "::1"):
        return True
    if clean.startswith("192.168.") or clean.startswith("10."):
        return True
    m = re.match(r"^172\.(\d+)\.", clean)
    if m:
        return 16 <= int(m.group(1)) <= 31
    return False


def detect_wifi_ipv4() -> tuple[str, str]:
    for iface in ("en0", "en1"):
        try:
            out = subprocess.check_output(
                ["ipconfig", "getifaddr", iface],
                text=True,
                stderr=subprocess.DEVNULL,
            ).strip()
            if out and is_private_ipv4(out):
                return iface, out
        except Exception:
            pass
    try:
        out = subprocess.check_output(["ifconfig", "en0"], text=True, stderr=subprocess.DEVNULL)
        m = re.search(r"\binet (\d+\.\d+\.\d+\.\d+)\b", out)
        if m and is_private_ipv4(m.group(1)):
            return "en0", m.group(1)
    except Exception:
        pass
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("192.168.1.1", 80))
        ip = s.getsockname()[0]
        s.close()
        if is_private_ipv4(ip):
            return "wifi", ip
    except Exception:
        pass
    return "loopback", "127.0.0.1"


WIFI_IFACE, WIFI_IP = detect_wifi_ipv4()
BOARD_URL = f"http://{WIFI_IP}:{PORT}/"
HOST_URL = f"http://{WIFI_IP}:{PORT}/host-answer-key.html"
BUZZER_URL = f"http://{WIFI_IP}:{PORT}/buzzer"


def sanitize_str(val: Any, max_len: int = 32, fallback: str = "") -> str:
    if not isinstance(val, str):
        return fallback
    trimmed = val.strip()[:max_len]
    return trimmed if trimmed else fallback


# ---- In-Memory Game & Buzzer State ----
state: dict[str, Any] = {
    "armed": True,
    "roundId": 1,
    "currentClue": None,
    "queue": [],    # [{ playerId, name, avatar, timestamp, deltaMs, status }]
    "players": {},  # playerId -> { playerId, name, avatar, lastSeen }
    "phase": "buzzer",  # "buzzer" | "daily_double_wager" | "final_wager" | "final_clue" | "final_answer"
    "dailyDouble": None,
    "final": {
        "category": "",
        "clue": "",
        "maxWagers": {},
        "wagers": {},
        "answers": {},
    },
}

host_sync: dict[str, Any] = {
    "gameData": None,
    "playedClues": {},
    "liveClue": None,
}

sse_subscribers: set[asyncio.Queue[str]] = set()


def serialize_state() -> dict[str, Any]:
    players = sorted(
        [
            {"playerId": p["playerId"], "name": p["name"], "avatar": p["avatar"]}
            for p in state["players"].values()
        ],
        key=lambda p: p["name"].lower(),
    )
    active_entry = next((q for q in state["queue"] if q["status"] == "active"), None)
    fin = state["final"]
    reveal_final = state["phase"] == "final_answer"
    return {
        "armed": state["armed"],
        "roundId": state["roundId"],
        "currentClue": state["currentClue"],
        "activePlayerId": active_entry["playerId"] if active_entry else None,
        "queue": [{**entry, "order": idx + 1} for idx, entry in enumerate(state["queue"])],
        "players": players,
        "phase": state["phase"],
        "dailyDouble": state["dailyDouble"],
        "final": {
            "category": fin["category"],
            "clue": fin["clue"] if state["phase"] in ("final_clue", "final_answer") else "",
            "maxWagers": fin["maxWagers"],
            "wagerSubmittedIds": list(fin["wagers"].keys()),
            "answerSubmittedIds": list(fin["answers"].keys()),
            # Only reveal actual secret wagers & answers on the Final Answer reveal screen
            "wagers": fin["wagers"] if reveal_final else {},
            "answers": fin["answers"] if reveal_final else {},
        },
        "wifiIp": WIFI_IP,
        "wifiIface": WIFI_IFACE,
        "port": PORT,
        "buzzerUrl": BUZZER_URL,
        "boardUrl": BOARD_URL,
    }


def broadcast(event_type: str = "state", extra: dict[str, Any] | None = None) -> None:
    payload_obj: dict[str, Any] = {"type": event_type, "state": serialize_state()}
    if extra is not None:
        payload_obj["event"] = extra
    msg = f"data: {json.dumps(payload_obj)}\n\n"
    dead: list[asyncio.Queue[str]] = []
    for q in list(sse_subscribers):
        try:
            q.put_nowait(msg)
        except asyncio.QueueFull:
            dead.append(q)
    for q in dead:
        sse_subscribers.discard(q)


def promote_next_active() -> dict[str, Any] | None:
    for q in state["queue"]:
        if q["status"] == "active":
            return q
    for q in state["queue"]:
        if q["status"] == "waiting":
            q["status"] = "active"
            return q
    return None


# ---- Request Schemas ----
class JoinRequest(BaseModel):
    playerId: str
    name: str
    avatar: str = "🎅"


class BuzzRequest(BaseModel):
    playerId: str
    name: str = "Player"
    avatar: str = "🎅"


class ResetRequest(BaseModel):
    armed: bool | None = None


class ToggleLockRequest(BaseModel):
    armed: bool | None = None


class ClueRequest(BaseModel):
    category: str = ""
    value: str | int | None = ""
    clue: str | None = None
    resetBuzzers: bool = False
    armed: bool | None = None


class RemovePlayerRequest(BaseModel):
    playerId: str


class HostGameSyncRequest(BaseModel):
    gameData: dict[str, Any] | None = None
    playedClues: dict[str, Any] | None = None
    liveClue: dict[str, Any] | None = None


class PhaseRequest(BaseModel):
    phase: str = "buzzer"
    dailyDouble: dict[str, Any] | None = None
    final: dict[str, Any] | None = None
    clearFinal: bool = False


class PlayerWagerRequest(BaseModel):
    playerId: str
    wager: int


class PlayerAnswerRequest(BaseModel):
    playerId: str
    answer: str


class SaveGameRequest(BaseModel):
    filename: str | None = None
    gameData: dict[str, Any]


# ---- FastAPI App ----
app = FastAPI(title="Christmas Jeopardy Local Server")


@app.middleware("http")
async def restrict_to_local_wifi(request: Request, call_next):
    client_ip = request.client.host if request.client else None
    if not is_private_ipv4(client_ip):
        return JSONResponse({"detail": "Local Wi-Fi access only."}, status_code=403)
    return await call_next(request)


def static_page(filename: str) -> FileResponse:
    path = PUBLIC_DIR / filename
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(path, headers={"Cache-Control": "no-cache"})


# ---- Frontend Routes ----
@app.get("/")
@app.get("/board")
@app.get("/christmas-jeopardy.html")
async def get_board():
    return static_page("christmas-jeopardy.html")


@app.get("/host")
@app.get("/host-answer-key.html")
async def get_host_key():
    return static_page("host-answer-key.html")


@app.get("/buzzer")
@app.get("/play")
async def get_buzzer():
    return static_page("buzzer.html")


@app.get("/buzzer-bridge.js")
async def get_buzzer_bridge():
    return static_page("buzzer-bridge.js")


@app.get("/favicon.ico")
async def get_favicon():
    return Response(status_code=204)


if GAME_IMAGES_DIR.is_dir():
    app.mount("/game-images", StaticFiles(directory=GAME_IMAGES_DIR), name="game-images")


# ---- Real-Time SSE Stream ----
@app.get("/events")
async def events_stream(request: Request):
    client_q: asyncio.Queue[str] = asyncio.Queue(maxsize=64)
    sse_subscribers.add(client_q)

    async def generator():
        try:
            init_payload = json.dumps({"type": "init", "state": serialize_state()})
            yield f"retry: 1500\ndata: {init_payload}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    chunk = await asyncio.wait_for(client_q.get(), timeout=10.0)
                    yield chunk
                except asyncio.TimeoutError:
                    yield ": ping\n\n"
        except asyncio.CancelledError:
            pass
        finally:
            sse_subscribers.discard(client_q)

    return StreamingResponse(
        generator(),
        media_type="text/event-stream; charset=utf-8",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "X-Accel-Buffering": "no",
        },
    )


# ---- Buzzer & Host API ----
@app.get("/api/state")
async def api_state():
    return JSONResponse(serialize_state(), headers={"Cache-Control": "no-store"})


@app.post("/api/join")
async def api_join(body: JoinRequest):
    player_id = sanitize_str(body.playerId, 64)
    name = sanitize_str(body.name, 24)
    avatar = sanitize_str(body.avatar, 8, "🎅")
    if not player_id or not name:
        raise HTTPException(status_code=400, detail="playerId and name are required")

    state["players"][player_id] = {
        "playerId": player_id,
        "name": name,
        "avatar": avatar,
        "lastSeen": int(time.time() * 1000),
    }
    for entry in state["queue"]:
        if entry["playerId"] == player_id:
            entry["name"] = name
            entry["avatar"] = avatar

    broadcast("join", {"playerId": player_id, "name": name, "avatar": avatar})
    return {"ok": True, "state": serialize_state()}


@app.post("/api/buzz")
async def api_buzz(body: BuzzRequest):
    player_id = sanitize_str(body.playerId, 64)
    name = sanitize_str(body.name, 24, "Player")
    avatar = sanitize_str(body.avatar, 8, "🎅")
    if not player_id:
        raise HTTPException(status_code=400, detail="playerId is required")

    now_ms = int(time.time() * 1000)
    state["players"][player_id] = {
        "playerId": player_id,
        "name": name,
        "avatar": avatar,
        "lastSeen": now_ms,
    }

    if not state["armed"]:
        return {"ok": False, "reason": "locked", "state": serialize_state()}

    existing_idx = next((i for i, q in enumerate(state["queue"]) if q["playerId"] == player_id), -1)
    if existing_idx != -1:
        return {
            "ok": False,
            "reason": "already_buzzed",
            "order": existing_idx + 1,
            "status": state["queue"][existing_idx]["status"],
            "state": serialize_state(),
        }

    first_ts = state["queue"][0]["timestamp"] if state["queue"] else now_ms
    has_active = any(q["status"] == "active" for q in state["queue"])
    entry = {
        "playerId": player_id,
        "name": name,
        "avatar": avatar,
        "timestamp": now_ms,
        "deltaMs": now_ms - first_ts,
        "status": "waiting" if has_active else "active",
    }
    state["queue"].append(entry)
    order = len(state["queue"])
    broadcast("buzz", {"playerId": player_id, "name": name, "avatar": avatar, "order": order, "status": entry["status"]})
    return {"ok": True, "order": order, "status": entry["status"], "state": serialize_state()}


@app.post("/api/host/next")
async def api_host_next():
    current = next((q for q in state["queue"] if q["status"] == "active"), None)
    if current:
        current["status"] = "wrong"
    promoted = promote_next_active()
    broadcast(
        "next",
        {
            "eliminated": current["playerId"] if current else None,
            "promoted": promoted["playerId"] if promoted else None,
        },
    )
    return {"ok": True, "promoted": promoted, "state": serialize_state()}


@app.post("/api/host/reset")
async def api_host_reset(body: ResetRequest | None = None):
    state["queue"] = []
    state["roundId"] += 1
    state["armed"] = body.armed if (body and isinstance(body.armed, bool)) else True
    broadcast("reset")
    return {"ok": True, "state": serialize_state()}


@app.post("/api/host/toggle-lock")
async def api_host_toggle_lock(body: ToggleLockRequest | None = None):
    if body and isinstance(body.armed, bool):
        state["armed"] = body.armed
    else:
        state["armed"] = not state["armed"]
    broadcast("lock", {"armed": state["armed"]})
    return {"ok": True, "armed": state["armed"], "state": serialize_state()}


@app.post("/api/host/clue")
async def api_host_clue(body: ClueRequest):
    if body.clue is None:
        state["currentClue"] = None
    else:
        state["currentClue"] = {
            "category": sanitize_str(body.category, 48, ""),
            "value": sanitize_str(str(body.value or ""), 16, ""),
            "clue": sanitize_str(body.clue, 240, ""),
        }
    if body.resetBuzzers:
        state["queue"] = []
        state["roundId"] += 1
        state["armed"] = body.armed if isinstance(body.armed, bool) else True
    elif isinstance(body.armed, bool):
        state["armed"] = body.armed
    broadcast("clue", {"currentClue": state["currentClue"]})
    return {"ok": True, "state": serialize_state()}


@app.post("/api/host/remove-player")
async def api_host_remove_player(body: RemovePlayerRequest):
    player_id = sanitize_str(body.playerId, 64)
    if player_id:
        state["players"].pop(player_id, None)
        idx = next((i for i, q in enumerate(state["queue"]) if q["playerId"] == player_id), -1)
        if idx != -1:
            was_active = state["queue"][idx]["status"] == "active"
            state["queue"].pop(idx)
            if was_active:
                promote_next_active()
        broadcast("remove_player", {"playerId": player_id})
    return {"ok": True, "state": serialize_state()}


@app.get("/api/host/game-sync")
async def api_get_host_game_sync():
    return JSONResponse(
        {
            "gameData": host_sync["gameData"],
            "playedClues": host_sync["playedClues"],
            "liveClue": host_sync["liveClue"],
        },
        headers={"Cache-Control": "no-store"},
    )


@app.post("/api/host/game-sync")
async def api_post_host_game_sync(body: HostGameSyncRequest):
    fields = body.model_fields_set
    if "gameData" in fields and isinstance(body.gameData, dict):
        host_sync["gameData"] = body.gameData
    if "playedClues" in fields and isinstance(body.playedClues, dict):
        host_sync["playedClues"] = body.playedClues
    if "liveClue" in fields:
        host_sync["liveClue"] = body.liveClue
    return {"ok": True}


@app.post("/api/host/phase")
async def api_host_phase(body: PhaseRequest):
    valid_phases = {"buzzer", "daily_double_wager", "final_wager", "final_clue", "final_answer"}
    phase = body.phase if body.phase in valid_phases else "buzzer"
    state["phase"] = phase

    if phase == "daily_double_wager" and isinstance(body.dailyDouble, dict):
        state["queue"] = []
        state["armed"] = False
        prev = state["dailyDouble"] or {}
        same_dd = (
            prev.get("playerId") == body.dailyDouble.get("playerId")
            and prev.get("category") == body.dailyDouble.get("category")
            and prev.get("key") == body.dailyDouble.get("key")
        )
        state["dailyDouble"] = {
            "key": sanitize_str(str(body.dailyDouble.get("key") or ""), 48, ""),
            "playerId": sanitize_str(str(body.dailyDouble.get("playerId") or ""), 64, ""),
            "playerName": sanitize_str(str(body.dailyDouble.get("playerName") or ""), 32, ""),
            "category": sanitize_str(str(body.dailyDouble.get("category") or ""), 64, ""),
            "maxWager": max(0, int(body.dailyDouble.get("maxWager") or 0)),
            "wager": prev.get("wager") if same_dd else None,
            "submitted": bool(prev.get("submitted")) if same_dd else False,
        }
    elif phase != "daily_double_wager":
        state["dailyDouble"] = None

    if body.clearFinal:
        state["final"]["wagers"] = {}
        state["final"]["answers"] = {}

    if isinstance(body.final, dict):
        if "category" in body.final:
            state["final"]["category"] = sanitize_str(str(body.final.get("category") or ""), 80, "")
        if "clue" in body.final:
            state["final"]["clue"] = sanitize_str(str(body.final.get("clue") or ""), 400, "")
        if isinstance(body.final.get("maxWagers"), dict):
            state["final"]["maxWagers"] = {
                str(k): max(0, int(v or 0)) for k, v in body.final["maxWagers"].items()
            }

    if phase in ("final_wager", "final_clue", "final_answer"):
        state["queue"] = []
        state["armed"] = False

    broadcast("phase", {"phase": phase})
    return {"ok": True, "state": serialize_state()}


@app.post("/api/player/dd-wager")
async def api_player_dd_wager(body: PlayerWagerRequest):
    dd = state["dailyDouble"]
    if state["phase"] != "daily_double_wager" or not dd:
        return {"ok": False, "reason": "not_daily_double", "state": serialize_state()}
    pid = sanitize_str(body.playerId, 64)
    if dd["playerId"] and pid != dd["playerId"]:
        return {"ok": False, "reason": "wrong_player", "state": serialize_state()}
    max_w = max(0, int(dd.get("maxWager") or 0))
    min_w = min(5, max_w)
    clamped = max(min_w, min(int(body.wager), max_w)) if max_w > 0 else 0
    dd["wager"] = clamped
    dd["submitted"] = True
    broadcast("dd_wager", {"playerId": pid, "wager": clamped})
    return {"ok": True, "wager": clamped, "state": serialize_state()}


@app.post("/api/player/final-wager")
async def api_player_final_wager(body: PlayerWagerRequest):
    if state["phase"] != "final_wager":
        return {"ok": False, "reason": "not_final_wager", "state": serialize_state()}
    pid = sanitize_str(body.playerId, 64)
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")
    max_w = state["final"]["maxWagers"].get(pid)
    wager = max(0, int(body.wager))
    if max_w is not None:
        wager = min(wager, max(0, int(max_w)))
    state["final"]["wagers"][pid] = wager
    broadcast("final_wager", {"playerId": pid})
    return {"ok": True, "wager": wager, "state": serialize_state()}


@app.post("/api/player/final-answer")
async def api_player_final_answer(body: PlayerAnswerRequest):
    if state["phase"] != "final_clue":
        return {"ok": False, "reason": "not_final_clue", "state": serialize_state()}
    pid = sanitize_str(body.playerId, 64)
    ans = sanitize_str(body.answer, 160)
    if not pid:
        raise HTTPException(status_code=400, detail="playerId is required")
    state["final"]["answers"][pid] = ans
    broadcast("final_answer", {"playerId": pid})
    return {"ok": True, "answer": ans, "state": serialize_state()}


# ---- Persistent Game Library & Versioned Schema API ----
def _safe_game_id(name: str) -> str:
    stem = Path(name).stem.lower()
    slug = re.sub(r"[^a-z0-9_-]+", "-", stem).strip("-")
    return slug[:64] or f"game-{int(time.time())}"


def _game_path(game_id: str) -> Path:
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", game_id):
        raise HTTPException(status_code=400, detail="Invalid game ID")
    p = (GAMES_DIR / f"{game_id}.json").resolve()
    if p.parent != GAMES_DIR.resolve():
        raise HTTPException(status_code=403, detail="Forbidden")
    return p


def _summarize_game_file(path: Path) -> dict[str, Any]:
    game_id = path.stem
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        norm, warnings, orig_ver = migrate_and_validate_game(raw)
        clue_count = sum(len(cat["clues"]) for r in norm["rounds"] for cat in r["categories"])
        return {
            "id": game_id,
            "filename": path.name,
            "title": f"{norm['title']} {norm['titleAccent']}".strip(),
            "subtitle": norm.get("subtitle", ""),
            "rounds": len(norm["rounds"]),
            "clues": clue_count,
            "hasFinal": bool(norm.get("finalJeopardy")),
            "schemaVersion": norm["schemaVersion"],
            "originalSchemaVersion": orig_ver,
            "migrated": orig_ver != CURRENT_SCHEMA_VERSION or len(warnings) > 0,
            "warnings": warnings,
            "valid": True,
        }
    except Exception as exc:
        return {
            "id": game_id,
            "filename": path.name,
            "title": game_id,
            "subtitle": "",
            "valid": False,
            "error": str(exc),
        }


@app.get("/api/schema")
async def api_get_schema():
    return {"schemaVersion": CURRENT_SCHEMA_VERSION, "schema": JSON_SCHEMA}


@app.get("/api/games")
async def api_list_games():
    GAMES_DIR.mkdir(exist_ok=True)
    files = sorted(GAMES_DIR.glob("*.json"), key=lambda p: p.name.lower())
    return {
        "schemaVersion": CURRENT_SCHEMA_VERSION,
        "games": [_summarize_game_file(p) for p in files],
    }


@app.get("/api/games/{game_id}")
async def api_get_game(game_id: str):
    p = _game_path(game_id)
    if not p.is_file():
        raise HTTPException(status_code=404, detail="Game not found")
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        norm, warnings, orig_ver = migrate_and_validate_game(raw)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Invalid game JSON: {exc}")
    return {
        "ok": True,
        "id": game_id,
        "gameData": norm,
        "originalSchemaVersion": orig_ver,
        "warnings": warnings,
    }


@app.post("/api/games")
async def api_save_game(body: SaveGameRequest):
    GAMES_DIR.mkdir(exist_ok=True)
    try:
        norm, warnings, orig_ver = migrate_and_validate_game(body.gameData)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    suggested = body.filename or f"{norm['title']}-{norm.get('subtitle') or 'game'}"
    game_id = _safe_game_id(suggested)
    p = _game_path(game_id)
    p.write_text(json.dumps(norm, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {
        "ok": True,
        "id": game_id,
        "filename": p.name,
        "gameData": norm,
        "originalSchemaVersion": orig_ver,
        "warnings": warnings,
        "summary": _summarize_game_file(p),
    }


@app.delete("/api/games/{game_id}")
async def api_delete_game(game_id: str):
    p = _game_path(game_id)
    if not p.is_file():
        raise HTTPException(status_code=404, detail="Game not found")
    p.unlink()
    return {"ok": True, "id": game_id}


# ---- Local-Only Multi-Interface Runner (Wi-Fi en0 + 127.0.0.1) ----
async def serve_local_only() -> None:
    hosts = [WIFI_IP, "127.0.0.1"] if WIFI_IP != "127.0.0.1" else ["127.0.0.1"]
    servers = [
        uvicorn.Server(
            uvicorn.Config(
                app,
                host=h,
                port=PORT,
                log_level="warning",
                access_log=False,
            )
        )
        for h in hosts
    ]
    # Let asyncio handle Ctrl+C cleanly across both listeners
    for srv in servers:
        srv.install_signal_handlers = lambda: None

    print("")
    print("🎄 Christmas Jeopardy Server is LIVE (FastAPI · Local Wi-Fi Only)")
    print("------------------------------------------------------------------")
    print(f"  Interface : {WIFI_IFACE} ({WIFI_IP})")
    print(f"  TV Board  : {BOARD_URL}")
    print(f"  Host Key  : {HOST_URL}")
    print(f"  Phones    : {BUZZER_URL}")
    print("------------------------------------------------------------------")
    print("  Press Ctrl+C to stop the server and close the port.")
    print("")

    try:
        await asyncio.gather(*(srv.serve() for srv in servers))
    except (KeyboardInterrupt, asyncio.CancelledError):
        for srv in servers:
            srv.should_exit = True


def main() -> None:
    try:
        asyncio.run(serve_local_only())
    except KeyboardInterrupt:
        print("\nStopping server...")


if __name__ == "__main__":
    main()
