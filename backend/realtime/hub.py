"""Realtime WebSocket and SSE fanout hub with per-WS send locks and dead-client pruning."""

from __future__ import annotations

import asyncio
import json

from fastapi import WebSocket

from backend.schemas.state import GameSnapshot


class RealtimeHub:
    """Manages separate public and host WS/SSE channels so hidden answers never leak."""

    def __init__(self) -> None:
        self.public_subscribers: set[asyncio.Queue[str]] = set()
        self.host_subscribers: set[asyncio.Queue[str]] = set()
        self.public_ws_clients: set[WebSocket] = set()
        self.host_ws_clients: set[WebSocket] = set()
        self.ws_send_locks: dict[WebSocket, asyncio.Lock] = {}
        self.ws_send_tasks: set[asyncio.Task[None]] = set()
        self.main_event_loop: asyncio.AbstractEventLoop | None = None

    def set_loop(self, loop: asyncio.AbstractEventLoop | None) -> None:
        self.main_event_loop = loop

    def clear(self) -> None:
        self.public_ws_clients.clear()
        self.host_ws_clients.clear()
        self.ws_send_locks.clear()
        self.public_subscribers.clear()
        self.host_subscribers.clear()
        for task in list(self.ws_send_tasks):
            if not task.done():
                task.cancel()
        self.ws_send_tasks.clear()

    def get_ws_lock(self, ws: WebSocket) -> asyncio.Lock:
        return self.ws_send_locks.setdefault(ws, asyncio.Lock())

    def remove_ws(self, clients: set[WebSocket], ws: WebSocket) -> None:
        clients.discard(ws)
        self.ws_send_locks.pop(ws, None)

    @staticmethod
    def _push_queues(queues: set[asyncio.Queue[str]], payload: str) -> None:
        dead: list[asyncio.Queue[str]] = []
        for q in list(queues):
            try:
                q.put_nowait(payload)
            except asyncio.QueueFull:
                dead.append(q)
        for q in dead:
            queues.discard(q)

    async def _send_ws_text(self, clients: set[WebSocket], ws: WebSocket, payload: str) -> None:
        if ws not in clients:
            return
        lock = self.ws_send_locks.get(ws)
        if lock is None:
            return
        try:
            async with lock:
                if ws not in clients:
                    return
                await asyncio.wait_for(ws.send_text(payload), timeout=5.0)
        except Exception:
            clients.discard(ws)
            self.ws_send_locks.pop(ws, None)

    def _schedule_ws_send(
        self,
        loop: asyncio.AbstractEventLoop,
        clients: set[WebSocket],
        ws: WebSocket,
        payload: str,
    ) -> None:
        task = loop.create_task(self._send_ws_text(clients, ws, payload))
        self.ws_send_tasks.add(task)
        task.add_done_callback(self.ws_send_tasks.discard)

    def _push_websockets(self, clients: set[WebSocket], payload: str) -> None:
        if not clients:
            return
        try:
            loop = asyncio.get_running_loop()
            for ws in list(clients):
                self._schedule_ws_send(loop, clients, ws, payload)
        except RuntimeError:
            loop = self.main_event_loop
            if loop is not None and not loop.is_closed():
                for ws in list(clients):
                    loop.call_soon_threadsafe(self._schedule_ws_send, loop, clients, ws, payload)

    def broadcast_pair(
        self,
        pub_snap: GameSnapshot,
        host_snap: GameSnapshot,
        event_type: str = "state",
        extra: dict[str, object] | None = None,
    ) -> None:
        pub_payload: dict[str, object] = {
            "type": event_type,
            "state": pub_snap.model_dump(exclude_none=False),
        }
        host_payload: dict[str, object] = {
            "type": event_type,
            "state": host_snap.model_dump(exclude_none=False),
        }
        if extra is not None:
            pub_payload["event"] = extra
            host_payload["event"] = extra
        pub_json = json.dumps(pub_payload)
        host_json = json.dumps(host_payload)
        self._push_queues(self.public_subscribers, f"data: {pub_json}\n\n")
        self._push_queues(self.host_subscribers, f"data: {host_json}\n\n")
        self._push_websockets(self.public_ws_clients, pub_json)
        self._push_websockets(self.host_ws_clients, host_json)
