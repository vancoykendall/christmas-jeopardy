"""Named cancellable background timer registry (including DD intro & auto-arm)."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Coroutine
from enum import StrEnum
from typing import Any


class TimerKey(StrEnum):
    AI_READING = "ai_reading"
    AI_NO_BUZZ = "ai_no_buzz"
    AI_ANSWER_WINDOW = "ai_answer_window"
    AI_VERDICT_CLEAR = "ai_verdict_clear"
    AI_AUTO_CLOSE = "ai_auto_close"
    AI_TRANSITION = "ai_transition"
    DD_INTRO = "dd_intro"
    AUTO_ARM = "auto_arm"


class TimerRegistry:
    """Tracks every scheduled asyncio timer task and transition deadline cleanly."""

    def __init__(self) -> None:
        self._tasks: dict[TimerKey, asyncio.Task[Any]] = {}
        self.transition_ends_at_ms: dict[int, int] = {}

    def is_running(self, key: TimerKey) -> bool:
        task = self._tasks.get(key)
        return task is not None and not task.done()

    def schedule(
        self,
        key: TimerKey,
        coro: Coroutine[Any, Any, None],
        *,
        preserve_deadline: bool = False,
    ) -> asyncio.Task[None]:
        if preserve_deadline:
            prev = self._tasks.pop(key, None)
            if prev is not None and not prev.done() and prev is not asyncio.current_task():
                prev.cancel()
        else:
            self.cancel(key)
        task: asyncio.Task[None] = asyncio.create_task(coro)
        self._tasks[key] = task

        def _cleanup(done_task: asyncio.Task[None]) -> None:
            if self._tasks.get(key) is done_task:
                self._tasks.pop(key, None)

        task.add_done_callback(_cleanup)
        return task

    def cancel(self, key: TimerKey) -> None:
        task = self._tasks.pop(key, None)
        if key == TimerKey.AI_TRANSITION:
            self.transition_ends_at_ms.clear()
        if task is not None and not task.done() and task is not asyncio.current_task():
            task.cancel()

    def cancel_ai_tasks(self) -> None:
        for key in (
            TimerKey.AI_READING,
            TimerKey.AI_NO_BUZZ,
            TimerKey.AI_ANSWER_WINDOW,
            TimerKey.AI_VERDICT_CLEAR,
            TimerKey.AI_AUTO_CLOSE,
            TimerKey.AI_TRANSITION,
        ):
            self.cancel(key)

    def cancel_all(self) -> None:
        for key in list(self._tasks.keys()):
            self.cancel(key)
        self.transition_ends_at_ms.clear()

    def set_transition_deadline(self, expected_seq: int, delay_s: float) -> int:
        ends_at = int(time.time() * 1000) + max(0, round(delay_s * 1000))
        self.transition_ends_at_ms.clear()
        self.transition_ends_at_ms[expected_seq] = ends_at
        return ends_at

    def get_transition_deadline(self, seq: int) -> int | None:
        return self.transition_ends_at_ms.get(seq)

    def pop_transition_deadline(self, seq: int) -> None:
        self.transition_ends_at_ms.pop(seq, None)
